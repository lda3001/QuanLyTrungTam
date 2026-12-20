import { deepStrictEqual } from 'node:assert/strict'
import { mkdtemp, rm, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { createConnection, type Connection, type RowDataPacket } from 'mysql2/promise'
import { mysqlConfig } from '../src/main/database/mysql-config'
import { migrateLegacySqlite } from '../src/main/database/migrations'

const tables = [
  'roles',
  'permissions',
  'role_permissions',
  'teachers',
  'users',
  'students',
  'courses',
  'classes',
  'class_schedules',
  'class_sessions',
  'enrollments',
  'attendance',
  'payments',
  'tuition_adjustments',
  'settings',
  'logs'
] as const

const tuitionColumns = [
  'enrollment_id',
  'calculated_fee',
  'payable',
  'total_session_count',
  'eligible_session_count',
  'billable_month_count'
].join(', ')

const revenueSql = `SELECT SUBSTR(paid_date, 1, 7) AS month, SUM(amount) AS amount
  FROM payments WHERE deleted_at IS NULL AND status <> 'refunded'
  GROUP BY month ORDER BY month`

const debtSql = `SELECT e.id AS enrollment_id, et.payable - COALESCE(paid.amount, 0) AS remaining
  FROM enrollments e JOIN enrollment_tuition et ON et.enrollment_id = e.id
  LEFT JOIN (
    SELECT enrollment_id, SUM(amount) AS amount FROM payments
    WHERE deleted_at IS NULL AND status <> 'refunded'
    GROUP BY enrollment_id
  ) paid ON paid.enrollment_id = e.id
  WHERE e.deleted_at IS NULL AND e.status <> 'withdrawn' ORDER BY e.id`

export async function importSqlite(sourcePath: string): Promise<void> {
  const config = mysqlConfig()
  const snapshotDir = await mkdtemp(join(tmpdir(), 'qltt-sqlite-'))
  const snapshotPath = join(snapshotDir, 'snapshot.db')
  try {
    const source = new DatabaseSync(resolve(sourcePath), { readOnly: true })
    try {
      await backup(source, snapshotPath)
    } finally {
      source.close()
    }

    const snapshot = new DatabaseSync(snapshotPath)
    try {
      migrateLegacySqlite(snapshot)
      const integrity = snapshot.prepare('PRAGMA quick_check').all()
      if (integrity.some((row) => row.quick_check !== 'ok'))
        throw new Error('Bản sao SQLite bị lỗi.')
      if (snapshot.prepare('PRAGMA foreign_key_check').all().length) {
        throw new Error('Bản sao SQLite có vi phạm khóa ngoại.')
      }
      const target = await createConnection(config)
      try {
        await importSnapshot(snapshot, target)
      } finally {
        await target.end()
      }
    } finally {
      snapshot.close()
    }
  } finally {
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      await rm(snapshotPath + suffix, { force: true })
    }
    await rmdir(snapshotDir)
  }
}

async function importSnapshot(source: DatabaseSync, target: Connection): Promise<void> {
  const [lock] = await target.execute<RowDataPacket[]>(
    "SELECT GET_LOCK(CONCAT('qltt-schema:', LEFT(SHA2(DATABASE(), 256), 48)), 15) AS acquired"
  )
  if (lock[0]?.acquired !== 1) throw new Error('Database đang được chuẩn bị ở tiến trình khác.')

  await target.beginTransaction()
  try {
    for (const table of [...tables, 'code_sequences']) {
      const [rows] = await target.query<RowDataPacket[]>(`SELECT 1 FROM ${table} LIMIT 1`)
      if (rows.length) throw new Error(`Database đích đã có dữ liệu trong bảng ${table}.`)
    }

    const previousClasses: { id: number; previousId: number }[] = []
    const counts = new Map<string, number>()
    for (const table of tables) {
      const columns = source
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .map((col) => quoteIdentifier(String(col.name)))
      const statement = `INSERT INTO \`${table}\` (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`
      let count = 0
      for (const row of source.prepare(`SELECT * FROM ${table} ORDER BY id`).iterate()) {
        if (table === 'permissions' && row.code === 'payment:delete') {
          row.code = 'payment:cancel'
          row.name = 'Hủy phiếu thu'
        }
        if (table === 'role_permissions' && row.permission_code === 'payment:delete')
          row.permission_code = 'payment:cancel'
        if (table === 'classes' && typeof row.previous_class_id === 'number') {
          previousClasses.push({ id: Number(row.id), previousId: row.previous_class_id })
          row.previous_class_id = null
        }
        await target.execute(statement, Object.values(row))
        count++
      }
      counts.set(table, count)
    }

    for (const { id, previousId } of previousClasses) {
      await target.execute('UPDATE classes SET previous_class_id = ? WHERE id = ?', [
        previousId,
        id
      ])
    }

    for (const [table, expected] of counts) {
      const [rows] = await target.query<RowDataPacket[]>(`SELECT COUNT(*) AS total FROM ${table}`)
      if (rows[0]?.total !== expected) throw new Error(`Sai số dòng sau khi nhập bảng ${table}.`)
    }
    // Chỉ dùng bản sao SQLite để đối chiếu theo đơn giá mới trước khi commit.
    await target.query(`UPDATE classes c JOIN courses co ON co.id=c.course_id
      SET c.planned_sessions = COALESCE(NULLIF(co.total_sessions,0),
        NULLIF((SELECT COUNT(*) FROM class_sessions cs WHERE cs.class_id=c.id AND cs.deleted_at IS NULL),0))`)
    source.exec(`CREATE TEMP VIEW enrollment_tuition AS
      WITH counts AS (
        SELECT et.*, co.total_sessions AS course_count,
          (SELECT COUNT(*) FROM class_sessions cs WHERE cs.class_id=c.id AND cs.deleted_at IS NULL) AS scheduled
        FROM main.enrollment_tuition et JOIN enrollments e ON e.id=et.enrollment_id
          JOIN classes c ON c.id=e.class_id JOIN courses co ON co.id=c.course_id
      ), planned AS (
        SELECT *,COALESCE(NULLIF(course_count,0),scheduled) AS plan FROM counts
      ), fees AS (
        SELECT *,CASE WHEN fee_type='default' AND scheduled>0
          THEN ROUND(default_fee*1.0*MIN(eligible_session_count,plan)/plan)
          ELSE calculated_fee END AS base FROM planned
      )
      SELECT enrollment_id,base AS calculated_fee,
        MAX(0,COALESCE(payable_override,base+surcharge-discount)) AS payable,
        plan AS total_session_count,eligible_session_count,billable_month_count FROM fees`)
    await checkParity(
      source,
      target,
      `SELECT ${tuitionColumns} FROM enrollment_tuition ORDER BY enrollment_id`,
      'học phí'
    )
    await checkParity(source, target, debtSql, 'công nợ')
    await checkParity(source, target, revenueSql, 'doanh thu theo tháng')
    await target.commit()
    console.info('[db] Đã nhập và đối chiếu dữ liệu:', Object.fromEntries(counts))
  } catch (error) {
    await target.rollback()
    throw error
  }
}

function quoteIdentifier(column: string): string {
  if (!/^[a-z][a-z0-9_]*$/.test(column)) throw new Error('Tên cột trong SQLite không hợp lệ.')
  return `\`${column}\``
}

async function checkParity(
  source: DatabaseSync,
  target: Connection,
  sql: string,
  label: string
): Promise<void> {
  const expected = source
    .prepare(sql)
    .all()
    .map((row) => ({ ...row }))
  const [actual] = await target.query<RowDataPacket[]>(sql)
  try {
    deepStrictEqual(actual, expected)
  } catch {
    throw new Error(`Kết quả ${label} lệch sau khi nhập. Đã hủy giao dịch nhập dữ liệu.`)
  }
}
