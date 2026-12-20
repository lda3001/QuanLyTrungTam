import { bigint, index, int, mysqlTable, text, uniqueIndex, varchar } from 'drizzle-orm/mysql-core'
import { timestamps } from './base'
import { students } from './people'
import { enrollments } from './enrollment'
import { users } from './auth'

/**
 * Phiếu thu học phí.
 *
 * Một phiếu gắn với một lần ghi danh (enrollment) để biết học viên đóng tiền
 * cho lớp nào. Công nợ KHÔNG lưu thành cột riêng mà luôn tính bằng
 * `enrollment_tuition.payable - SUM(payments.amount)` — tránh dữ liệu lệch nhau khi
 * sửa hoặc hủy phiếu.
 */
export const payments = mysqlTable(
  'payments',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    code: varchar('code', { length: 255 }).notNull(),
    studentId: bigint('student_id', { mode: 'number', unsigned: true })
      .notNull()
      .references(() => students.id),
    enrollmentId: bigint('enrollment_id', { mode: 'number', unsigned: true }).references(
      () => enrollments.id
    ),
    /** VND, số nguyên. Phiếu hoàn tiền lưu số dương + status = 'refunded' */
    amount: bigint('amount', { mode: 'number' }).notNull().default(0),
    method: varchar('method', { length: 32 }).notNull().default('cash'),
    status: varchar('status', { length: 255 }).notNull().default('paid'),
    paidDate: varchar('paid_date', { length: 255 }).notNull(),
    note: text('note'),
    createdBy: bigint('created_by', { mode: 'number', unsigned: true }).references(() => users.id),
    cancelledBy: bigint('cancelled_by', { mode: 'number', unsigned: true }).references(() => users.id),
    cancelledAt: bigint('cancelled_at', { mode: 'number' }),
    cancelReason: varchar('cancel_reason', { length: 500 }),
    statusBeforeCancel: varchar('status_before_cancel', { length: 255 }),
    ...timestamps
  },
  (t) => ({
    codeIdx: uniqueIndex('payments_code_unique').on(t.code),
    studentIdx: index('payments_student_idx').on(t.studentId),
    enrollmentIdx: index('payments_enrollment_idx').on(t.enrollmentId),
    dateIdx: index('payments_date_idx').on(t.paidDate),
    statusIdx: index('payments_status_idx').on(t.status),
    deletedIdx: index('payments_deleted_idx').on(t.deletedAt)
  })
)

export type PaymentRow = typeof payments.$inferSelect
