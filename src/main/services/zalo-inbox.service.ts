import { PERMISSIONS } from '@shared/constants/permissions'
import type { ZaloInboxQuery } from '@shared/types/zalo-chat'
import { normalizeZaloPhone } from '@shared/utils/zalo-phone'
import { listZaloRecipients, type MessagePreview } from '../repositories/zalo-inbox.repository'
import { AppError } from '../utils/errors'
import { sessionStore } from './session.store'
import { zaloRequest } from './zalo-crm.client'
import { readZaloConfig, type ZaloConfig } from './zalo-crm.config'
import { getDirectZaloConnection } from './zalo-direct.session'

type CrmConversation = {
  zaloAccountId: string
  threadType: string
  contact?: { phone?: string | null }
  messages?: {
    content?: string | null
    contentType?: string
    senderType?: string
    isDeleted?: boolean
    sentAt: string
  }[]
}

async function legacyPreviews(config: ZaloConfig): Promise<MessagePreview[]> {
  const previews = new Map<string, MessagePreview>()
  const limit = 100
  for (let page = 1; ; page++) {
    const params = new URLSearchParams({
      accountId: config.accountId,
      threadType: 'user',
      page: String(page),
      limit: String(limit)
    })
    const result = await zaloRequest<{ conversations: CrmConversation[]; total: number }>(
      config,
      `conversations?${params}`
    )
    for (const conversation of result.conversations) {
      if (conversation.zaloAccountId !== config.accountId || conversation.threadType !== 'user')
        continue
      const phone = normalizeZaloPhone(conversation.contact?.phone)
      const message = conversation.messages?.[0]
      if (!phone || !message) continue
      const sentAt = Date.parse(message.sentAt)
      if (!Number.isFinite(sentAt) || (previews.get(phone)?.sentAt ?? 0) >= sentAt) continue
      const contentType = message.contentType || 'text'
      previews.set(phone, {
        phone,
        sentAt,
        contentType,
        content:
          contentType === 'text' && !message.isDeleted
            ? (message.content?.slice(0, 240) ?? null)
            : null,
        outgoing: message.senderType === 'self',
        deleted: !!message.isDeleted
      })
    }
    if (result.conversations.length < limit || page * limit >= result.total)
      return [...previews.values()]
  }
}

export async function listZaloInbox(input: ZaloInboxQuery) {
  if (!sessionStore.has(PERMISSIONS.STUDENT_VIEW)) throw AppError.forbidden()
  const query: ZaloInboxQuery = {
    ...input,
    mode: input?.mode === 'contacts' ? 'contacts' : 'recent'
  }
  if (query.mode === 'contacts') return listZaloRecipients(query)
  const { account } = await getDirectZaloConnection()
  if (account) return listZaloRecipients(query, { account })
  const legacy = readZaloConfig()
  if (legacy) return listZaloRecipients(query, { previews: await legacyPreviews(legacy) })
  return listZaloRecipients(query)
}
