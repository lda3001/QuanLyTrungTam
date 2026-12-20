import { existsSync } from 'node:fs'
import { loadEnvFile } from 'node:process'
import type { ConnectionOptions } from 'mysql2/promise'

export function mysqlConfig(envFile = '.env'): ConnectionOptions & { database: string } {
  if (existsSync(envFile)) loadEnvFile(envFile)
  if (envFile !== '.env' && existsSync('.env')) loadEnvFile()
  const value = process.env['DATABASE_URL']
  if (!value) throw new Error('Thiếu DATABASE_URL trong cấu hình MySQL.')

  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('DATABASE_URL không đúng định dạng.')
  }
  const database = decodeURIComponent(url.pathname.slice(1))
  if (url.protocol !== 'mysql:' || !url.hostname || !database || database.includes('/')) {
    throw new Error('DATABASE_URL phải chỉ định máy chủ và tên database MySQL.')
  }

  return {
    uri: value,
    database,
    charset: 'utf8mb4',
    dateStrings: true,
    supportBigNumbers: true,
    decimalNumbers: true,
    multipleStatements: false
  }
}
