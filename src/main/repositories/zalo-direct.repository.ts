import { execute, inTransaction, queryOne, queryRows } from '../database/connection'
import type { ZaloChatHistory, ZaloChatMessage } from '@shared/types/zalo-chat'
import { AppError } from '../utils/errors'

export interface DirectZaloAccount {
  userId: number
  accountUid: string
  accountName: string
  credentials: string | null
}

export interface DirectZaloContact {
  uid: string
  name: string
}

type StoredMessage = Omit<ZaloChatMessage, 'id' | 'sentAt'> & { messageId: string; sentAt: number }
const PAGE_SIZE = 50

export const zaloDirectRepository = {
  getAccount(userId: number): Promise<DirectZaloAccount | undefined> {
    return queryOne(
      `SELECT user_id AS userId, account_uid AS accountUid, account_name AS accountName, credentials
       FROM zalo_direct_sessions WHERE user_id = ?`,
      userId
    )
  },

  async saveAccount(account: DirectZaloAccount): Promise<void> {
    try {
      await inTransaction(async () => {
        const current = await queryOne<{ userId: number }>(
          'SELECT user_id AS userId FROM zalo_direct_sessions WHERE user_id = ? FOR UPDATE',
          account.userId
        )
        if (current) {
          await execute(
            `UPDATE zalo_direct_sessions SET account_uid = ?, account_name = ?, credentials = ?, updated_at = ?
             WHERE user_id = ?`,
            account.accountUid,
            account.accountName,
            account.credentials,
            Date.now(),
            account.userId
          )
        } else {
          await execute(
            `INSERT INTO zalo_direct_sessions (user_id, account_uid, account_name, credentials, updated_at)
             VALUES (?, ?, ?, ?, ?)`,
            account.userId,
            account.accountUid,
            account.accountName,
            account.credentials,
            Date.now()
          )
        }
      })
    } catch (error) {
      if ((error as { code?: string }).code === 'ER_DUP_ENTRY') {
        throw AppError.conflict('Tài khoản Zalo này đã được kết nối với một người dùng khác.')
      }
      throw error
    }
  },

  async disconnect(userId: number): Promise<void> {
    await execute('DELETE FROM zalo_direct_sessions WHERE user_id = ?', userId)
  },

  getContact(account: DirectZaloAccount, phone: string): Promise<DirectZaloContact | undefined> {
    return queryOne(
      `SELECT contact_uid AS uid, contact_name AS name FROM zalo_direct_contacts
       WHERE user_id = ? AND account_uid = ? AND phone = ?`,
      account.userId,
      account.accountUid,
      phone
    )
  },

  async saveContact(
    account: DirectZaloAccount,
    phone: string,
    contact: DirectZaloContact
  ): Promise<void> {
    await execute(
      `INSERT INTO zalo_direct_contacts (user_id, account_uid, phone, contact_uid, contact_name)
       VALUES (?, ?, ?, ?, ?) AS data
       ON DUPLICATE KEY UPDATE contact_uid = data.contact_uid, contact_name = data.contact_name`,
      account.userId,
      account.accountUid,
      phone,
      contact.uid,
      contact.name
    )
  },

  async saveMessage(
    account: DirectZaloAccount,
    uid: string,
    message: StoredMessage
  ): Promise<void> {
    await execute(
      `INSERT INTO zalo_direct_messages
        (user_id, account_uid, contact_uid, message_id, sender_name, outgoing, content, content_type, deleted, sent_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM DUAL WHERE EXISTS (
         SELECT 1 FROM zalo_direct_contacts WHERE user_id = ? AND account_uid = ? AND contact_uid = ?
       ) ON DUPLICATE KEY UPDATE content =
         IF(zalo_direct_messages.deleted = 0, COALESCE(zalo_direct_messages.content, ?), NULL)`,
      account.userId,
      account.accountUid,
      uid,
      message.messageId,
      message.senderName,
      Number(message.outgoing),
      message.content,
      message.contentType,
      Number(message.deleted),
      message.sentAt,
      account.userId,
      account.accountUid,
      uid,
      message.content
    )
  },

  async hasSentText(
    account: DirectZaloAccount,
    uid: string,
    content: string,
    since: number
  ): Promise<boolean> {
    return !!(await queryOne(
      `SELECT 1 FROM zalo_direct_messages
       WHERE user_id = ? AND account_uid = ? AND contact_uid = ? AND sent_at >= ?
         AND outgoing = 1 AND deleted = 0 AND content_type = 'text'
         AND CAST(content AS BINARY) = CAST(? AS BINARY)
       LIMIT 1`,
      account.userId,
      account.accountUid,
      uid,
      since,
      content
    ))
  },

  async recall(account: DirectZaloAccount, uid: string, messageId: string): Promise<void> {
    await execute(
      `UPDATE zalo_direct_messages SET deleted = 1, content = NULL
       WHERE user_id = ? AND account_uid = ? AND contact_uid = ? AND message_id = ?`,
      account.userId,
      account.accountUid,
      uid,
      messageId
    )
  },

  async history(account: DirectZaloAccount, uid: string, page: number): Promise<ZaloChatHistory> {
    const rows = await queryRows<{
      id: number
      senderName: string | null
      outgoing: number
      content: string | null
      contentType: string
      deleted: number
      sentAt: number
    }>(
      `SELECT id, sender_name AS senderName, outgoing, content, content_type AS contentType, deleted, sent_at AS sentAt
       FROM zalo_direct_messages
       WHERE user_id = ? AND account_uid = ? AND contact_uid = ?
       ORDER BY sent_at DESC, id DESC LIMIT ? OFFSET ?`,
      account.userId,
      account.accountUid,
      uid,
      PAGE_SIZE + 1,
      (page - 1) * PAGE_SIZE
    )
    return {
      hasOlder: rows.length > PAGE_SIZE,
      messages: rows
        .slice(0, PAGE_SIZE)
        .reverse()
        .map((row) => ({
          ...row,
          id: String(row.id),
          outgoing: !!row.outgoing,
          deleted: !!row.deleted,
          sentAt: new Date(Number(row.sentAt)).toISOString()
        }))
    }
  }
}
