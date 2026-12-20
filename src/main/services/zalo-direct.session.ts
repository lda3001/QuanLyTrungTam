import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import {
  LoginQRCallbackEventType,
  ThreadType,
  Zalo,
  type API,
  type Credentials,
  type Message
} from 'zca-js'
import type { ZaloConnectionStatus, ZaloQrStatus } from '@shared/types/zalo-chat'
import { zaloMessageStickerId } from '@shared/utils/zalo-stickers'
import {
  zaloDirectRepository,
  type DirectZaloAccount
} from '../repositories/zalo-direct.repository'
import { AppError } from '../utils/errors'
import { sessionStore } from './session.store'

interface Attempt {
  status: ZaloQrStatus
  active: boolean
  timer: NodeJS.Timeout
  abort?: () => unknown
}

interface Connection {
  account?: DirectZaloAccount
  api?: API
  ready?: boolean
  restore?: Promise<void>
  attempt?: Attempt
  saving?: Promise<void>
  disconnecting?: Promise<void>
  message?: string
  historyRequestedAt?: number
  historySync?: { promise: Promise<void>; finish: () => void }
}

const connections = new Map<number, Promise<Connection>>()
const attachmentSignal = new AsyncLocalStorage<AbortSignal>()

export function directZaloUid(value: unknown): string | undefined {
  const uid = String(value ?? '').replace(/_0$/, '')
  return /^\d{1,40}$/.test(uid) ? uid : undefined
}

export function currentZaloUser(): number {
  const userId = sessionStore.userId()
  if (userId === null) throw AppError.unauthorized()
  return userId
}

function encryptionKey(): Buffer | undefined {
  const url = URL.parse(process.env['DATABASE_URL'] ?? '')
  const secret = process.env['ZALO_SESSION_SECRET'] || url?.password
  if (!secret) return undefined
  return createHash('sha256').update('QLTT Zalo session\0').update(secret).digest()
}

function encrypt(account: DirectZaloAccount, credentials: Credentials): string | null {
  const key = encryptionKey()
  if (!key) return null
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from(`${account.userId}:${account.accountUid}`))
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(credentials)), cipher.final()])
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64')
}

function decrypt(account: DirectZaloAccount): Credentials {
  const key = encryptionKey()
  if (!key || !account.credentials) throw new Error('Zalo session unavailable')
  const value = Buffer.from(account.credentials, 'base64')
  const decipher = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12))
  decipher.setAAD(Buffer.from(`${account.userId}:${account.accountUid}`))
  decipher.setAuthTag(value.subarray(12, 28))
  return JSON.parse(
    Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString()
  )
}

function persistMessage(account: DirectZaloAccount, message: Message): Promise<void> | undefined {
  if (message.type !== ThreadType.User) return
  const raw = message.data
  const outgoing = message.isSelf || directZaloUid(raw.uidFrom) === account.accountUid
  const uid = directZaloUid(outgoing ? raw.idTo : message.threadId)
  const id = String(raw.msgId ?? '')
  if (!uid || !id || id.length > 128) return
  const kind = raw.msgType ?? ''
  const type =
    [
      ['photo', 'image'],
      ['image', 'image'],
      ['video', 'video'],
      ['voice', 'voice'],
      ['sticker', 'sticker'],
      ['gif', 'gif'],
      ['file', 'file'],
      ['doc', 'file'],
      ['link', 'link']
    ].find(([key]) => kind.includes(key))?.[1] ??
    (typeof raw.content === 'string' ? 'text' : 'rich')
  const rawTimestamp = Number(raw.ts)
  const timestamp = rawTimestamp < 1_000_000_000_000 ? rawTimestamp * 1000 : rawTimestamp
  const stickerId = type === 'sticker' ? zaloMessageStickerId(raw.content) : undefined
  const content = stickerId
    ? JSON.stringify({ id: stickerId })
    : type === 'text' && typeof raw.content === 'string'
      ? raw.content
      : null
  return zaloDirectRepository.saveMessage(account, uid, {
    messageId: id,
    outgoing,
    senderName: raw.dName?.slice(0, 255) || null,
    content,
    contentType: type,
    deleted: false,
    sentAt:
      Number.isSafeInteger(timestamp) && timestamp > 0 && timestamp < 8_640_000_000_000_000
        ? timestamp
        : Date.now()
  })
}

function stopListener(connection: Connection): void {
  const previous = connection.api
  connection.api = undefined
  connection.ready = false
  connection.historySync?.finish()
  previous?.listener.stop()
}

function attach(connection: Connection, account: DirectZaloAccount, api: API): void {
  stopListener(connection)
  connection.account = account
  connection.api = api
  connection.message = undefined
  connection.historyRequestedAt = undefined
  const live = () => connection.api === api
  const report = () => console.error('[zalo] Không ghi được lịch sử tin nhắn.')
  api.listener.on('cipher_key', () => {
    if (live()) connection.ready = true
  })
  api.listener.on('disconnected', () => {
    if (!live()) return
    connection.ready = false
    connection.historyRequestedAt = undefined
    connection.historySync?.finish()
  })
  api.listener.on('closed', () => {
    if (!live()) return
    connection.api = undefined
    connection.ready = false
    connection.message = 'Kết nối Zalo đã ngắt. Hãy quét QR để kết nối lại.'
  })
  api.listener.on('error', () => undefined)
  api.listener.on('message', (message) => {
    if (live()) void persistMessage(account, message)?.catch(report)
  })
  api.listener.on('old_messages', (messages, type) => {
    if (!live() || type !== ThreadType.User) return
    const sync = connection.historySync
    void (async () => {
      for (const message of messages) {
        if (!live()) return
        await persistMessage(account, message)
      }
    })()
      .catch(report)
      .finally(() => sync?.finish())
  })
  api.listener.on('undo', (event) => {
    const uid = directZaloUid(event.threadId)
    const id = String(event.data.content.globalMsgId)
    if (live() && !event.isGroup && uid && id) {
      void zaloDirectRepository.recall(account, uid, id).catch(report)
    }
  })
  try {
    api.listener.start({ retryOnClose: true })
  } catch {
    stopListener(connection)
    connection.message = 'Không mở được kênh nhận tin nhắn Zalo.'
  }
}

function newClient() {
  return new Zalo({
    logging: false,
    selfListen: true,
    polyfill: (input, init) => {
      const upload = attachmentSignal.getStore()
      const signal = upload && init?.signal ? AbortSignal.any([upload, init.signal]) : upload
      return fetch(input, signal ? { ...init, signal } : init)
    }
  })
}

export async function sendDirectZaloAttachment(
  api: API,
  message: Exclude<Parameters<API['sendMessage']>[0], string>,
  uid: string
) {
  // The SDK can wait for a file-upload event. Also abort any subsequent SDK fetch
  // from this attempt so that a late event cannot trigger another send.
  const signal = AbortSignal.timeout(45_000)
  let stopWaiting!: () => void
  const aborted = new Promise<never>((_, reject) => {
    stopWaiting = () => reject(signal.reason)
    signal.addEventListener('abort', stopWaiting, { once: true })
  })
  try {
    return await Promise.race([
      aborted,
      attachmentSignal.run(signal, () => api.sendMessage(message, uid, ThreadType.User))
    ])
  } finally {
    signal.removeEventListener('abort', stopWaiting)
  }
}

async function connectionFor(userId: number): Promise<Connection> {
  let promise = connections.get(userId)
  if (!promise) {
    promise = zaloDirectRepository
      .getAccount(userId)
      .then((account) => {
        const connection: Connection = { account }
        if (account?.credentials) {
          connection.restore = Promise.resolve()
            .then(() => newClient().login(decrypt(account)))
            .then((api) => {
              if (!connection.restore) return
              if (directZaloUid(api.getOwnId()) !== account.accountUid)
                throw new Error('Zalo account changed')
              attach(connection, account, api)
            })
            .catch(() => {
              if (connection.restore)
                connection.message = 'Phiên Zalo đã hết hạn. Hãy quét QR để đăng nhập lại.'
            })
            .finally(() => {
              connection.restore = undefined
            })
        }
        return connection
      })
      .catch((error) => {
        connections.delete(userId)
        throw error
      })
    connections.set(userId, promise)
  }
  return promise
}

function endAttempt(attempt: Attempt, status: ZaloQrStatus): void {
  attempt.active = false
  attempt.status = status
  clearTimeout(attempt.timer)
  if (status.state !== 'connected') attempt.abort?.()
}

async function qrFor(userId: number, connection: Connection, attempt: Attempt): Promise<void> {
  let credentials: Credentials | undefined
  let displayName = ''
  try {
    const api = await newClient().loginQR({}, (event) => {
      if (!attempt.active) {
        event.actions?.abort()
        return
      }
      if (event.actions) attempt.abort = event.actions.abort
      switch (event.type) {
        case LoginQRCallbackEventType.QRCodeGenerated: {
          const image = event.data.image.replace(/^data:image\/png;base64,/, '')
          if (image.length > 500_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image)) {
            endAttempt(attempt, { state: 'error', message: 'Zalo trả về mã QR không hợp lệ.' })
          } else {
            attempt.status = { state: 'scannable', image }
          }
          break
        }
        case LoginQRCallbackEventType.QRCodeScanned:
          displayName = event.data.display_name
          attempt.status = { state: 'scanned' }
          break
        case LoginQRCallbackEventType.GotLoginInfo:
          credentials = event.data
          break
        case LoginQRCallbackEventType.QRCodeExpired:
          endAttempt(attempt, { state: 'error', message: 'Mã QR đã hết hạn. Hãy tạo mã mới.' })
          break
        case LoginQRCallbackEventType.QRCodeDeclined:
          endAttempt(attempt, {
            state: 'error',
            message: 'Yêu cầu đăng nhập đã bị từ chối trên điện thoại.'
          })
      }
    })
    if (!attempt.active) return
    const accountUid = directZaloUid(api.getOwnId())
    if (!accountUid || !credentials) throw new Error('Zalo session incomplete')
    const account: DirectZaloAccount = {
      userId,
      accountUid,
      accountName: displayName.slice(0, 255) || 'Tài khoản Zalo',
      credentials: null
    }
    account.credentials = encrypt(account, credentials)
    connection.saving = zaloDirectRepository.saveAccount(account)
    await connection.saving
    if (!attempt.active) return
    attach(connection, account, api)
    endAttempt(
      attempt,
      connection.api
        ? { state: 'connected' }
        : {
            state: 'error',
            message: connection.message
          }
    )
  } catch (error) {
    if (attempt.active) {
      endAttempt(attempt, {
        state: 'error',
        message:
          error instanceof AppError
            ? error.message
            : 'Không đăng nhập được Zalo. Hãy tạo mã QR mới.'
      })
    }
  } finally {
    connection.saving = undefined
  }
}

export function getDirectZaloConnection(): Promise<Connection> {
  return connectionFor(currentZaloUser())
}

export function requestDirectZaloHistory(
  connection: Connection,
  minInterval = 10_000
): Promise<void> | undefined {
  if (connection.historySync) return connection.historySync.promise
  const now = Date.now()
  if (
    !connection.api ||
    !connection.ready ||
    (connection.historyRequestedAt !== undefined &&
      now - connection.historyRequestedAt < minInterval)
  )
    return
  let resolveSync!: () => void
  const promise = new Promise<void>((resolve) => {
    resolveSync = resolve
  })
  const finish = () => {
    clearTimeout(timeout)
    if (connection.historySync?.promise === promise) connection.historySync = undefined
    resolveSync()
  }
  const timeout = setTimeout(finish, 1_500).unref()
  connection.historySync = { promise, finish }
  try {
    connection.api.listener.requestOldMessages(ThreadType.User)
    connection.historyRequestedAt = now
  } catch {
    finish()
  }
  return promise
}

export const directZaloSession = {
  async status(): Promise<ZaloConnectionStatus> {
    const connection = await getDirectZaloConnection()
    if (connection.api)
      return {
        state: 'connected',
        provider: 'direct',
        accountName: connection.account?.accountName
      }
    if (connection.restore) return { state: 'connecting', provider: 'direct' }
    if (!connection.account) return { state: 'unconfigured' }
    return {
      state: 'disconnected',
      provider: 'direct',
      accountName: connection.account.accountName,
      message: connection.message
    }
  },

  async startQr(): Promise<ZaloQrStatus> {
    const userId = currentZaloUser()
    const connection = await connectionFor(userId)
    if (connection.api) return { state: 'connected' }
    if (connection.restore || connection.saving || connection.disconnecting)
      return { state: 'waiting' }
    if (connection.attempt?.active) return connection.attempt.status
    const attempt: Attempt = {
      active: true,
      status: { state: 'waiting' },
      timer: setTimeout(
        () =>
          endAttempt(attempt, {
            state: 'error',
            message: 'Mã QR đã hết hạn. Hãy tạo mã mới.'
          }),
        135_000
      ).unref()
    }
    connection.attempt = attempt
    void qrFor(userId, connection, attempt)
    return attempt.status
  },

  async qrStatus(): Promise<ZaloQrStatus> {
    const connection = await getDirectZaloConnection()
    if (connection.api) return { state: 'connected' }
    return connection.attempt?.status ?? { state: 'waiting' }
  },

  async disconnect(): Promise<void> {
    const userId = currentZaloUser()
    const connection = await connectionFor(userId)
    if (connection.disconnecting) return connection.disconnecting
    connection.restore = undefined
    if (connection.attempt?.active) endAttempt(connection.attempt, { state: 'error' })
    connection.attempt = undefined
    connection.disconnecting = (async () => {
      await connection.saving?.catch(() => undefined)
      await zaloDirectRepository.disconnect(userId)
      stopListener(connection)
      connection.account = undefined
      connection.message = undefined
    })().finally(() => {
      connection.disconnecting = undefined
    })
    return connection.disconnecting
  }
}

export async function closeDirectZaloConnections(): Promise<void> {
  for (const promise of connections.values()) {
    const connection = await promise.catch(() => undefined)
    if (!connection) continue
    connection.restore = undefined
    if (connection.attempt?.active) endAttempt(connection.attempt, { state: 'error' })
    stopListener(connection)
  }
  connections.clear()
}
