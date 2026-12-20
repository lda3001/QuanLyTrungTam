ALTER TABLE `sepay_tuition_events` ADD `resolution` varchar(16);--> statement-breakpoint
ALTER TABLE `sepay_tuition_events` ADD `resolution_note` varchar(500);--> statement-breakpoint
ALTER TABLE `sepay_tuition_events` ADD `resolved_at` bigint;--> statement-breakpoint
ALTER TABLE `sepay_tuition_events` ADD `resolved_by` bigint unsigned;--> statement-breakpoint
ALTER TABLE `sepay_tuition_events` ADD CONSTRAINT `sepay_event_payment_unique` UNIQUE(`payment_id`);--> statement-breakpoint
ALTER TABLE `sepay_tuition_events` ADD CONSTRAINT `sepay_tuition_events_resolved_by_users_id_fk` FOREIGN KEY (`resolved_by`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;