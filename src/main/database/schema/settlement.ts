import { bigint, int, mysqlTable, mysqlView, varchar, uniqueIndex } from 'drizzle-orm/mysql-core'
import { sql } from 'drizzle-orm'
import { classes } from './academic'
import { users } from './auth'
import { enrollments } from './enrollment'
import { payments } from './finance'

const foreign = (name: string) => bigint(name, { mode: 'number', unsigned: true })
const amount = (name: string) => bigint(name, { mode: 'number' }).notNull()

export const classCancellations = mysqlTable('class_cancellations', {
  classId: foreign('class_id')
    .primaryKey()
    .references(() => classes.id),
  reason: varchar('reason', { length: 500 }).notNull(),
  cancelledBy: foreign('cancelled_by')
    .notNull()
    .references(() => users.id),
  cancelledAt: amount('cancelled_at')
})

export const tuitionSettlements = mysqlTable(
  'tuition_settlements',
  {
    enrollmentId: foreign('enrollment_id')
      .primaryKey()
      .references(() => enrollments.id),
    classId: foreign('class_id')
      .notNull()
      .references(() => classCancellations.classId),
    done: int('done').notNull(),
    calculated: amount('calculated'),
    payable: amount('payable'),
    paid: amount('paid'),
    credit: amount('credit'),
    action: varchar('action', { length: 16 }).notNull(),
    refundId: foreign('refund_id').references(() => payments.id),
    targetId: foreign('target_id').references(() => enrollments.id),
    appliedAt: bigint('applied_at', { mode: 'number' }),
    appliedBy: foreign('applied_by').references(() => users.id)
  },
  (t) => ({ refund: uniqueIndex('tuition_refund_unique').on(t.refundId) })
)

// Hoàn, bảo lưu và chuyển lớp đều rút phần dư khỏi ghi danh nguồn.
// Chỉ hoàn tiền làm giảm doanh thu. Không ghi thêm doanh thu khi sử dụng số dư.
export const tuitionPostings = mysqlView('tuition_postings', {
  id: foreign('id'),
  enrollmentId: foreign('enrollment_id'),
  amount: amount('amount')
}).sqlSecurity('invoker').as(sql`
  SELECT id, enrollment_id, amount FROM payments WHERE deleted_at IS NULL AND status NOT IN ('refunded','cancelled')
  UNION ALL SELECT 0, enrollment_id, -credit FROM tuition_settlements WHERE credit > 0
  UNION ALL SELECT 0, target_id, credit FROM tuition_settlements WHERE target_id IS NOT NULL
`)

export const cashReceipts = mysqlView('cash_receipts', {
  id: foreign('id'),
  studentId: foreign('student_id'),
  amount: amount('amount'),
  method: varchar('method', { length: 32 }),
  paidDate: varchar('paid_date', { length: 255 })
}).sqlSecurity('invoker').as(sql`
  SELECT p.id,p.student_id,IF(t.refund_id IS NULL,p.amount,-p.amount) AS amount, p.method,p.paid_date
  FROM payments p LEFT JOIN tuition_settlements t ON t.refund_id=p.id
  WHERE p.deleted_at IS NULL AND p.status <> 'cancelled' AND (p.status <> 'refunded' OR t.refund_id IS NOT NULL)
`)
