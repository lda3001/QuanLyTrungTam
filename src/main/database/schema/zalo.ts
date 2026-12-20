import {
  bigint,
  index,
  int,
  longtext,
  mysqlTable,
  primaryKey,
  uniqueIndex,
  varchar
} from 'drizzle-orm/mysql-core'
import { users } from './auth'

export const zaloDirectSessions = mysqlTable(
  'zalo_direct_sessions',
  {
    userId: bigint('user_id', { mode: 'number', unsigned: true })
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountUid: varchar('account_uid', { length: 40 }).notNull(),
    accountName: varchar('account_name', { length: 255 }).notNull(),
    credentials: longtext('credentials'),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull()
  },
  (table) => ({
    account: uniqueIndex('zalo_direct_sessions_account_unique').on(table.accountUid)
  })
)

export const zaloDirectContacts = mysqlTable(
  'zalo_direct_contacts',
  {
    userId: bigint('user_id', { mode: 'number', unsigned: true })
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountUid: varchar('account_uid', { length: 40 }).notNull(),
    phone: varchar('phone', { length: 20 }).notNull(),
    contactUid: varchar('contact_uid', { length: 40 }).notNull(),
    contactName: varchar('contact_name', { length: 255 }).notNull()
  },
  (table) => ({
    key: primaryKey({ columns: [table.userId, table.accountUid, table.phone] }),
    thread: index('zalo_direct_contacts_thread_idx').on(
      table.userId,
      table.accountUid,
      table.contactUid
    )
  })
)

export const zaloDirectMessages = mysqlTable(
  'zalo_direct_messages',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    userId: bigint('user_id', { mode: 'number', unsigned: true })
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountUid: varchar('account_uid', { length: 40 }).notNull(),
    contactUid: varchar('contact_uid', { length: 40 }).notNull(),
    messageId: varchar('message_id', { length: 128 }).notNull(),
    senderName: varchar('sender_name', { length: 255 }),
    outgoing: int('outgoing').notNull(),
    content: longtext('content'),
    contentType: varchar('content_type', { length: 32 }).notNull(),
    deleted: int('deleted').notNull().default(0),
    sentAt: bigint('sent_at', { mode: 'number' }).notNull()
  },
  (table) => ({
    message: uniqueIndex('zalo_direct_messages_provider_unique').on(
      table.userId,
      table.accountUid,
      table.contactUid,
      table.messageId
    ),
    history: index('zalo_direct_messages_history_idx').on(
      table.userId,
      table.accountUid,
      table.contactUid,
      table.sentAt,
      table.id
    )
  })
)
