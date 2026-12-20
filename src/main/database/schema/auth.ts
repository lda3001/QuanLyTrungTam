import {
  bigint,
  index,
  int,
  longtext,
  mysqlTable,
  text,
  uniqueIndex,
  varchar
} from 'drizzle-orm/mysql-core'
import { timestamps } from './base'
import { teachers } from './people'

/** Vai trò: admin / manager / teacher / cashier (và vai trò tự tạo) */
export const roles = mysqlTable(
  'roles',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    code: varchar('code', { length: 255 }).notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    description: text('description'),
    /** 1 = vai trò hệ thống, không cho xoá */
    isSystem: int('is_system').notNull().default(0),
    ...timestamps
  },
  (t) => ({
    codeIdx: uniqueIndex('roles_code_unique').on(t.code),
    deletedIdx: index('roles_deleted_idx').on(t.deletedAt)
  })
)

/** Danh mục quyền — seed từ hằng số PERMISSIONS, dùng để render cây phân quyền */
export const permissions = mysqlTable(
  'permissions',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    code: varchar('code', { length: 255 }).notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    groupKey: varchar('group_key', { length: 255 }).notNull().default('other'),
    ...timestamps
  },
  (t) => ({
    codeIdx: uniqueIndex('permissions_code_unique').on(t.code),
    groupIdx: index('permissions_group_idx').on(t.groupKey)
  })
)

/** Bảng nối vai trò ↔ quyền */
export const rolePermissions = mysqlTable(
  'role_permissions',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    roleId: bigint('role_id', { mode: 'number', unsigned: true })
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permissionCode: varchar('permission_code', { length: 255 }).notNull(),
    ...timestamps
  },
  (t) => ({
    roleIdx: index('role_permissions_role_idx').on(t.roleId),
    uniqIdx: uniqueIndex('role_permissions_unique').on(t.roleId, t.permissionCode)
  })
)

/** Tài khoản đăng nhập / nhân viên */
export const users = mysqlTable(
  'users',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    username: varchar('username', { length: 255 }).notNull(),
    /** Định dạng: scrypt$N$r$p$<salt-hex>$<hash-hex> — không bao giờ lưu plaintext */
    passwordHash: text('password_hash').notNull(),
    fullName: varchar('full_name', { length: 255 }).notNull(),
    email: text('email'),
    phone: varchar('phone', { length: 255 }),
    roleId: bigint('role_id', { mode: 'number', unsigned: true })
      .notNull()
      .references(() => roles.id),
    /** Liên kết tới hồ sơ giáo viên nếu tài khoản này là giáo viên */
    teacherId: bigint('teacher_id', { mode: 'number', unsigned: true }).references(
      () => teachers.id
    ),
    avatar: longtext('avatar'),
    isActive: int('is_active').notNull().default(1),
    lastLoginAt: bigint('last_login_at', { mode: 'number' }),
    /** Cơ chế "quên mật khẩu nội bộ": câu hỏi + đáp án đã băm */
    securityQuestion: text('security_question'),
    securityAnswerHash: text('security_answer_hash'),
    ...timestamps
  },
  (t) => ({
    usernameIdx: uniqueIndex('users_username_unique').on(t.username),
    roleIdx: index('users_role_idx').on(t.roleId),
    deletedIdx: index('users_deleted_idx').on(t.deletedAt)
  })
)

export type RoleRow = typeof roles.$inferSelect
export type PermissionRow = typeof permissions.$inferSelect
export type UserRow = typeof users.$inferSelect
