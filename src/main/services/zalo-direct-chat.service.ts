import { setTimeout as delay } from 'node:timers/promises'
import { ThreadType, ZaloApiError, type API } from 'zca-js'
import type {
  ZaloChatTarget,
  ZaloFriendInviteResult,
  ZaloFriendStatus,
  ZaloSendInput
} from '@shared/types/zalo-chat'
import { ErrorCode } from '@shared/types/common'
import {
  zaloDirectRepository,
  type DirectZaloAccount
} from '../repositories/zalo-direct.repository'
import { AppError } from '../utils/errors'
import { decodeZaloAttachment } from './zalo-attachment'
import { rememberZaloPhoneProfile, zaloPhoneProfile } from './zalo-contact-profile'
import { directStickerPreviews, readStickerQuery } from './zalo-stickers'
import {
  directZaloUid,
  getDirectZaloConnection,
  requestDirectZaloHistory,
  sendDirectZaloAttachment
} from './zalo-direct.session'

const threadKey = (uid: string) => `zd_${uid}`
const sending = new Set<string>()
const inviting = new Set<string>()

async function verifyRecipient(account: DirectZaloAccount, phone: string, conversationId: unknown) {
  const contact = await zaloDirectRepository.getContact(account, phone)
  if (!contact || threadKey(contact.uid) !== conversationId) {
    throw AppError.conflict('Hội thoại đã thay đổi người nhận. Hãy làm mới liên hệ.')
  }
  return contact
}

async function connectedRecipient(phone: string, contactId: string) {
  const connection = await getDirectZaloConnection()
  const { account, api } = connection
  if (!account || !api) throw AppError.validation('Hãy kết nối Zalo bằng mã QR.')
  const contact = await verifyRecipient(account, phone, contactId)
  if (contact.uid === account.accountUid) {
    throw AppError.validation('Đây là tài khoản Zalo đang kết nối.')
  }
  const assertConnected = () => {
    if (connection.api !== api || connection.account !== account) {
      throw AppError.conflict('Kết nối Zalo đã thay đổi. Hãy làm mới liên hệ.')
    }
  }
  assertConnected()
  return { account, api, uid: contact.uid, assertConnected }
}

async function readFriendStatus(api: API, uid: string): Promise<ZaloFriendStatus> {
  const status = await api.getFriendRequestStatus(uid).catch(() => undefined)
  const flags = [status?.is_friend, status?.is_requested, status?.is_requesting].map((value) =>
    value == null ? NaN : Number(value)
  )
  if (!flags.every((flag) => flag === 0 || flag === 1)) {
    throw AppError.conflict('Chưa kiểm tra được trạng thái kết bạn trên Zalo. Hãy thử lại.')
  }
  const [friends, requested, requesting] = flags
  return friends ? 'friends' : requested || requesting ? 'pending' : 'available'
}

export const zaloDirectChat = {
  async resolve(phone: string): Promise<ZaloChatTarget | undefined> {
    const connection = await getDirectZaloConnection()
    const { account, api } = connection
    if (!account) return undefined

    let contact = await zaloDirectRepository.getContact(account, phone)
    if (api) {
      const profile = await api.findUser(phone).catch(() => undefined)
      const uid = directZaloUid(profile?.uid)
      if (!uid || !profile) {
        throw AppError.validation('Zalo chưa tìm được người nhận theo số điện thoại trong hồ sơ.')
      }
      if (uid === account.accountUid)
        throw AppError.validation('Số này đang thuộc tài khoản Zalo gửi.')
      if (connection.api !== api) throw AppError.conflict('Kết nối Zalo đã thay đổi. Hãy làm mới.')
      contact = { uid, name: (profile?.zalo_name || profile?.display_name || phone).slice(0, 255) }
      await zaloDirectRepository.saveContact(account, phone, contact)
      rememberZaloPhoneProfile(api, uid, profile)
      void requestDirectZaloHistory(connection)
    }
    if (!contact) throw AppError.validation('Kết nối Zalo để tìm người nhận theo số điện thoại.')
    return {
      contactId: threadKey(contact.uid),
      contactName: contact.name,
      conversationId: threadKey(contact.uid),
      accountName: account.accountName
    }
  },

  async profile(phone: string, contactId: string) {
    const connection = await getDirectZaloConnection()
    const { account, api } = connection
    if (!account) throw AppError.validation('Hãy kết nối Zalo bằng mã QR.')
    const contact = await verifyRecipient(account, phone, contactId)
    const profile = await zaloPhoneProfile(api, contact.uid, contact.name)
    if (connection.account !== account || connection.api !== api) {
      throw AppError.conflict('Kết nối Zalo đã thay đổi. Hãy làm mới.')
    }
    return profile
  },

  async history(phone: string, conversationId: string, page: number) {
    const connection = await getDirectZaloConnection()
    const { account } = connection
    if (!account) throw AppError.validation('Hãy kết nối Zalo bằng mã QR.')
    const contact = await verifyRecipient(account, phone, conversationId)
    if (connection.account !== account) {
      throw AppError.conflict('Kết nối Zalo đã thay đổi. Hãy làm mới.')
    }
    if (page === 1) await requestDirectZaloHistory(connection)
    return zaloDirectRepository.history(account, contact.uid, page)
  },

  async friendStatus(phone: string, contactId: string): Promise<ZaloFriendStatus> {
    const { api, uid, assertConnected } = await connectedRecipient(phone, contactId)
    const status = await readFriendStatus(api, uid)
    assertConnected()
    return status
  },

  async stickers(phone: string, contactId: string, options: ReturnType<typeof readStickerQuery>) {
    const { api, assertConnected } = await connectedRecipient(phone, contactId)
    const stickers = await directStickerPreviews(api, options).catch(() => {
      throw AppError.conflict('Không tải được nhãn dán Zalo. Hãy thử lại.')
    })
    assertConnected()
    return stickers
  },

  async inviteFriend(
    phone: string,
    contactId: string,
    message: string
  ): Promise<ZaloFriendInviteResult> {
    const { account, api, uid, assertConnected } = await connectedRecipient(phone, contactId)
    const key = `${account.userId}:${account.accountUid}:${uid}`
    if (inviting.has(key)) throw AppError.conflict('Đang xử lý lời mời kết bạn cho liên hệ này.')
    inviting.add(key)
    try {
      const profile = await api.findUser(phone).catch(() => undefined)
      if (directZaloUid(profile?.uid) !== uid) {
        throw AppError.conflict('Chưa xác minh được số điện thoại trên Zalo. Hãy làm mới liên hệ.')
      }
      const status = await readFriendStatus(api, uid)
      assertConnected()
      if (status !== 'available') return { status, sent: false }

      try {
        await api.sendFriendRequest(message, uid)
        return { status: 'pending', sent: true }
      } catch (error) {
        assertConnected()
        const current = await readFriendStatus(api, uid).catch(() => undefined)
        assertConnected()
        if (current && current !== 'available') return { status: current, sent: false }
        const code = error instanceof ZaloApiError ? Number(error.code) : 0
        if (Number.isSafeInteger(code) && code) {
          throw AppError.validation(`Zalo từ chối lời mời kết bạn (mã ${code}).`)
        }
        throw AppError.conflict(
          'Chưa xác nhận được lời mời. Hãy kiểm tra trạng thái trên Zalo trước khi thử lại.'
        )
      }
    } finally {
      inviting.delete(key)
    }
  },

  async send(phone: string, input: ZaloSendInput, content: string): Promise<string> {
    const connection = await getDirectZaloConnection()
    const { account, api } = connection
    if (!account || !api) throw AppError.validation('Hãy kết nối Zalo bằng mã QR.')
    const contact = await verifyRecipient(account, phone, input.conversationId)
    if (input.contactId !== input.conversationId || connection.api !== api) {
      throw AppError.conflict('Kết nối Zalo hoặc người nhận đã thay đổi. Hãy làm mới.')
    }
    const attachment =
      input.attachment === undefined ? undefined : decodeZaloAttachment(input.attachment)
    const sticker = input.sticker
    if (attachment && attachment.kind !== 'image' && content) {
      throw AppError.validation('Hãy gửi lời nhắn riêng với loại tệp này.')
    }
    if ((attachment?.kind === 'file' || attachment?.kind === 'video') && !connection.ready) {
      throw AppError.conflict('Kênh tải tệp Zalo chưa sẵn sàng. Hãy kiểm tra kết nối rồi thử lại.')
    }
    const key = `${account.userId}:${account.accountUid}:${contact.uid}`
    if (sending.has(key)) throw AppError.conflict('Đang xử lý tin nhắn trước trong hội thoại này.')
    sending.add(key)
    const startedAt = Date.now()
    try {
      let id: string
      try {
        if (sticker) {
          const result = await api.sendSticker(
            { id: sticker.id, cateId: sticker.catId, type: sticker.type },
            contact.uid,
            ThreadType.User
          )
          id = String(result?.msgId ?? '')
        } else {
          const result = attachment
            ? await sendDirectZaloAttachment(
                api,
                { msg: content, attachments: attachment.source },
                contact.uid
              )
            : await api.sendMessage(content, contact.uid, ThreadType.User)
          id = String((attachment ? result?.attachment?.[0]?.msgId : result?.message?.msgId) ?? '')
        }
        if (!/^\d{1,40}$/.test(id) || id === '0') throw new Error('Missing message ID')
      } catch (error) {
        const providerError = error instanceof ZaloApiError ? error : undefined
        const code = Number(providerError?.code)
        if (providerError && code && Number.isSafeInteger(code)) {
          const reason = providerError.message.replace(/\s+/g, ' ').trim().slice(0, 200)
          throw AppError.validation(
            `Zalo từ chối gửi tin (mã ${code}).${reason ? ` ${reason}` : ''}`
          )
        }

        void requestDirectZaloHistory(connection, 1_000)
        // This fallback only compares the text of regular messages.
        for (const wait of attachment || sticker ? [] : [0, 500, 1_500]) {
          if (wait) await delay(wait)
          if (connection.api !== api) break
          if (
            await zaloDirectRepository
              .hasSentText(account, contact.uid, content, startedAt)
              .catch(() => false)
          ) {
            return threadKey(contact.uid)
          }
        }
        throw new AppError(
          ErrorCode.ZALO_SEND_UNCONFIRMED,
          'Chưa xác nhận được tin đã gửi. Hãy kiểm tra lịch sử trước khi gửi lại.'
        )
      }
      const displayedContent = attachment
        ? [attachment.name, content].filter(Boolean).join('\n')
        : content
      await zaloDirectRepository
        .saveMessage(account, contact.uid, {
          messageId: id,
          outgoing: true,
          senderName: account.accountName,
          content: sticker ? JSON.stringify(sticker) : displayedContent,
          contentType: sticker ? 'sticker' : (attachment?.kind ?? 'text'),
          deleted: false,
          sentAt: Date.now()
        })
        .catch(() => console.error('[zalo] Không ghi được lịch sử tin đã gửi.'))
      return threadKey(contact.uid)
    } finally {
      sending.delete(key)
    }
  }
}

export function isDirectZaloThread(value: unknown): boolean {
  return typeof value === 'string' && /^zd_\d{1,40}$/.test(value)
}
