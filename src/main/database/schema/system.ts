import { sql } from 'drizzle-orm'
import {
  bigint,
  index,
  longtext,
  mysqlTable,
  text,
  uniqueIndex,
  varchar
} from 'drizzle-orm/mysql-core'
import { timestamps } from './base'
import { users } from './auth'

/** Cấu hình dạng key–value (tên trung tâm, tiền tố mã, ...) */
export const settings = mysqlTable(
  'settings',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    key: varchar('key', { length: 255 }).notNull(),
    value: longtext('value')
      .notNull()
      .default(sql`('')`),
    groupKey: varchar('group_key', { length: 255 }).notNull().default('general'),
    description: text('description'),
    ...timestamps
  },
  (t) => ({
    keyIdx: uniqueIndex('settings_key_unique').on(t.key)
  })
)

/** Nhật ký thao tác — ghi mọi hành động thay đổi dữ liệu để truy vết */
export const logs = mysqlTable(
  'logs',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    userId: bigint('user_id', { mode: 'number', unsigned: true }).references(() => users.id),
    username: varchar('username', { length: 255 }),
    /** create | update | delete | login | logout | export | import ... */
    action: varchar('action', { length: 32 }).notNull(),
    entity: varchar('entity', { length: 255 }).notNull(),
    entityId: bigint('entity_id', { mode: 'number', unsigned: true }),
    description: text('description'),
    ipAddress: text('ip_address'),
    /** JSON chuỗi hoá: payload rút gọn của thao tác */
    metadata: longtext('metadata'),
    ...timestamps
  },
  (t) => ({
    userIdx: index('logs_user_idx').on(t.userId),
    entityIdx: index('logs_entity_idx').on(t.entity),
    createdIdx: index('logs_created_idx').on(t.createdAt)
  })
)

export type SettingRow = typeof settings.$inferSelect
export type LogRow = typeof logs.$inferSelect

// Bộ đếm theo loại mã và tiền tố. Phiếu thu có thêm năm-tháng trong tiền tố.
export const codeSequences = mysqlTable(
  'code_sequences',
  {
    scope: varchar('scope', { length: 32 }).notNull(),
    prefix: varchar('prefix', { length: 255 }).notNull(),
    currentValue: bigint('current_value', { mode: 'number', unsigned: true }).notNull()
  },
  (table) => [uniqueIndex('code_sequences_scope_prefix_unique').on(table.scope, table.prefix)]
)
