import { bigint, index, int, mysqlTable, text, uniqueIndex, varchar } from 'drizzle-orm/mysql-core'
import { timestamps } from './base'
import { students } from './people'
import { classes, classSessions } from './academic'
import { users } from './auth'

/** Ghi danh: học viên ↔ lớp học (bảng nối, kèm dữ liệu học phí đã chốt) */
export const enrollments = mysqlTable(
  'enrollments',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    studentId: bigint('student_id', { mode: 'number', unsigned: true })
      .notNull()
      .references(() => students.id),
    classId: bigint('class_id', { mode: 'number', unsigned: true })
      .notNull()
      .references(() => classes.id),
    enrollDate: varchar('enroll_date', { length: 32 }).notNull(),
    status: varchar('status', { length: 255 }).notNull().default('studying'),
    /**
     * Học phí chốt riêng cho học viên này. Sao chép từ course.tuitionFee lúc
     * ghi danh — nếu sau này trung tâm tăng giá khoá học, công nợ cũ không đổi.
     */
    agreedFee: bigint('agreed_fee', { mode: 'number' }).notNull().default(0),
    feeType: varchar('fee_type', { length: 32 }).notNull().default('default'),
    customFee: bigint('custom_fee', { mode: 'number' }),
    /** Số tiền giảm (VND), không phải phần trăm */
    discount: bigint('discount', { mode: 'number' }).notNull().default(0),
    surcharge: bigint('surcharge', { mode: 'number' }).notNull().default(0),
    payableOverride: bigint('payable_override', { mode: 'number' }),
    note: text('note'),
    ...timestamps
  },
  (t) => ({
    studentIdx: index('enrollments_student_idx').on(t.studentId),
    classIdx: index('enrollments_class_idx').on(t.classId),
    // Một học viên chỉ ghi danh một lần vào cùng một lớp
    uniqIdx: uniqueIndex('enrollments_student_class_unique').on(t.studentId, t.classId),
    deletedIdx: index('enrollments_deleted_idx').on(t.deletedAt)
  })
)

/** Điểm danh: một dòng = một học viên trong một buổi học */
export const attendance = mysqlTable(
  'attendance',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    sessionId: bigint('session_id', { mode: 'number', unsigned: true })
      .notNull()
      .references(() => classSessions.id, { onDelete: 'cascade' }),
    studentId: bigint('student_id', { mode: 'number', unsigned: true })
      .notNull()
      .references(() => students.id),
    /** present | excused | absent | late */
    status: varchar('status', { length: 255 }).notNull().default('present'),
    note: text('note'),
    markedBy: bigint('marked_by', { mode: 'number', unsigned: true }).references(() => users.id),
    markedAt: bigint('marked_at', { mode: 'number' })
      .notNull()
      .$defaultFn(() => Date.now()),
    ...timestamps
  },
  (t) => ({
    sessionIdx: index('attendance_session_idx').on(t.sessionId),
    studentIdx: index('attendance_student_idx').on(t.studentId),
    // Chống ghi trùng khi điểm danh lại: upsert theo cặp (buổi, học viên)
    uniqIdx: uniqueIndex('attendance_session_student_unique').on(t.sessionId, t.studentId),
    deletedIdx: index('attendance_deleted_idx').on(t.deletedAt)
  })
)

/** Lich su moi lan quan tri vien dieu chinh hoc phi cua mot luot ghi danh. */
export const tuitionAdjustments = mysqlTable(
  'tuition_adjustments',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    enrollmentId: bigint('enrollment_id', { mode: 'number', unsigned: true })
      .notNull()
      .references(() => enrollments.id),
    originalPayable: bigint('original_payable', { mode: 'number' }).notNull(),
    adjustedPayable: bigint('adjusted_payable', { mode: 'number' }).notNull(),
    beforeSnapshot: text('before_snapshot').notNull(),
    afterSnapshot: text('after_snapshot').notNull(),
    reason: text('reason'),
    adjustedBy: bigint('adjusted_by', { mode: 'number', unsigned: true }).references(
      () => users.id
    ),
    ...timestamps
  },
  (t) => ({
    enrollmentIdx: index('tuition_adjustments_enrollment_idx').on(t.enrollmentId),
    userIdx: index('tuition_adjustments_user_idx').on(t.adjustedBy),
    createdIdx: index('tuition_adjustments_created_idx').on(t.createdAt)
  })
)

export type EnrollmentRow = typeof enrollments.$inferSelect
export type AttendanceRow = typeof attendance.$inferSelect
export type TuitionAdjustmentRow = typeof tuitionAdjustments.$inferSelect
