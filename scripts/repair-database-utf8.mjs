import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { loadEnvFile } from 'node:process'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import mysql from 'mysql2/promise'

// Only human-readable application fields can be written. Other text is report-only.
const fields = {
  attendance: 'note',
  class_cancellations: 'reason',
  class_schedules: 'room',
  class_sessions: 'room topic note',
  classes: 'name room academic_year note',
  courses: 'name description',
  enrollments: 'note',
  logs: 'description metadata',
  payments: 'note cancel_reason',
  permissions: 'name',
  roles: 'name description',
  rooms: 'code room_key name location equipment note',
  sepay_tuition_events: 'content resolution_note',
  settings: 'value description',
  students: 'full_name guardian_name address school_class note',
  teachers: 'full_name address specialization degree note',
  tuition_adjustments: 'before_snapshot after_snapshot reason',
  users: 'full_name security_question',
  zalo_direct_contacts: 'contact_name',
  zalo_direct_messages: 'sender_name content',
  zalo_direct_sessions: 'account_name'
}
const jsonFields = new Set([
  'logs.metadata',
  'tuition_adjustments.before_snapshot',
  'tuition_adjustments.after_snapshot'
])
const protectedField =
  /password|hash|token|secret|credentials|avatar|session_data|api_key|private_key|signature|salt/i
const centerSetting = "`key` IN ('centerName','centerAddress')"
const q = mysql.escapeId
// MySQL latin1 maps these bytes as Windows-1252, including undefined C1 bytes.
const c1 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ'
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const marker = /[ÃÄÅÆ][^\x00-\x7f]|á[º»]|â[€\x80]|ð[Ÿ\x9f]/
const recognizable =
  /[ÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚÝàáâãèéêìíòóôõùúýĂăĐđĨĩŨũƠơƯưẠ-ỹ–—‘’“”…]|\p{Extended_Pictographic}/u

export function recover(value) {
  if (!value || !marker.test(value)) return null
  const bytes = []
  for (const char of value) {
    const i = c1.indexOf(char)
    const byte = i < 0 ? char.codePointAt(0) : 128 + i
    if (byte > 255) return null
    bytes.push(byte)
  }
  try {
    const fixed = decoder.decode(Uint8Array.from(bytes))
    if (!recognizable.test(fixed) || marker.test(fixed) || /[\u0080-\u009f\ufffd]/.test(fixed))
      return null
    return fixed
  } catch {
    // Mixed or incomplete byte sequences require manual review.
    return null
  }
}

const suspect = (v) => typeof v === 'string' && (marker.test(v) || v.includes('\ufffd'))

// Keep original JSON keys, number literals (including BIGINTs) and formatting.
function repairJson(text) {
  try {
    JSON.parse(text, (key, value) => {
      if (protectedField.test(key)) throw new Error('Không tự sửa nội dung nhạy cảm.')
      return value
    })
    const result = text.replace(/"(?:[^"\\]|\\.)*"(\s*:)?/g, (token, key) => {
      if (key) return token
      const fixed = recover(JSON.parse(token))
      return fixed === null ? token : JSON.stringify(fixed)
    })
    return result === text ? null : result
  } catch {
    return null
  }
}

// Same canonical key as src/shared/types/rooms.ts.
function roomKey(code) {
  return code
    .normalize('NFC')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .replace(/^(?:PHÒNG|PHONG|P)\s*\.?\s*(?=\d)/u, 'P')
}

export async function schema(db) {
  const [rows] = await db.query(
    'SELECT c.TABLE_NAME t,c.COLUMN_NAME c,c.COLUMN_KEY k,c.CHARACTER_SET_NAME cs,c.EXTRA extra,t.ENGINE engine ' +
      'FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema,table_name) ' +
      "WHERE c.table_schema=DATABASE() AND t.table_type='BASE TABLE' ORDER BY c.table_name,c.ordinal_position"
  )
  const tables = new Map()
  for (const { t, c, k, cs, extra, engine } of rows) {
    if (!tables.has(t)) tables.set(t, { keys: [], edit: [], review: [] })
    const table = tables.get(t)
    if (k === 'PRI') table.keys.push(c)
    if (!cs || protectedField.test(c)) continue
    const allowed = Object.hasOwn(fields, t) && fields[t].split(' ').includes(c)
    if (
      allowed &&
      engine === 'InnoDB' &&
      cs === 'utf8mb4' &&
      k !== 'PRI' &&
      !/VIRTUAL|STORED/.test(extra)
    ) {
      table.edit.push(c)
    } else table.review.push(c)
  }
  for (const table of tables.values()) {
    if (!table.keys.length) table.review.push(...table.edit.splice(0))
  }
  return tables
}

function propose(t, row, columns) {
  const updates = {}
  const skipped = []
  for (const col of columns) {
    if (t === 'rooms' && col === 'room_key') continue
    const before = row[col]
    if (!suspect(before)) continue
    const after = jsonFields.has(t + '.' + col) ? repairJson(before) : recover(before)
    if (after === null) skipped.push(col)
    else updates[col] = { before, after }
  }
  if (t === 'rooms' && (updates.code || suspect(row.room_key))) {
    const key = roomKey(updates.code?.after ?? row.code ?? '')
    if (row.room_key !== key) {
      if (
        key &&
        (recover(row.room_key) === key || (updates.code && row.room_key === roomKey(row.code)))
      ) {
        updates.room_key = { before: row.room_key, after: key }
      } else {
        if (updates.code) skipped.push('code')
        delete updates.code
        skipped.push('room_key')
      }
    }
  }
  return { updates, skipped }
}

export async function scan(db, tables, preview) {
  const changes = []
  for (const [t, { keys, edit, review }] of tables) {
    const counts = new Map()
    const manual = new Map()
    const examples = []
    // Report suspicious technical fields by count only. Do not print their contents.
    if (review.length) {
      const checks = review.map(
        (c) => 'SUM(REGEXP_LIKE(CONVERT(' + q(c) + " USING utf8mb4), ?, 'c')) AS " + q(c)
      )
      const [[r]] = await db.query(
        'SELECT ' + checks.join(',') + ' FROM ' + q(t),
        review.map(() => '[ÃÄÅÆ][^[:ascii:]]|á[º»]|â€|ðŸ|�')
      )
      for (const c of review) if (Number(r[c])) manual.set(c, Number(r[c]))
    }
    if (edit.length) {
      const projection = [...keys, ...edit].map((c) =>
        t === 'settings' && c === 'value'
          ? 'CASE WHEN ' + centerSetting + ' THEN `value` END AS `value`'
          : q(c)
      )
      const sql =
        'SELECT ' +
        projection.join(',') +
        ' FROM ' +
        q(t) +
        ' ORDER BY ' +
        keys.map((k) => q(k)).join(',')
      for (let offset = 0; ; offset += 500) {
        const [rows] = await db.query(sql + ' LIMIT 500 OFFSET ?', [offset])
        for (const row of rows) {
          const { updates, skipped } = propose(t, row, edit)
          for (const c of skipped) manual.set(c, (manual.get(c) || 0) + 1)
          if (!Object.keys(updates).length) continue
          changes.push({ table: t, key: keys.map((k) => row[k]), updates })
          for (const [c, { before, after }] of Object.entries(updates)) {
            if (
              !counts.has(c) &&
              preview &&
              !/^(logs|zalo_|sepay_|users)/.test(t) &&
              !jsonFields.has(t + '.' + c)
            ) {
              examples.push({ column: c, before: before.slice(0, 65), after: after.slice(0, 65) })
            }
            counts.set(c, (counts.get(c) || 0) + 1)
          }
        }
        if (rows.length < 500) break
      }
    }
    const summary = (m) => Array.from(m, ([c, n]) => c + '=' + n).join(', ')
    if (counts.size) console.log(t, '| Có thể sửa |', summary(counts))
    if (manual.size) console.log(t, '| Cần xem riêng |', summary(manual))
    if (examples.length) console.table(examples)
  }
  console.log('Số bảng đã kiểm tra:', tables.size, '| Số dòng đề xuất sửa:', changes.length)
  return changes
}

export async function writeChanges(db, tables, changes, restore = false) {
  await db.beginTransaction()
  try {
    for (const { table: t, key, updates } of changes) {
      const spec = tables.get(t)
      const cols = Object.keys(updates)
      if (
        !spec ||
        !spec.keys.length ||
        !Array.isArray(key) ||
        key.length !== spec.keys.length ||
        !key.every((v) => typeof v === 'string' || typeof v === 'number') ||
        !cols.length ||
        !cols.every(
          (c) =>
            spec.edit.includes(c) &&
            typeof updates[c].before === 'string' &&
            typeof updates[c].after === 'string'
        )
      ) {
        throw new Error('Bản sao không khớp cấu trúc database.')
      }
      const set = cols.map((c) => q(c) + '=?')
      const where = spec.keys.map((c) => q(c) + '=?')
      for (const c of cols) where.push('CAST(' + q(c) + ' AS BINARY)=CAST(? AS BINARY)')
      if (t === 'settings' && cols.includes('value')) where.push(centerSetting)
      const sql = 'UPDATE ' + q(t) + ' SET ' + set.join(',') + ' WHERE ' + where.join(' AND ')
      const params = [
        ...cols.map((c) => updates[c][restore ? 'before' : 'after']),
        ...key,
        ...cols.map((c) => updates[c][restore ? 'after' : 'before'])
      ]
      const [r] = await db.execute(sql, params)
      if (r.affectedRows !== 1 || r.warningStatus)
        throw new Error('Xung đột ở bảng ' + t + '. Hủy cả đợt.')
    }
    await db.commit()
  } catch (error) {
    await db.rollback()
    throw error
  }
}

async function main() {
  const args = process.argv.slice(2)
  const [mode, file] = args
  if (!(
    args.length === 0 ||
    (args.length === 1 && ['--preview', '--apply'].includes(mode)) ||
    (args.length === 2 && mode === '--restore' && file)
  )) {
    throw new Error('Dùng --preview, --apply hoặc --restore <file.json>')
  }
  if (existsSync('.env')) loadEnvFile('.env')
  const uri = process.env.DATABASE_URL
  if (!uri) throw new Error('Thiếu DATABASE_URL. Chạy trong thư mục chứa .env.')
  const db = await mysql.createConnection({
    uri,
    charset: 'utf8mb4',
    supportBigNumbers: true,
    bigNumberStrings: true
  })
  try {
    const [[target]] = await db.query('SELECT DATABASE() db, @@server_uuid server')
    if (!target.db) throw new Error('Chưa chọn database.')
    console.log('Database:', target.db)
    const tables = await schema(db)
    if (!tables.has('students') || !tables.has('classes'))
      throw new Error('Không nhận diện được database Quản Lý Trung Tâm.')
    if (mode === '--restore') {
      const backup = JSON.parse(await readFile(file, 'utf8'))
      if (
        backup.db !== target.db ||
        backup.server !== target.server ||
        !Array.isArray(backup.changes)
      )
        throw new Error('Bản sao không thuộc máy chủ và database này.')
      await writeChanges(db, tables, backup.changes, true)
      console.log('Đã hoàn tác', backup.changes.length, 'dòng.')
      return
    }
    const changes = await scan(db, tables, mode === '--preview')
    if (mode !== '--apply' || !changes.length) {
      console.log('Không thay đổi dữ liệu.')
      return
    }
    await mkdir('data', { recursive: true })
    const backup = resolve('data', 'database-utf8-' + Date.now() + '.json')
    await writeFile(backup, JSON.stringify({ ...target, changes }), {
      flag: 'wx',
      mode: 0o600,
      flush: true
    })
    console.log('Bản sao các ô thay đổi:', backup)
    await writeChanges(db, tables, changes)
    console.log('Đã sửa', changes.length, 'dòng.')
  } finally {
    await db.end()
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.code || error.message)
    process.exitCode = 1
  })
}
