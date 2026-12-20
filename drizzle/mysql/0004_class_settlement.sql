CREATE TABLE `class_cancellations` (
	`class_id` bigint unsigned NOT NULL,
	`reason` varchar(500) NOT NULL,
	`cancelled_by` bigint unsigned NOT NULL,
	`cancelled_at` bigint NOT NULL,
	CONSTRAINT `class_cancellations_class_id` PRIMARY KEY(`class_id`)
);
--> statement-breakpoint
CREATE TABLE `tuition_settlements` (
	`enrollment_id` bigint unsigned NOT NULL,
	`class_id` bigint unsigned NOT NULL,
	`done` int NOT NULL,
	`calculated` bigint NOT NULL,
	`payable` bigint NOT NULL,
	`paid` bigint NOT NULL,
	`credit` bigint NOT NULL,
	`action` varchar(16) NOT NULL,
	`refund_id` bigint unsigned,
	`target_id` bigint unsigned,
	`applied_at` bigint,
	`applied_by` bigint unsigned,
	CONSTRAINT `tuition_settlements_enrollment_id` PRIMARY KEY(`enrollment_id`),
	CONSTRAINT `tuition_refund_unique` UNIQUE(`refund_id`)
);
--> statement-breakpoint
ALTER TABLE `classes` ADD `planned_sessions` int;--> statement-breakpoint
ALTER TABLE `class_cancellations` ADD CONSTRAINT `class_cancellations_class_id_classes_id_fk` FOREIGN KEY (`class_id`) REFERENCES `classes`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `class_cancellations` ADD CONSTRAINT `class_cancellations_cancelled_by_users_id_fk` FOREIGN KEY (`cancelled_by`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `tuition_settlements` ADD CONSTRAINT `tuition_settlements_enrollment_id_enrollments_id_fk` FOREIGN KEY (`enrollment_id`) REFERENCES `enrollments`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `tuition_settlements` ADD CONSTRAINT `tuition_settlements_class_id_class_cancellations_class_id_fk` FOREIGN KEY (`class_id`) REFERENCES `class_cancellations`(`class_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `tuition_settlements` ADD CONSTRAINT `tuition_settlements_refund_id_payments_id_fk` FOREIGN KEY (`refund_id`) REFERENCES `payments`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `tuition_settlements` ADD CONSTRAINT `tuition_settlements_target_id_enrollments_id_fk` FOREIGN KEY (`target_id`) REFERENCES `enrollments`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `tuition_settlements` ADD CONSTRAINT `tuition_settlements_applied_by_users_id_fk` FOREIGN KEY (`applied_by`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE ALGORITHM = undefined
SQL SECURITY invoker
VIEW `cash_receipts` AS (
  SELECT p.id,p.student_id,IF(t.refund_id IS NULL,p.amount,-p.amount) AS amount, p.method,p.paid_date
  FROM payments p LEFT JOIN tuition_settlements t ON t.refund_id=p.id
  WHERE p.deleted_at IS NULL AND (p.status <> 'refunded' OR t.refund_id IS NOT NULL)
);--> statement-breakpoint
CREATE ALGORITHM = undefined
SQL SECURITY invoker
VIEW `tuition_postings` AS (
  SELECT id, enrollment_id, amount FROM payments WHERE deleted_at IS NULL AND status <> 'refunded'
  UNION ALL SELECT 0, enrollment_id, -credit FROM tuition_settlements WHERE credit > 0
  UNION ALL SELECT 0, target_id, credit FROM tuition_settlements WHERE target_id IS NOT NULL
);--> statement-breakpoint
UPDATE classes c JOIN courses co ON co.id=c.course_id SET c.planned_sessions = COALESCE(NULLIF(co.total_sessions,0),NULLIF((SELECT COUNT(*) FROM class_sessions cs WHERE cs.class_id=c.id AND cs.deleted_at IS NULL),0));--> statement-breakpoint
CREATE OR REPLACE ALGORITHM = undefined
SQL SECURITY invoker
VIEW `enrollment_tuition` AS (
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
);