CREATE TABLE `income_skip` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`income_source_id` text NOT NULL,
	`period_start` text NOT NULL,
	`created_at` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`income_source_id`) REFERENCES `income_source`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `income_skip_period` ON `income_skip` (`income_source_id`,`period_start`) WHERE "income_skip"."archived_at" IS NULL;--> statement-breakpoint
ALTER TABLE `entry` ADD `previous_due_date` text;--> statement-breakpoint
ALTER TABLE `entry` ADD `previous_estimate_cents` integer;--> statement-breakpoint
ALTER TABLE `entry` ADD `raised_estimate_cents` integer;