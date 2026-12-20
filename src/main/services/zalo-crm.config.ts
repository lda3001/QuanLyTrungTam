import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { AppError } from '../utils/errors'

type ZaloLoginInput = { url: string; email: string; password: string }

export interface ZaloCredentials {
  url: URL
  email: string
  password: string
}

export interface ZaloConfig extends ZaloCredentials {
  accountId: string
}

const FILE_NAME = '.env.zalo-connection'
let configPath = resolve(FILE_NAME)
let cached: { raw: string; config: ZaloConfig } | undefined

export function setZaloConfigDirectory(directory: string): void {
  configPath = resolve(directory, FILE_NAME)
  cached = undefined
}

function zaloCredentials(input: ZaloLoginInput): ZaloCredentials {
  const { url, email, password } = input ?? {}
  const base = typeof url === 'string' && url.length <= 2048 ? url.trim() : ''
  const parsed = URL.parse(base.replace(/\/+$/, '') + '/')
  if (
    !parsed ||
    !['http:', 'https:'].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    throw AppError.validation('Nhập địa chỉ ZaloCRM hợp lệ, bắt đầu bằng http:// hoặc https://.')
  }
  if (
    typeof email !== 'string' ||
    !email.trim() ||
    email.length > 254 ||
    typeof password !== 'string' ||
    !password ||
    password.length > 1024
  ) {
    throw AppError.validation('Nhập email và mật khẩu ZaloCRM.')
  }
  return { url: parsed, email: email.trim(), password }
}

function validZaloAccountId(id: unknown): id is string {
  return typeof id === 'string' && /^[\w-]{1,100}$/.test(id)
}

export function readZaloConfig(): ZaloConfig | undefined {
  let raw: string | undefined
  try {
    raw = readFileSync(configPath, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw AppError.validation('Không thể đọc cấu hình ZaloCRM đã lưu.')
    }
  }
  if (raw === undefined) {
    const url = process.env['ZALO_CRM_URL']?.trim()
    const email = process.env['ZALO_CRM_EMAIL']?.trim()
    const password = process.env['ZALO_CRM_PASSWORD']
    const accountId = process.env['ZALO_CRM_ACCOUNT_ID']?.trim()
    if (!url || !email || !password || !accountId) return undefined
    raw = JSON.stringify({ url, email, password, accountId })
  }
  if (cached?.raw === raw) return cached.config
  try {
    const data = JSON.parse(raw) as ZaloLoginInput & { accountId?: string }
    if (!validZaloAccountId(data.accountId)) throw new Error('Invalid account ID')
    const config = { ...zaloCredentials(data), accountId: data.accountId }
    cached = { raw, config }
    return config
  } catch {
    throw AppError.validation('Cấu hình ZaloCRM không hợp lệ. Hãy thiết lập lại kết nối.')
  }
}

export function zaloConfig(): ZaloConfig {
  const config = readZaloConfig()
  if (!config) throw AppError.validation('Quét mã QR để kết nối Zalo.')
  return config
}
