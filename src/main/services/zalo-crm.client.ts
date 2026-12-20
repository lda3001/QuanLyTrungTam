import { ErrorCode } from '@shared/types/common'
import { AppError } from '../utils/errors'
import type { ZaloCredentials } from './zalo-crm.config'

type CrmUser = { id: string; role: string }
type Token = { value: string; refreshAt: number; user: CrmUser }
const tokens = new WeakMap<ZaloCredentials, Token>()
const logins = new WeakMap<ZaloCredentials, Promise<Token>>()

async function request(config: ZaloCredentials, path: string, auth?: string, body?: object) {
  const multipart = body instanceof FormData
  try {
    return await fetch(new URL(`api/v1/${path}`, config.url), {
      method: body ? 'POST' : 'GET',
      headers: {
        Accept: 'application/json',
        ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
        ...(body && !multipart ? { 'Content-Type': 'application/json' } : {})
      },
      body: multipart ? body : body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(multipart ? 45_000 : 12_000),
      redirect: 'error'
    })
  } catch {
    throw new AppError(ErrorCode.UNKNOWN, 'Không thể kết nối đến ZaloCRM.')
  }
}

async function readJson<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T
  } catch {
    throw new AppError(ErrorCode.UNKNOWN, 'ZaloCRM trả về dữ liệu không hợp lệ.')
  }
}

export async function zaloLogin(config: ZaloCredentials): Promise<Token> {
  const token = tokens.get(config)
  if (token && token.refreshAt > Date.now()) return token
  const pending = logins.get(config)
  if (pending) return pending
  const login = (async () => {
    const response = await request(config, 'auth/login', undefined, {
      email: config.email,
      password: config.password
    })
    if (response.status === 400 || response.status === 401) {
      throw AppError.validation('Không đăng nhập được tài khoản tích hợp ZaloCRM.')
    }
    if (!response.ok) throw new AppError(ErrorCode.UNKNOWN, 'ZaloCRM đang gián đoạn.')
    const result = await readJson<{ token?: string; user?: CrmUser }>(response)
    if (!result?.token || !result.user?.id || !result.user.role) {
      throw AppError.validation('ZaloCRM chưa cấp phiên đăng nhập.')
    }
    const next = { value: result.token, user: result.user, refreshAt: Date.now() + 10 * 60_000 }
    tokens.set(config, next)
    return next
  })().finally(() => {
    logins.delete(config)
  })
  logins.set(config, login)
  return login
}

export async function zaloRequest<T>(
  config: ZaloCredentials,
  path: string,
  body?: object
): Promise<T> {
  const auth = await zaloLogin(config)
  let response = await request(config, path, auth.value, body)
  if (response.status === 401) {
    if (tokens.get(config) === auth) tokens.delete(config)
    await response.body?.cancel()
    response = await request(config, path, (await zaloLogin(config)).value, body)
  }
  if (!response.ok) {
    const { status } = response
    await response.body?.cancel()
    if (status === 401 || status === 403) {
      throw AppError.forbidden('Tài khoản tích hợp chưa có quyền chat trên ZaloCRM.')
    }
    if (status === 404) throw AppError.notFound('Liên hệ hoặc hội thoại Zalo')
    if (status === 400 || status === 409 || status === 422) {
      throw AppError.conflict(
        'ZaloCRM từ chối thao tác. Kiểm tra kết nối tài khoản Zalo và người nhận.'
      )
    }
    if (status === 429)
      throw AppError.conflict('ZaloCRM đang giới hạn thao tác. Vui lòng thử lại sau.')
    throw new AppError(ErrorCode.UNKNOWN, 'ZaloCRM đang gián đoạn.')
  }
  return readJson<T>(response)
}
