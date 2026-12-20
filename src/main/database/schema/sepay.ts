import { bigint, index, mysqlTable, uniqueIndex, varchar } from 'drizzle-orm/mysql-core'
import { enrollments } from './enrollment'
import { payments } from './finance'
import { students } from './people'
import { users } from './auth'

export const tuitionPaymentRequests = mysqlTable(
  'tuition_payment_requests',
  {
    reference: varchar('reference', { length: 18 }).primaryKey(),
    studentId: bigint('student_id', { mode: 'number', unsigned: true })
      .notNull()
      .references(() => students.id),
    enrollmentId: bigint('enrollment_id', { mode: 'number', unsigned: true })
      .notNull()
      .references(() => enrollments.id),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    gateway: varchar('gateway', { length: 64 }).notNull(),
    accountNumber: varchar('account_number', { length: 34 }).notNull(),
    paymentId: bigint('payment_id', { mode: 'number', unsigned: true }).references(
      () => payments.id
    ),
    createdAt: bigint('created_at', { mode: 'number' }).notNull()
  },
  (t) => ({
    enrollment: index('tuition_request_enrollment_idx').on(t.enrollmentId, t.paymentId),
    payment: uniqueIndex('tuition_request_payment_unique').on(t.paymentId)
  })
)

export const sepayTuitionEvents = mysqlTable(
  'sepay_tuition_events',
  {
    id: varchar('id', { length: 32 }).primaryKey(),
    reference: varchar('reference', { length: 18 }),
    transactionReference: varchar('transaction_reference', { length: 128 }),
    transactionDate: varchar('transaction_date', { length: 19 }).notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    content: varchar('content', { length: 512 }),
    outcome: varchar('outcome', { length: 32 }).notNull(),
    resolution: varchar('resolution', { length: 16 }),
    resolutionNote: varchar('resolution_note', { length: 500 }),
    resolvedAt: bigint('resolved_at', { mode: 'number' }),
    resolvedBy: bigint('resolved_by', { mode: 'number', unsigned: true }).references(() => users.id),
    paymentId: bigint('payment_id', { mode: 'number', unsigned: true }).references(
      () => payments.id
    ),
    receivedAt: bigint('received_at', { mode: 'number' }).notNull()
  },
  (t) => ({
    outcome: index('sepay_tuition_outcome_idx').on(t.outcome, t.receivedAt),
    payment: uniqueIndex('sepay_event_payment_unique').on(t.paymentId),
    received: index('sepay_tuition_received_idx').on(t.receivedAt)
  })
)
