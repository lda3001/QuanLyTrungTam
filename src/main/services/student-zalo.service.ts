import {
  ZALO_FRIEND_MESSAGE_MAX,
  type ZaloChatHistory,
  type ZaloChatTarget,
  type ZaloContactProfile,
  type ZaloFriendInviteInput,
  type ZaloFriendInviteResult,
  type ZaloFriendStatus,
  type ZaloRecipient,
  type ZaloSendInput,
  type ZaloSticker,
  type ZaloStickerQuery
} from '@shared/types/zalo-chat'
import { ZALO_DEFAULT_STICKER_CATEGORY } from '@shared/utils/zalo-stickers'
import { normalizeZaloPhone } from '@shared/utils/zalo-phone'
import { PERMISSIONS } from '@shared/constants/permissions'
import { ErrorCode } from '@shared/types/common'
import { AppError } from '../utils/errors'
import { decodeZaloAttachment } from './zalo-attachment'
import { audit } from './audit'
import { sessionStore } from './session.store'
import { studentService } from './student.service'
import { zaloRequest } from './zalo-crm.client'
import { zaloConfig } from './zalo-crm.config'
import { isDirectZaloThread, zaloDirectChat } from './zalo-direct-chat.service'
import { withProfileImages } from './zalo-contact-profile'
import { readStickerQuery, stickerPreviews, validateSticker } from './zalo-stickers'

type Config = ReturnType<typeof zaloConfig>
type Contact = {
  id: string
  fullName: string | null
  phone: string | null
  zaloUid: string | null
  avatarUrl?: string | null
}
type Conversation = {
  id: string
  zaloAccountId: string
  threadType: string
  externalThreadId: string | null
  contact: Contact | null
}
type Message = {
  id: string
  senderType: string
  senderName: string | null
  content: string | null
  contentType: string
  isDeleted: boolean
  sentAt: string
}
const PAGE_SIZE = 50

function contactUid(contact: Contact): string | undefined {
  return contact.zaloUid?.replace(/_0$/, '') || undefined
}

function crmId(value: unknown): string {
  if (typeof value !== 'string' || !/^[\w-]{1,100}$/.test(value)) {
    throw AppError.validation('Mã liên hệ hoặc hội thoại Zalo không hợp lệ.')
  }
  return value
}

function directFriendContact(value: unknown): string {
  if (typeof value !== 'string' || !isDirectZaloThread(value)) {
    throw AppError.validation('Hãy kết nối trực tiếp bằng mã QR để gửi lời mời kết bạn.')
  }
  return value
}

async function recipientPhone(studentId: number, recipient: ZaloRecipient) {
  if (!sessionStore.has(PERMISSIONS.STUDENT_VIEW)) throw AppError.forbidden()
  if (!Number.isSafeInteger(studentId) || studentId < 1) throw AppError.notFound('Học viên')
  if (recipient !== 'student' && recipient !== 'guardian') {
    throw AppError.validation('Vui lòng chọn người nhận.')
  }
  const student = await studentService.get(studentId)
  const phone = normalizeZaloPhone(recipient === 'student' ? student.phone : student.guardianPhone)
  if (!phone) throw AppError.validation('Số điện thoại người nhận còn thiếu hoặc không hợp lệ.')
  return phone
}

function phoneSearch(phone: string): string {
  // CRM uses Prisma contains. The wildcard allows spaces and punctuation between digits.
  // The exact phone comparison below rejects other numbers returned by this search.
  return (/^0\d{9}$/.test(phone) ? phone.slice(1) : phone).split('').join('%')
}

async function findContact(config: Config, phone: string, search: string): Promise<Contact> {
  const matches = new Map<string, Contact>()
  const limit = 100
  for (let page = 1; ; page++) {
    const params = new URLSearchParams({ search, page: String(page), limit: String(limit) })
    const result = await zaloRequest<{ contacts: Contact[]; total: number }>(
      config,
      `contacts?${params}`
    )
    for (const contact of result.contacts) {
      if (normalizeZaloPhone(contact.phone) === phone) matches.set(contact.id, contact)
    }
    if (matches.size > 1) {
      throw AppError.conflict(
        'Nhiều liên hệ ZaloCRM có cùng số điện thoại. Hãy kiểm tra trong ZaloCRM.'
      )
    }
    if (result.contacts.length < limit || page * limit >= result.total) break
  }
  const contact = matches.values().next().value
  if (!contact || !contactUid(contact)) {
    throw AppError.validation(
      'Chưa có liên hệ Zalo khớp số này. Hãy đồng bộ danh bạ hoặc cập nhật số điện thoại trong ZaloCRM.'
    )
  }
  return contact
}

function matchesConversation(
  conversation: Conversation,
  config: Config,
  phone: string,
  contactId?: string
): boolean {
  const contact = conversation.contact
  return (
    conversation.zaloAccountId === config.accountId &&
    conversation.threadType === 'user' &&
    !!contact &&
    (!contactId || contact.id === contactId) &&
    normalizeZaloPhone(contact.phone) === phone &&
    !!contactUid(contact) &&
    contactUid(contact) === conversation.externalThreadId
  )
}

async function assertConversation(
  config: Config,
  phone: string,
  conversationId: string,
  contactId?: string
) {
  const conversation = await zaloRequest<Conversation>(
    config,
    `conversations/${crmId(conversationId)}`
  )
  if (!matchesConversation(conversation, config, phone, contactId)) {
    throw AppError.conflict('Hội thoại Zalo đã thay đổi người nhận. Hãy làm mới liên hệ.')
  }
}

export const studentZaloService = {
  async resolve(studentId: number, recipient: ZaloRecipient): Promise<ZaloChatTarget> {
    const phone = await recipientPhone(studentId, recipient)
    const direct = await zaloDirectChat.resolve(phone)
    if (direct) return direct
    const config = zaloConfig()
    const accounts = await zaloRequest<
      { id: string; displayName: string | null; phone: string | null }[]
    >(config, 'zalo-accounts')
    const account = accounts.find(({ id }) => id === config.accountId)
    if (!account) throw AppError.validation('Tài khoản Zalo đã cấu hình không có trong ZaloCRM.')

    const search = phoneSearch(phone)
    const contact = await findContact(config, phone, search)
    const limit = 100
    let conversationId: string | null = null
    for (let page = 1; !conversationId; page++) {
      const params = new URLSearchParams({
        search,
        accountId: config.accountId,
        threadType: 'user',
        page: String(page),
        limit: String(limit)
      })
      const result = await zaloRequest<{ conversations: Conversation[]; total: number }>(
        config,
        `conversations?${params}`
      )
      const conversation = result.conversations.find((item) =>
        matchesConversation(item, config, phone, contact.id)
      )
      conversationId = conversation?.id ?? null
      if (result.conversations.length < limit || page * limit >= result.total) break
    }
    return {
      contactId: contact.id,
      contactName: contact.fullName,
      conversationId,
      accountName: account.displayName || account.phone || 'Zalo của trung tâm'
    }
  },

  async profile(
    studentId: number, recipient: ZaloRecipient, rawContactId: string
  ): Promise<ZaloContactProfile> {
    const phone = await recipientPhone(studentId, recipient)
    const contactId = crmId(rawContactId)
    if (isDirectZaloThread(contactId)) return zaloDirectChat.profile(phone, contactId)
    const config = zaloConfig()
    const contact = await findContact(config, phone, phoneSearch(phone))
    const uid = contactUid(contact)
    if (contactId !== contact.id || !uid) {
      throw AppError.conflict('Liên hệ Zalo đã thay đổi. Hãy làm mới liên hệ.')
    }
    return withProfileImages({
      uid, zaloName: contact.fullName ?? undefined, avatar: contact.avatarUrl ?? undefined
    })
  },

  async history(
    studentId: number,
    recipient: ZaloRecipient,
    conversationId: string,
    page: number
  ): Promise<ZaloChatHistory> {
    if (!Number.isSafeInteger(page) || page < 1) {
      throw AppError.validation('Trang tin nhắn không hợp lệ.')
    }
    const phone = await recipientPhone(studentId, recipient)
    if (isDirectZaloThread(conversationId)) return zaloDirectChat.history(phone, conversationId, page)
    const config = zaloConfig()
    await assertConversation(config, phone, conversationId)
    const result = await zaloRequest<{ messages: Message[]; total: number }>(
      config,
      `conversations/${conversationId}/messages?page=${page}&limit=${PAGE_SIZE}`
    )
    return {
      messages: result.messages.map((message) => ({
        id: message.id,
        outgoing: message.senderType === 'self',
        senderName: message.senderName,
        content:
          !message.isDeleted && ['text', 'sticker'].includes(message.contentType)
            ? message.content
            : null,
        contentType: message.contentType,
        deleted: message.isDeleted,
        sentAt: message.sentAt
      })),
      hasOlder: page * PAGE_SIZE < result.total
    }
  },

  async stickers(
    studentId: number,
    recipient: ZaloRecipient,
    query: ZaloStickerQuery
  ): Promise<ZaloSticker[]> {
    const phone = await recipientPhone(studentId, recipient)
    const contactId = crmId(query?.contactId)
    const options = readStickerQuery(query)
    if (isDirectZaloThread(contactId)) return zaloDirectChat.stickers(phone, contactId, options)
    const config = zaloConfig()
    const contact = await findContact(config, phone, phoneSearch(phone))
    if (contact.id !== contactId) {
      throw AppError.conflict('Liên hệ Zalo đã thay đổi. Hãy làm mới liên hệ.')
    }
    const params = new URLSearchParams({ accountId: config.accountId })
    let path = 'stickers/category'
    if (options.ids) {
      path = 'stickers/detail'
      params.set('ids', options.ids.join(','))
    } else if (options.keyword) {
      path = 'stickers/search'
      params.set('keyword', options.keyword)
    } else {
      params.set('cateId', String(ZALO_DEFAULT_STICKER_CATEGORY))
    }
    return stickerPreviews(await zaloRequest(config, `${path}?${params}`), options.ids)
  },

  async friendStatus(
    studentId: number,
    recipient: ZaloRecipient,
    rawContactId: string
  ): Promise<ZaloFriendStatus> {
    const phone = await recipientPhone(studentId, recipient)
    return zaloDirectChat.friendStatus(phone, directFriendContact(rawContactId))
  },

  async inviteFriend(
    studentId: number,
    recipient: ZaloRecipient,
    input: ZaloFriendInviteInput
  ): Promise<ZaloFriendInviteResult> {
    const phone = await recipientPhone(studentId, recipient)
    const contactId = directFriendContact(input?.contactId)
    const message = typeof input?.message === 'string' ? input.message.trim() : ''
    if (!message || message.length > ZALO_FRIEND_MESSAGE_MAX) {
      throw AppError.validation(`Lời nhắn kết bạn phải có từ 1 đến ${ZALO_FRIEND_MESSAGE_MAX} ký tự.`)
    }
    const result = await zaloDirectChat.inviteFriend(phone, contactId, message)
    if (result.sent) {
      await audit('zalo-friend-invite', 'students', studentId, 'Gửi lời mời kết bạn Zalo', { recipient })
    }
    return result
  },

  async send(studentId: number, recipient: ZaloRecipient, input: ZaloSendInput): Promise<string> {
    const content = typeof input?.content === 'string' ? input.content.trim() : ''
    const attachment = input?.attachment
    const sticker = input?.sticker === undefined ? undefined : validateSticker(input.sticker)
    if (sticker && (content || attachment !== undefined)) {
      throw AppError.validation('Hãy gửi nhãn dán riêng với tin nhắn và tệp đính kèm.')
    }
    if (!content && attachment === undefined && !sticker) {
      throw AppError.validation('Vui lòng nhập tin nhắn hoặc chọn tệp hay nhãn dán.')
    }
    const contactId = crmId(input?.contactId)
    const phone = await recipientPhone(studentId, recipient)
    if (isDirectZaloThread(contactId) || isDirectZaloThread(input.conversationId)) {
      const directId = await zaloDirectChat.send(phone, { ...input, sticker }, content)
      await audit('zalo-send', 'students', studentId, 'Gửi tin nhắn Zalo', { recipient, conversationId: directId })
      return directId
    }
    let photo: FormData | undefined
    if (attachment !== undefined) {
      const { source } = decodeZaloAttachment(attachment)
      if (!source.filename.endsWith('.png')) {
        throw AppError.validation('Hãy kết nối Zalo bằng mã QR để gửi loại tệp này.')
      }
      photo = new FormData()
      photo.set('file', new Blob([new Uint8Array(source.data)], { type: 'image/png' }), source.filename)
      photo.set('caption', content)
    }
    const config = zaloConfig()
    let conversationId = input.conversationId

    if (conversationId === null) {
      const contact = await findContact(config, phone, phoneSearch(phone))
      if (contact.id !== contactId) {
        throw AppError.conflict('Liên hệ Zalo đã thay đổi. Hãy làm mới liên hệ.')
      }
      const path = `zalo-accounts/${crmId(config.accountId)}/conversations/for-user`
      const result = await zaloRequest<{ conversation: { id: string } }>(config, path, {
        zaloUid: contactUid(contact)
      })
      conversationId = result.conversation.id
    }
    await assertConversation(config, phone, conversationId, contactId)

    let message: { id: string }
    try {
      if (photo) {
        const sent = await zaloRequest<{
          messages?: { id: string; contentType: string; zaloMsgId?: string | null }[]
        }>(
          config, `conversations/${conversationId}/attachments`, photo
        )
        const confirmed = sent?.messages?.find(
          (item) => item.contentType === 'image' && item.id && item.zaloMsgId
        )
        if (!confirmed) {
          throw new AppError(ErrorCode.UNKNOWN, 'ZaloCRM chưa xác nhận ảnh đã gửi.')
        }
        message = confirmed
      } else {
        const payload = sticker ? { content: '', contentType: 'sticker', sticker } : { content }
        message = await zaloRequest(config, `conversations/${conversationId}/messages`, payload)
      }
    } catch (error) {
      if (error instanceof AppError && error.code === ErrorCode.UNKNOWN) {
        throw new AppError(
          ErrorCode.ZALO_SEND_UNCONFIRMED,
          'Chưa xác nhận được tin đã gửi. Hãy kiểm tra lịch sử trước khi gửi lại.'
        )
      }
      throw error
    }
    await audit('zalo-send', 'students', studentId, 'Gửi tin nhắn Zalo', {
      recipient,
      conversationId,
      messageId: message.id
    })
    return conversationId
  }
}
