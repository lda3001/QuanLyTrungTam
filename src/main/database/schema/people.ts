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

/** Học viên */
export const students = mysqlTable(
  'students',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    code: varchar('code', { length: 255 }).notNull(),
    fullName: varchar('full_name', { length: 255 }).notNull(),
    gender: varchar('gender', { length: 32 }).notNull().default('male'),
    birthDate: varchar('birth_date', { length: 32 }),
    email: text('email'),
    phone: varchar('phone', { length: 255 }),
    address: text('address'),
    /**
     * Lớp của học sinh Ở TRƯỜNG PHỔ THÔNG (ví dụ "10A1", "6A3").
     * KHÔNG liên quan tới lớp học tại trung tâm — lớp trung tâm nằm ở bảng
     * `classes` và liên kết qua `enrollments`.
     */
    schoolClass: varchar('school_class', { length: 255 }),
    guardianName: text('guardian_name'),
    guardianPhone: text('guardian_phone'),
    note: text('note'),
    status: varchar('status', { length: 255 }).notNull().default('active'),
    avatar: longtext('avatar'),
    ...timestamps
  },
  (t) => ({
    // Mã học viên là duy nhất trong toàn hệ thống (kể cả bản ghi đã xoá mềm)
    codeIdx: uniqueIndex('students_code_unique').on(t.code),
    nameIdx: index('students_name_idx').on(t.fullName),
    phoneIdx: index('students_phone_idx').on(t.phone),
    schoolClassIdx: index('students_school_class_idx').on(t.schoolClass),
    statusIdx: index('students_status_idx').on(t.status),
    deletedIdx: index('students_deleted_idx').on(t.deletedAt)
  })
)

/** Giáo viên */
export const teachers = mysqlTable(
  'teachers',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    code: varchar('code', { length: 255 }).notNull(),
    fullName: varchar('full_name', { length: 255 }).notNull(),
    gender: varchar('gender', { length: 32 }).notNull().default('male'),
    birthDate: varchar('birth_date', { length: 32 }),
    email: text('email'),
    phone: varchar('phone', { length: 255 }),
    address: text('address'),
    specialization: text('specialization'),
    degree: text('degree'),
    salary: bigint('salary', { mode: 'number' }).notNull().default(0),
    hireDate: varchar('hire_date', { length: 32 }),
    status: varchar('status', { length: 255 }).notNull().default('active'),
    note: text('note'),
    ...timestamps
  },
  (t) => ({
    codeIdx: uniqueIndex('teachers_code_unique').on(t.code),
    nameIdx: index('teachers_name_idx').on(t.fullName),
    statusIdx: index('teachers_status_idx').on(t.status),
    deletedIdx: index('teachers_deleted_idx').on(t.deletedAt)
  })
)

export type StudentRow = typeof students.$inferSelect
export type StudentInsert = typeof students.$inferInsert
export type TeacherRow = typeof teachers.$inferSelect
export type TeacherInsert = typeof teachers.$inferInsert
