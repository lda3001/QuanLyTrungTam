CREATE TABLE `zalo_direct_contacts` (
	`user_id` bigint unsigned NOT NULL,
	`account_uid` varchar(40) NOT NULL,
	`phone` varchar(20) NOT NULL,
	`contact_uid` varchar(40) NOT NULL,
	`contact_name` varchar(255) NOT NULL,
	CONSTRAINT `zalo_direct_contacts_user_id_account_uid_phone_pk` PRIMARY KEY(`user_id`,`account_uid`,`phone`)
);
--> statement-breakpoint
CREATE TABLE `zalo_direct_messages` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`user_id` bigint unsigned NOT NULL,
	`account_uid` varchar(40) NOT NULL,
	`contact_uid` varchar(40) NOT NULL,
	`message_id` varchar(128) NOT NULL,
	`sender_name` varchar(255),
	`outgoing` int NOT NULL,
	`content` longtext,
	`content_type` varchar(32) NOT NULL,
	`deleted` int NOT NULL DEFAULT 0,
	`sent_at` bigint NOT NULL,
	CONSTRAINT `zalo_direct_messages_id` PRIMARY KEY(`id`),
	CONSTRAINT `zalo_direct_messages_provider_unique` UNIQUE(`user_id`,`account_uid`,`contact_uid`,`message_id`)
);
--> statement-breakpoint
CREATE TABLE `zalo_direct_sessions` (
	`user_id` bigint unsigned NOT NULL,
	`account_uid` varchar(40) NOT NULL,
	`account_name` varchar(255) NOT NULL,
	`credentials` longtext,
	`updated_at` bigint NOT NULL,
	CONSTRAINT `zalo_direct_sessions_user_id` PRIMARY KEY(`user_id`),
	CONSTRAINT `zalo_direct_sessions_account_unique` UNIQUE(`account_uid`)
);
--> statement-breakpoint
ALTER TABLE `zalo_direct_contacts` ADD CONSTRAINT `zalo_direct_contacts_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `zalo_direct_messages` ADD CONSTRAINT `zalo_direct_messages_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `zalo_direct_sessions` ADD CONSTRAINT `zalo_direct_sessions_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `zalo_direct_contacts_thread_idx` ON `zalo_direct_contacts` (`user_id`,`account_uid`,`contact_uid`);--> statement-breakpoint
CREATE INDEX `zalo_direct_messages_history_idx` ON `zalo_direct_messages` (`user_id`,`account_uid`,`contact_uid`,`sent_at`,`id`);