import { AsyncLocalStorage } from 'node:async_hooks'
import { drizzle, type MySql2Database } from 'drizzle-orm/mysql2'
import {
  createPool,
  type Pool,
  type PoolConnection,
  type ResultSetHeader,
  type RowDataPacket,
  type ExecuteValues
} from 'mysql2/promise'
import { mysqlConfig } from './mysql-config'
import * as schema from './schema'
import { AppError } from '../utils/errors'

export type DB = MySql2Database<typeof schema>

let pool: Pool | undefined
let databaseName = ''
const transactionConnection = new AsyncLocalStorage<PoolConnection>()

export async function initDatabase(envFile?: string): Promise<void> {
  if (pool) return
  const config = mysqlConfig(envFile)
  const connectionPool = createPool({ ...config, connectionLimit: 10 })
  try {
    await connectionPool.query('SELECT 1 FROM enrollment_tuition LIMIT 0')
    await connectionPool.query('SELECT 1 FROM code_sequences LIMIT 0')
  } catch (error) {
    await connectionPool.end()
    throw error
  }
  pool = connectionPool
  databaseName = config.database
  console.info(`[db] Kết nối MySQL sẵn sàng: ${databaseName}`)
}

function getPool(): Pool {
  if (!pool) throw new Error('Kết nối MySQL chưa sẵn sàng.')
  return pool
}

export function getDatabaseLabel(): string {
  return databaseName ? `MySQL / ${databaseName}` : 'MySQL'
}

export async function closeDatabase(): Promise<void> {
  const current = pool
  pool = undefined
  databaseName = ''
  await current?.end()
}

export function getDb(): DB {
  return drizzle(transactionConnection.getStore() ?? getPool(), { schema, mode: 'default' })
}

export function inTransaction<T>(work: () => Promise<T>): Promise<T> {
  return runTransaction(work)
}

export function inScheduleTransaction<T>(work: () => Promise<T>): Promise<T> {
  return runTransaction(work, true)
}

// Khóa theo database để Web và Electron cùng tuần tự hóa kiểm tra và ghi lịch.
const scheduleLockName = "CONCAT('qltt-schedule:', LEFT(SHA2(DATABASE(), 256), 48))"

async function runTransaction<T>(work: () => Promise<T>, lockSchedule = false): Promise<T> {
  if (transactionConnection.getStore()) {
    if (lockSchedule) throw new Error('Khóa lịch phải được lấy ở giao dịch ngoài cùng.')
    return work()
  }

  const connection = await getPool().getConnection()
  try {
    if (lockSchedule) {
      const [rows] = await connection.query<RowDataPacket[]>(
        `SELECT GET_LOCK(${scheduleLockName}, 15) AS acquired`
      )
      if (rows[0]?.acquired !== 1) {
        throw AppError.conflict('Lịch học đang được cập nhật. Vui lòng thử lại.')
      }
    }
    // Truy vấn công nợ sau khi lấy khóa cần thấy các giao dịch đã commit.
    await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED')
    await connection.beginTransaction()
    try {
      const result = await transactionConnection.run(connection, work)
      await connection.commit()
      return result
    } catch (error) {
      await connection.rollback()
      throw error
    }
  } finally {
    try {
      if (lockSchedule) await connection.query(`DO RELEASE_LOCK(${scheduleLockName})`)
      connection.release()
    } catch {
      // Không trả kết nối về pool nếu nó có thể vẫn đang giữ khóa.
      connection.destroy()
    }
  }
}

function executor(): Pool | PoolConnection {
  return transactionConnection.getStore() ?? getPool()
}

type Parameter = ExecuteValues | undefined

function parameters(values: Parameter[]): ExecuteValues[] {
  return values.map((value) => value ?? null)
}

export async function queryRows<T = RowDataPacket>(
  sql: string,
  ...values: Parameter[]
): Promise<T[]> {
  const [rows] = await executor().execute<RowDataPacket[]>(sql, parameters(values))
  return rows as T[]
}

export async function queryOne<T = RowDataPacket>(
  sql: string,
  ...values: Parameter[]
): Promise<T | undefined> {
  const rows = await queryRows<T>(sql, ...values)
  return rows[0]
}

export async function execute(sql: string, ...values: Parameter[]): Promise<ResultSetHeader> {
  const [result] = await executor().execute<ResultSetHeader>(sql, parameters(values))
  return result
}
