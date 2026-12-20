import { sql } from 'drizzle-orm'
import { bigint, mysqlView, varchar } from 'drizzle-orm/mysql-core'

export const enrollmentTuition = mysqlView('enrollment_tuition', {
  enrollmentId: bigint('enrollment_id', { mode: 'number' }),
  defaultFee: bigint('default_fee', { mode: 'number' }),
  feeType: varchar('fee_type', { length: 32 }),
  customFee: bigint('custom_fee', { mode: 'number' }),
  discount: bigint('discount', { mode: 'number' }),
  surcharge: bigint('surcharge', { mode: 'number' }),
  payableOverride: bigint('payable_override', { mode: 'number' }),
  totalSessionCount: bigint('total_session_count', { mode: 'number' }),
  eligibleSessionCount: bigint('eligible_session_count', { mode: 'number' }),
  billableMonthCount: bigint('billable_month_count', { mode: 'number' }),
  calculatedFee: bigint('calculated_fee', { mode: 'number' }),
  payable: bigint('payable', { mode: 'number' })
}).sqlSecurity('invoker').as(sql`
  SELECT x.*, GREATEST(0,COALESCE(IF(t.action='waive',t.paid,t.payable),x.payable_override,x.calculated_fee + x.surcharge - x.discount)) AS payable
  FROM (
    SELECT b.*, CASE b.fee_type
      WHEN 'monthly' THEN COALESCE(b.custom_fee,0) * b.billable_month_count
      WHEN 'per_session' THEN COALESCE(b.custom_fee,0) * b.eligible_session_count
      WHEN 'fixed' THEN COALESCE(b.custom_fee,0)
      ELSE CASE WHEN b.scheduled_count = 0 THEN b.default_fee
        ELSE ROUND(CAST(b.default_fee AS DECIMAL(40,16)) *
          LEAST(b.eligible_session_count,b.total_session_count) / NULLIF(b.total_session_count,0))
        END
      END AS calculated_fee
    FROM (
      SELECT e.id AS enrollment_id, e.agreed_fee AS default_fee, e.fee_type, e.custom_fee,
        e.discount, e.surcharge, e.payable_override,
        COALESCE(NULLIF(cl.planned_sessions,0),COUNT(cs.id)) AS total_session_count,
        COUNT(cs.id) AS scheduled_count,
        COUNT(CASE WHEN cs.status <> 'cancelled' AND cs.session_date >= e.enroll_date THEN 1 END) AS eligible_session_count,
        COUNT(DISTINCT CASE WHEN cs.status <> 'cancelled' AND cs.session_date >= e.enroll_date THEN LEFT(cs.session_date,7) END) AS billable_month_count
      FROM enrollments e JOIN classes cl ON cl.id=e.class_id
      LEFT JOIN class_sessions cs ON cs.class_id=e.class_id AND cs.deleted_at IS NULL
      GROUP BY e.id, cl.planned_sessions
    ) b
  ) x LEFT JOIN tuition_settlements t ON t.enrollment_id=x.enrollment_id
`)
