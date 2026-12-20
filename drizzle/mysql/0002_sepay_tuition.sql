CREATE TABLE `sepay_tuition_events` (
	`id` varchar(32) NOT NULL,
	`reference` varchar(18),
	`transaction_reference` varchar(128),
	`transaction_date` varchar(19) NOT NULL,
	`amount` bigint NOT NULL,
	`content` varchar(512),
	`outcome` varchar(32) NOT NULL,
	`payment_id` bigint unsigned,
	`received_at` bigint NOT NULL,
	CONSTRAINT `sepay_tuition_events_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `tuition_payment_requests` (
	`reference` varchar(18) NOT NULL,
	`student_id` bigint unsigned NOT NULL,
	`enrollment_id` bigint unsigned NOT NULL,
	`amount` bigint NOT NULL,
	`gateway` varchar(64) NOT NULL,
	`account_number` varchar(34) NOT NULL,
	`payment_id` bigint unsigned,
	`created_at` bigint NOT NULL,
	CONSTRAINT `tuition_payment_requests_reference` PRIMARY KEY(`reference`),
	CONSTRAINT `tuition_request_payment_unique` UNIQUE(`payment_id`)
);
--> statement-breakpoint
ALTER TABLE `sepay_tuition_events` ADD CONSTRAINT `sepay_tuition_events_payment_id_payments_id_fk` FOREIGN KEY (`payment_id`) REFERENCES `payments`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `tuition_payment_requests` ADD CONSTRAINT `tuition_payment_requests_student_id_students_id_fk` FOREIGN KEY (`student_id`) REFERENCES `students`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `tuition_payment_requests` ADD CONSTRAINT `tuition_payment_requests_enrollment_id_enrollments_id_fk` FOREIGN KEY (`enrollment_id`) REFERENCES `enrollments`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `tuition_payment_requests` ADD CONSTRAINT `tuition_payment_requests_payment_id_payments_id_fk` FOREIGN KEY (`payment_id`) REFERENCES `payments`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `sepay_tuition_outcome_idx` ON `sepay_tuition_events` (`outcome`,`received_at`);--> statement-breakpoint
CREATE INDEX `sepay_tuition_received_idx` ON `sepay_tuition_events` (`received_at`);--> statement-breakpoint
CREATE INDEX `tuition_request_enrollment_idx` ON `tuition_payment_requests` (`enrollment_id`,`payment_id`);