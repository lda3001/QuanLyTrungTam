ALTER TABLE `payments` ADD `cancelled_by` bigint unsigned;--> statement-breakpoint
ALTER TABLE `payments` ADD `cancelled_at` bigint;--> statement-breakpoint
ALTER TABLE `payments` ADD `cancel_reason` varchar(500);--> statement-breakpoint
ALTER TABLE `payments` ADD `status_before_cancel` varchar(255);--> statement-breakpoint
ALTER TABLE `payments` ADD CONSTRAINT `payments_cancelled_by_users_id_fk` FOREIGN KEY (`cancelled_by`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE OR REPLACE ALGORITHM = undefined
SQL SECURITY invoker
VIEW `cash_receipts` AS (
  SELECT p.id,p.student_id,IF(t.refund_id IS NULL,p.amount,-p.amount) AS amount, p.method,p.paid_date
  FROM payments p LEFT JOIN tuition_settlements t ON t.refund_id=p.id
  WHERE p.deleted_at IS NULL AND p.status <> 'cancelled' AND (p.status <> 'refunded' OR t.refund_id IS NOT NULL)
);--> statement-breakpoint
CREATE OR REPLACE ALGORITHM = undefined
SQL SECURITY invoker
VIEW `tuition_postings` AS (
  SELECT id, enrollment_id, amount FROM payments WHERE deleted_at IS NULL AND status NOT IN ('refunded','cancelled')
  UNION ALL SELECT 0, enrollment_id, -credit FROM tuition_settlements WHERE credit > 0
  UNION ALL SELECT 0, target_id, credit FROM tuition_settlements WHERE target_id IS NOT NULL
);--> statement-breakpoint
UPDATE permissions SET code='payment:cancel', name='Hủy phiếu thu' WHERE code='payment:delete';--> statement-breakpoint
UPDATE role_permissions SET permission_code='payment:cancel' WHERE permission_code='payment:delete';
