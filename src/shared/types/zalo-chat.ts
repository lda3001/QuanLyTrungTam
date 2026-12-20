export type ZaloRecipient = 'student' | 'guardian'

export interface ZaloInboxQuery {
  mode: 'recent' | 'contacts'
  keyword?: string
  page?: number
  pageSize?: number
}

export interface ZaloInboxEntry {
  studentId: number
  studentCode: string
  studentName: string
  recipient: ZaloRecipient
  name: string
  phone: string
  avatar: string | null
  lastMessage: {
    content: string | null
    contentType: string
    outgoing: boolean
    deleted: boolean
    sentAt: number
  } | null
}

export interface ZaloChatTarget {
  contactId: string
  contactName: string | null
  conversationId: string | null
  accountName: string
}

export interface ZaloContactProfile {
  uid: string
  zaloName?: string
  displayName?: string
  username?: string
  avatar?: string
  cover?: string
  description?: string
  gender?: 'male' | 'female'
  birthday?: string
}

export interface ZaloChatMessage {
  id: string
  outgoing: boolean
  senderName: string | null
  content: string | null
  contentType: string
  deleted: boolean
  sentAt: string
}

export interface ZaloChatHistory {
  messages: ZaloChatMessage[]
  hasOlder: boolean
}

export interface ZaloSendInput {
  contactId: string
  conversationId: string | null
  content: string
  attachment?: ZaloAttachmentInput
  sticker?: ZaloStickerReference
}

export interface ZaloStickerReference {
  id: number
  catId: number
  type: number
}

export interface ZaloSticker extends ZaloStickerReference {
  label?: string
  image?: string
}

export interface ZaloStickerQuery {
  contactId: string
  keyword?: string
  ids?: string
}

export interface ZaloAttachmentInput {
  name: string
  base64: string
}

export const ZALO_FRIEND_MESSAGE_MAX = 150

export type ZaloFriendStatus = 'available' | 'friends' | 'pending'

export interface ZaloFriendInviteInput {
  contactId: string
  message: string
}

export interface ZaloFriendInviteResult {
  status: Exclude<ZaloFriendStatus, 'available'>
  sent: boolean
}

export interface ZaloConnectionStatus {
  state: 'unconfigured' | 'connecting' | 'connected' | 'disconnected'
  provider?: 'direct' | 'crm'
  accountName?: string
  message?: string
}

export interface ZaloQrStatus {
  state: 'waiting' | 'scannable' | 'scanned' | 'connected' | 'error'
  image?: string
  message?: string
}
