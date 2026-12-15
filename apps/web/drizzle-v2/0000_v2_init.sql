CREATE TABLE `app_meta` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `bucket` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`name` text NOT NULL,
	`kind` text DEFAULT 'none' NOT NULL,
	`system_role` text,
	`target_type` text DEFAULT 'none' NOT NULL,
	`target_currency` text,
	`target_amount` integer,
	`target_date` text,
	`repeat_every` text,
	`repeat_interval` integer,
	`next_due` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "bucket_kind" CHECK("bucket"."kind" IN ('bill', 'goal', 'none')),
	CONSTRAINT "bucket_system_role" CHECK("bucket"."system_role" IS NULL OR "bucket"."system_role" IN ('unassigned', 'correction')),
	CONSTRAINT "bucket_target_type" CHECK("bucket"."target_type" IN ('none', 'by_date', 'repeats', 'items')),
	CONSTRAINT "bucket_repeat_every" CHECK("bucket"."repeat_every" IS NULL OR "bucket"."repeat_every" IN ('week', 'month', 'year')),
	CONSTRAINT "bucket_system_no_plan" CHECK("bucket"."system_role" IS NULL OR "bucket"."target_type" = 'none'),
	CONSTRAINT "bucket_target_fields" CHECK(CASE "bucket"."target_type"
        WHEN 'none' THEN 1
        WHEN 'by_date' THEN "bucket"."target_amount" > 0 AND "bucket"."target_date" IS NOT NULL AND "bucket"."target_currency" IS NOT NULL
        WHEN 'repeats' THEN "bucket"."target_amount" > 0 AND "bucket"."repeat_every" IS NOT NULL AND "bucket"."repeat_interval" > 0
          AND "bucket"."next_due" IS NOT NULL AND "bucket"."target_currency" IS NOT NULL
        WHEN 'items' THEN "bucket"."target_currency" IS NOT NULL
      END)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `bucket_one_system_role` ON `bucket` (`household_id`,`system_role`) WHERE "bucket"."system_role" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `bucket_household` ON `bucket` (`household_id`);--> statement-breakpoint
CREATE TABLE `bucket_group` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`location_id` text NOT NULL,
	`name` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `bucket_group_location` ON `bucket_group` (`location_id`);--> statement-breakpoint
CREATE TABLE `bucket_group_member` (
	`household_id` text NOT NULL,
	`group_id` text NOT NULL,
	`location_id` text NOT NULL,
	`bucket_id` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`location_id`, `bucket_id`),
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`group_id`) REFERENCES `bucket_group`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`bucket_id`) REFERENCES `bucket`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `bucket_group_member_group` ON `bucket_group_member` (`group_id`);--> statement-breakpoint
CREATE TABLE `bucket_plan_item` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`bucket_id` text NOT NULL,
	`name` text NOT NULL,
	`amount` integer NOT NULL,
	`every` text NOT NULL,
	`interval` integer DEFAULT 1 NOT NULL,
	`next_due` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`bucket_id`) REFERENCES `bucket`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "bucket_plan_item_amount" CHECK("bucket_plan_item"."amount" > 0),
	CONSTRAINT "bucket_plan_item_every" CHECK("bucket_plan_item"."every" IN ('week', 'month', 'year')),
	CONSTRAINT "bucket_plan_item_interval" CHECK("bucket_plan_item"."interval" > 0)
);
--> statement-breakpoint
CREATE INDEX `bucket_plan_item_bucket` ON `bucket_plan_item` (`bucket_id`);--> statement-breakpoint
CREATE TABLE `household` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`weeks_per_month_tenths` integer DEFAULT 43 NOT NULL,
	`week_starts_on` integer DEFAULT 5 NOT NULL,
	`theme` text DEFAULT 'dark' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "household_weeks_per_month" CHECK("household"."weeks_per_month_tenths" IN (40, 43)),
	CONSTRAINT "household_week_start" CHECK("household"."week_starts_on" BETWEEN 0 AND 6),
	CONSTRAINT "household_theme" CHECK("household"."theme" IN ('dark', 'light', 'system'))
);
--> statement-breakpoint
CREATE TABLE `loan` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`name` text NOT NULL,
	`note` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `location` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`owner` text NOT NULL,
	`currency` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "location_kind" CHECK("location"."kind" IN ('checking', 'savings', 'cash', 'credit_card', 'someone_else', 'other', 'outside')),
	CONSTRAINT "location_owner" CHECK("location"."owner" IN ('mine', 'outside')),
	CONSTRAINT "location_outside_kind" CHECK(("location"."owner" = 'outside') = ("location"."kind" = 'outside')),
	CONSTRAINT "location_currency" CHECK(length("location"."currency") = 3)
);
--> statement-breakpoint
CREATE INDEX `location_household` ON `location` (`household_id`);--> statement-breakpoint
CREATE TABLE `location_count` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`location_id` text NOT NULL,
	`counted_on` text NOT NULL,
	`expected_amount` integer NOT NULL,
	`actual_amount` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `location_count_location` ON `location_count` (`location_id`);--> statement-breakpoint
CREATE TABLE `movement` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`occurred_on` text NOT NULL,
	`from_location_id` text NOT NULL,
	`from_bucket_id` text NOT NULL,
	`to_location_id` text NOT NULL,
	`to_bucket_id` text NOT NULL,
	`amount_out` integer NOT NULL,
	`amount_in` integer NOT NULL,
	`note` text,
	`reverses_id` text,
	`planned_id` text,
	`planned_on` text,
	`loan_id` text,
	`loan_role` text,
	`count_id` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`from_location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`from_bucket_id`) REFERENCES `bucket`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`to_location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`to_bucket_id`) REFERENCES `bucket`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reverses_id`) REFERENCES `movement`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`planned_id`) REFERENCES `planned_movement`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`loan_id`) REFERENCES `loan`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`count_id`) REFERENCES `location_count`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "movement_amounts" CHECK("movement"."amount_out" > 0 AND "movement"."amount_in" > 0),
	CONSTRAINT "movement_not_same_pair" CHECK(NOT ("movement"."from_location_id" = "movement"."to_location_id" AND "movement"."from_bucket_id" = "movement"."to_bucket_id")),
	CONSTRAINT "movement_planned" CHECK(("movement"."planned_id" IS NULL) = ("movement"."planned_on" IS NULL)),
	CONSTRAINT "movement_loan" CHECK(("movement"."loan_id" IS NULL) = ("movement"."loan_role" IS NULL)),
	CONSTRAINT "movement_loan_role" CHECK("movement"."loan_role" IS NULL OR "movement"."loan_role" IN ('taken', 'repayment'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `movement_reverses` ON `movement` (`reverses_id`);--> statement-breakpoint
CREATE INDEX `movement_from` ON `movement` (`from_location_id`,`from_bucket_id`);--> statement-breakpoint
CREATE INDEX `movement_to` ON `movement` (`to_location_id`,`to_bucket_id`);--> statement-breakpoint
CREATE INDEX `movement_planned` ON `movement` (`planned_id`,`planned_on`);--> statement-breakpoint
CREATE INDEX `movement_loan` ON `movement` (`loan_id`);--> statement-breakpoint
CREATE INDEX `movement_occurred` ON `movement` (`household_id`,`occurred_on`);--> statement-breakpoint
CREATE TABLE `planned_exception` (
	`household_id` text NOT NULL,
	`planned_id` text NOT NULL,
	`due_on` text NOT NULL,
	`action` text NOT NULL,
	`new_on` text,
	`new_amount` integer,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`planned_id`, `due_on`),
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`planned_id`) REFERENCES `planned_movement`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "planned_exception_action" CHECK("planned_exception"."action" IN ('skip', 'change')),
	CONSTRAINT "planned_exception_amount" CHECK("planned_exception"."new_amount" IS NULL OR "planned_exception"."new_amount" > 0)
);
--> statement-breakpoint
CREATE TABLE `planned_movement` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`from_location_id` text NOT NULL,
	`from_bucket_id` text NOT NULL,
	`to_location_id` text NOT NULL,
	`to_bucket_id` text NOT NULL,
	`expected_amount` integer NOT NULL,
	`first_on` text NOT NULL,
	`repeat` text NOT NULL,
	`interval` integer DEFAULT 1 NOT NULL,
	`count_limit` integer,
	`loan_id` text,
	`note` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`from_location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`from_bucket_id`) REFERENCES `bucket`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`to_location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`to_bucket_id`) REFERENCES `bucket`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`loan_id`) REFERENCES `loan`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "planned_amount" CHECK("planned_movement"."expected_amount" > 0),
	CONSTRAINT "planned_repeat" CHECK("planned_movement"."repeat" IN ('once', 'week', 'month', 'year')),
	CONSTRAINT "planned_interval" CHECK("planned_movement"."interval" > 0),
	CONSTRAINT "planned_count_limit" CHECK("planned_movement"."count_limit" IS NULL OR "planned_movement"."count_limit" > 0),
	CONSTRAINT "planned_not_same_pair" CHECK(NOT ("planned_movement"."from_location_id" = "planned_movement"."to_location_id" AND "planned_movement"."from_bucket_id" = "planned_movement"."to_bucket_id"))
);
--> statement-breakpoint
CREATE INDEX `planned_movement_household` ON `planned_movement` (`household_id`);--> statement-breakpoint
CREATE TRIGGER `movement_no_update` BEFORE UPDATE ON `movement` BEGIN SELECT RAISE(ABORT, 'The ledger is append-only: movements cannot be changed'); END;--> statement-breakpoint
CREATE TRIGGER `movement_no_delete` BEFORE DELETE ON `movement` BEGIN SELECT RAISE(ABORT, 'The ledger is append-only: movements cannot be deleted'); END;
