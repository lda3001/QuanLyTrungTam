CREATE TABLE IF NOT EXISTS `roles` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`code` varchar(255) NOT NULL,
	`name` varchar(255) NOT NULL,
	`description` text,
	`is_system` int NOT NULL DEFAULT 0,
	`created_at` bigint NOT NULL,
	`updated_at` bigint NOT NULL,
	`deleted_at` bigint,
	CONSTRAINT `roles_id` PRIMARY KEY(`id`),
	CONSTRAINT `roles_code_unique` UNIQUE(`code`),
	INDEX `roles_deleted_idx` (`deleted_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `permissions` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`code` varchar(255) NOT NULL,
	`name` varchar(255) NOT NULL,
	`group_key` varchar(255) NOT NULL DEFAULT 'other',
	`created_at` bigint NOT NULL,
	`updated_at` bigint NOT NULL,
	`deleted_at` bigint,
	CONSTRAINT `permissions_id` PRIMARY KEY(`id`),
	CONSTRAINT `permissions_code_unique` UNIQUE(`code`),
	INDEX `permissions_group_idx` (`group_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `role_permissions` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`role_id` bigint unsigned NOT NULL,
	`permission_code` varchar(255) NOT NULL,
	`created_at` bigint NOT NULL,
	`updated_at` bigint NOT NULL,
	`deleted_at` bigint,
	CONSTRAINT `role_permissions_id` PRIMARY KEY(`id`),
	CONSTRAINT `role_permissions_unique` UNIQUE(`role_id`,`permission_code`),
	CONSTRAINT `role_permissions_role_id_roles_id_fk` FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON DELETE cascade ON UPDATE no action,
	INDEX `role_permissions_role_idx` (`role_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `teachers` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`code` varchar(255) NOT NULL,
	`full_name` varchar(255) NOT NULL,
	`gender` varchar(32) NOT NULL DEFAULT 'male',
	`birth_date` varchar(32),
	`email` text,
	`phone` varchar(255),
	`address` text,
	`specialization` text,
	`degree` text,
	`salary` bigint NOT NULL DEFAULT 0,
	`hire_date` varchar(32),
	`status` varchar(255) NOT NULL DEFAULT 'active',
	`note` text,
	`created_at` bigint NOT NULL,
	`updated_at` bigint NOT NULL,
	`deleted_at` bigint,
	CONSTRAINT `teachers_id` PRIMARY KEY(`id`),
	CONSTRAINT `teachers_code_unique` UNIQUE(`code`),
	INDEX `teachers_name_idx` (`full_name`),
	INDEX `teachers_status_idx` (`status`),
	INDEX `teachers_deleted_idx` (`deleted_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `users` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`username` varchar(255) NOT NULL,
	`password_hash` text NOT NULL,
	`full_name` varchar(255) NOT NULL,
	`email` text,
	`phone` varchar(255),
	`role_id` bigint unsigned NOT NULL,
	`teacher_id` bigint unsigned,
	`avatar` longtext,
	`is_active` int NOT NULL DEFAULT 1,
	`last_login_at` bigint,
	`security_question` text,
	`security_answer_hash` text,
	`created_at` bigint NOT NULL,
	`updated_at` bigint NOT NULL,
	`deleted_at` bigint,
	CONSTRAINT `users_id` PRIMARY KEY(`id`),
	CONSTRAINT `users_username_unique` UNIQUE(`username`),
	CONSTRAINT `users_role_id_roles_id_fk` FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON DELETE no action ON UPDATE no action,
	CONSTRAINT `users_teacher_id_teachers_id_fk` FOREIGN KEY (`teacher_id`) REFERENCES `teachers`(`id`) ON DELETE no action ON UPDATE no action,
	INDEX `users_role_idx` (`role_id`),
	INDEX `users_deleted_idx` (`deleted_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `students` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`code` varchar(255) NOT NULL,
	`full_name` varchar(255) NOT NULL,
	`gender` varchar(32) NOT NULL DEFAULT 'male',
	`birth_date` varchar(32),
	`email` text,
	`phone` varchar(255),
	`address` text,
	`school_class` varchar(255),
	`guardian_name` text,
	`guardian_phone` text,
	`note` text,
	`status` varchar(255) NOT NULL DEFAULT 'active',
	`avatar` longtext,
	`created_at` bigint NOT NULL,
	`updated_at` bigint NOT NULL,
	`deleted_at` bigint,
	CONSTRAINT `students_id` PRIMARY KEY(`id`),
	CONSTRAINT `students_code_unique` UNIQUE(`code`),
	INDEX `students_name_idx` (`full_name`),
	INDEX `students_phone_idx` (`phone`),
	INDEX `students_school_class_idx` (`school_class`),
	INDEX `students_status_idx` (`status`),
	INDEX `students_deleted_idx` (`deleted_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `courses` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`code` varchar(255) NOT NULL,
	`name` varchar(255) NOT NULL,
	`description` text,
	`tuition_fee` bigint NOT NULL DEFAULT 0,
	`duration_hours` int NOT NULL DEFAULT 0,
	`total_sessions` int NOT NULL DEFAULT 0,
	`status` varchar(255) NOT NULL DEFAULT 'active',
	`created_at` bigint NOT NULL,
	`updated_at` bigint NOT NULL,
	`deleted_at` bigint,
	CONSTRAINT `courses_id` PRIMARY KEY(`id`),
	CONSTRAINT `courses_code_unique` UNIQUE(`code`),
	INDEX `courses_name_idx` (`name`),
	INDEX `courses_deleted_idx` (`deleted_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `classes` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`code` varchar(255) NOT NULL,
	`name` varchar(255) NOT NULL,
	`course_id` bigint unsigned NOT NULL,
	`teacher_id` bigint unsigned,
	`room` text,
	`start_date` varchar(32),
	`end_date` varchar(32),
	`max_students` int NOT NULL DEFAULT 30,
	`tuition_fee` bigint,
	`academic_year` varchar(255),
	`previous_class_id` bigint unsigned,
	`status` varchar(255) NOT NULL DEFAULT 'planned',
	`note` text,
	`created_at` bigint NOT NULL,
	`updated_at` bigint NOT NULL,
	`deleted_at` bigint,
	CONSTRAINT `classes_id` PRIMARY KEY(`id`),
	CONSTRAINT `classes_code_unique` UNIQUE(`code`),
	CONSTRAINT `classes_course_id_courses_id_fk` FOREIGN KEY (`course_id`) REFERENCES `courses`(`id`) ON DELETE no action ON UPDATE no action,
	CONSTRAINT `classes_teacher_id_teachers_id_fk` FOREIGN KEY (`teacher_id`) REFERENCES `teachers`(`id`) ON DELETE no action ON UPDATE no action,
	CONSTRAINT `classes_previous_class_id_classes_id_fk` FOREIGN KEY (`previous_class_id`) REFERENCES `classes`(`id`) ON DELETE no action ON UPDATE no action,
	INDEX `classes_course_idx` (`course_id`),
	INDEX `classes_teacher_idx` (`teacher_id`),
	INDEX `classes_status_idx` (`status`),
	INDEX `classes_academic_year_idx` (`academic_year`),
	INDEX `classes_previous_class_idx` (`previous_class_id`),
	INDEX `classes_deleted_idx` (`deleted_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `class_schedules` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`class_id` bigint unsigned NOT NULL,
	`weekday` int NOT NULL,
	`start_time` varchar(32) NOT NULL,
	`end_time` varchar(32) NOT NULL,
	`room` text,
	`created_at` bigint NOT NULL,
	`updated_at` bigint NOT NULL,
	`deleted_at` bigint,
	CONSTRAINT `class_schedules_id` PRIMARY KEY(`id`),
	CONSTRAINT `class_schedules_class_id_classes_id_fk` FOREIGN KEY (`class_id`) REFERENCES `classes`(`id`) ON DELETE cascade ON UPDATE no action,
	INDEX `class_schedules_class_idx` (`class_id`),
	INDEX `class_schedules_deleted_idx` (`deleted_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `class_sessions` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`class_id` bigint unsigned NOT NULL,
	`session_date` varchar(255) NOT NULL,
	`start_time` varchar(32) NOT NULL,
	`end_time` varchar(32) NOT NULL,
	`room` text,
	`teacher_id` bigint unsigned,
	`topic` text,
	`status` varchar(255) NOT NULL DEFAULT 'scheduled',
	`note` text,
	`created_at` bigint NOT NULL,
	`updated_at` bigint NOT NULL,
	`deleted_at` bigint,
	CONSTRAINT `class_sessions_id` PRIMARY KEY(`id`),
	CONSTRAINT `class_sessions_class_id_classes_id_fk` FOREIGN KEY (`class_id`) REFERENCES `classes`(`id`) ON DELETE cascade ON UPDATE no action,
	CONSTRAINT `class_sessions_teacher_id_teachers_id_fk` FOREIGN KEY (`teacher_id`) REFERENCES `teachers`(`id`) ON DELETE no action ON UPDATE no action,
	INDEX `class_sessions_class_idx` (`class_id`),
	INDEX `class_sessions_date_idx` (`session_date`),
	INDEX `class_sessions_teacher_idx` (`teacher_id`),
	INDEX `class_sessions_deleted_idx` (`deleted_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `enrollments` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`student_id` bigint unsigned NOT NULL,
	`class_id` bigint unsigned NOT NULL,
	`enroll_date` varchar(32) NOT NULL,
	`status` varchar(255) NOT NULL DEFAULT 'studying',
	`agreed_fee` bigint NOT NULL DEFAULT 0,
	`fee_type` varchar(32) NOT NULL DEFAULT 'default',
	`custom_fee` bigint,
	`discount` bigint NOT NULL DEFAULT 0,
	`surcharge` bigint NOT NULL DEFAULT 0,
	`payable_override` bigint,
	`note` text,
	`created_at` bigint NOT NULL,
	`updated_at` bigint NOT NULL,
	`deleted_at` bigint,
	CONSTRAINT `enrollments_id` PRIMARY KEY(`id`),
	CONSTRAINT `enrollments_student_class_unique` UNIQUE(`student_id`,`class_id`),
	CONSTRAINT `enrollments_student_id_students_id_fk` FOREIGN KEY (`student_id`) REFERENCES `students`(`id`) ON DELETE no action ON UPDATE no action,
	CONSTRAINT `enrollments_class_id_classes_id_fk` FOREIGN KEY (`class_id`) REFERENCES `classes`(`id`) ON DELETE no action ON UPDATE no action,
	INDEX `enrollments_student_idx` (`student_id`),
	INDEX `enrollments_class_idx` (`class_id`),
	INDEX `enrollments_deleted_idx` (`deleted_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `attendance` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`session_id` bigint unsigned NOT NULL,
	`student_id` bigint unsigned NOT NULL,
	`status` varchar(255) NOT NULL DEFAULT 'present',
	`note` text,
	`marked_by` bigint unsigned,
	`marked_at` bigint NOT NULL,
	`created_at` bigint NOT NULL,
	`updated_at` bigint NOT NULL,
	`deleted_at` bigint,
	CONSTRAINT `attendance_id` PRIMARY KEY(`id`),
	CONSTRAINT `attendance_session_student_unique` UNIQUE(`session_id`,`student_id`),
	CONSTRAINT `attendance_session_id_class_sessions_id_fk` FOREIGN KEY (`session_id`) REFERENCES `class_sessions`(`id`) ON DELETE cascade ON UPDATE no action,
	CONSTRAINT `attendance_student_id_students_id_fk` FOREIGN KEY (`student_id`) REFERENCES `students`(`id`) ON DELETE no action ON UPDATE no action,
	CONSTRAINT `attendance_marked_by_users_id_fk` FOREIGN KEY (`marked_by`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action,
	INDEX `attendance_session_idx` (`session_id`),
	INDEX `attendance_student_idx` (`student_id`),
	INDEX `attendance_deleted_idx` (`deleted_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `payments` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`code` varchar(255) NOT NULL,
	`student_id` bigint unsigned NOT NULL,
	`enrollment_id` bigint unsigned,
	`amount` bigint NOT NULL DEFAULT 0,
	`method` varchar(32) NOT NULL DEFAULT 'cash',
	`status` varchar(255) NOT NULL DEFAULT 'paid',
	`paid_date` varchar(255) NOT NULL,
	`note` text,
	`created_by` bigint unsigned,
	`created_at` bigint NOT NULL,
	`updated_at` bigint NOT NULL,
	`deleted_at` bigint,
	CONSTRAINT `payments_id` PRIMARY KEY(`id`),
	CONSTRAINT `payments_code_unique` UNIQUE(`code`),
	CONSTRAINT `payments_student_id_students_id_fk` FOREIGN KEY (`student_id`) REFERENCES `students`(`id`) ON DELETE no action ON UPDATE no action,
	CONSTRAINT `payments_enrollment_id_enrollments_id_fk` FOREIGN KEY (`enrollment_id`) REFERENCES `enrollments`(`id`) ON DELETE no action ON UPDATE no action,
	CONSTRAINT `payments_created_by_users_id_fk` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action,
	INDEX `payments_student_idx` (`student_id`),
	INDEX `payments_enrollment_idx` (`enrollment_id`),
	INDEX `payments_date_idx` (`paid_date`),
	INDEX `payments_status_idx` (`status`),
	INDEX `payments_deleted_idx` (`deleted_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `tuition_adjustments` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`enrollment_id` bigint unsigned NOT NULL,
	`original_payable` bigint NOT NULL,
	`adjusted_payable` bigint NOT NULL,
	`before_snapshot` text NOT NULL,
	`after_snapshot` text NOT NULL,
	`reason` text,
	`adjusted_by` bigint unsigned,
	`created_at` bigint NOT NULL,
	`updated_at` bigint NOT NULL,
	`deleted_at` bigint,
	CONSTRAINT `tuition_adjustments_id` PRIMARY KEY(`id`),
	CONSTRAINT `tuition_adjustments_enrollment_id_enrollments_id_fk` FOREIGN KEY (`enrollment_id`) REFERENCES `enrollments`(`id`) ON DELETE no action ON UPDATE no action,
	CONSTRAINT `tuition_adjustments_adjusted_by_users_id_fk` FOREIGN KEY (`adjusted_by`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action,
	INDEX `tuition_adjustments_enrollment_idx` (`enrollment_id`),
	INDEX `tuition_adjustments_user_idx` (`adjusted_by`),
	INDEX `tuition_adjustments_created_idx` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `settings` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`key` varchar(255) NOT NULL,
	`value` longtext NOT NULL DEFAULT (''),
	`group_key` varchar(255) NOT NULL DEFAULT 'general',
	`description` text,
	`created_at` bigint NOT NULL,
	`updated_at` bigint NOT NULL,
	`deleted_at` bigint,
	CONSTRAINT `settings_id` PRIMARY KEY(`id`),
	CONSTRAINT `settings_key_unique` UNIQUE(`key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `logs` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`user_id` bigint unsigned,
	`username` varchar(255),
	`action` varchar(32) NOT NULL,
	`entity` varchar(255) NOT NULL,
	`entity_id` bigint unsigned,
	`description` text,
	`ip_address` text,
	`metadata` longtext,
	`created_at` bigint NOT NULL,
	`updated_at` bigint NOT NULL,
	`deleted_at` bigint,
	CONSTRAINT `logs_id` PRIMARY KEY(`id`),
	CONSTRAINT `logs_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action,
	INDEX `logs_user_idx` (`user_id`),
	INDEX `logs_entity_idx` (`entity`),
	INDEX `logs_created_idx` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `code_sequences` (
	`scope` varchar(32) NOT NULL,
	`prefix` varchar(255) NOT NULL,
	`current_value` bigint unsigned NOT NULL,
	CONSTRAINT `code_sequences_scope_prefix_unique` UNIQUE(`scope`,`prefix`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
--> statement-breakpoint
CREATE OR REPLACE ALGORITHM = undefined
SQL SECURITY invoker
VIEW `enrollment_tuition` AS (
  SELECT x.*,
    GREATEST(0, COALESCE(x.payable_override, x.calculated_fee + x.surcharge - x.discount)) AS payable
  FROM (
    SELECT e.id AS enrollment_id,
      e.agreed_fee AS default_fee, e.fee_type, e.custom_fee, e.discount,
      e.surcharge, e.payable_override,
      (SELECT COUNT(*) FROM class_sessions cs
        WHERE cs.class_id = e.class_id AND cs.deleted_at IS NULL
          AND cs.status <> 'cancelled') AS total_session_count,
      (SELECT COUNT(*) FROM class_sessions cs
        WHERE cs.class_id = e.class_id AND cs.deleted_at IS NULL
          AND cs.status <> 'cancelled' AND cs.session_date >= e.enroll_date) AS eligible_session_count,
      (SELECT COUNT(DISTINCT substr(cs.session_date, 1, 7)) FROM class_sessions cs
        WHERE cs.class_id = e.class_id AND cs.deleted_at IS NULL
          AND cs.status <> 'cancelled' AND cs.session_date >= e.enroll_date) AS billable_month_count,
      CASE e.fee_type
        WHEN 'monthly' THEN COALESCE(e.custom_fee, 0) *
          (SELECT COUNT(DISTINCT substr(cs.session_date, 1, 7)) FROM class_sessions cs
            WHERE cs.class_id = e.class_id AND cs.deleted_at IS NULL
              AND cs.status <> 'cancelled' AND cs.session_date >= e.enroll_date)
        WHEN 'per_session' THEN COALESCE(e.custom_fee, 0) *
          (SELECT COUNT(*) FROM class_sessions cs
            WHERE cs.class_id = e.class_id AND cs.deleted_at IS NULL
              AND cs.status <> 'cancelled' AND cs.session_date >= e.enroll_date)
        WHEN 'fixed' THEN COALESCE(e.custom_fee, 0)
        ELSE CASE
          WHEN (SELECT COUNT(*) FROM class_sessions cs
            WHERE cs.class_id = e.class_id AND cs.deleted_at IS NULL
              AND cs.status <> 'cancelled') > 0
          THEN ROUND(CAST(e.agreed_fee AS DECIMAL(40, 16)) *
            (SELECT COUNT(*) FROM class_sessions cs
              WHERE cs.class_id = e.class_id AND cs.deleted_at IS NULL
                AND cs.status <> 'cancelled' AND cs.session_date >= e.enroll_date) /
            (SELECT COUNT(*) FROM class_sessions cs
              WHERE cs.class_id = e.class_id AND cs.deleted_at IS NULL
                AND cs.status <> 'cancelled'))
          ELSE e.agreed_fee
        END
      END AS calculated_fee
    FROM enrollments e
  ) x
);
