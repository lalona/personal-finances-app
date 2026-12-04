CREATE TABLE `location_group` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	`location_id` text NOT NULL,
	`name` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `location_group_name` ON `location_group` (`location_id`,`name`) WHERE "location_group"."archived_at" IS NULL;--> statement-breakpoint
CREATE INDEX `location_group_location` ON `location_group` (`location_id`);--> statement-breakpoint
CREATE TABLE `location_group_member` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	`group_id` text NOT NULL,
	`location_id` text NOT NULL,
	`subsection_id` text NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`group_id`) REFERENCES `location_group`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`subsection_id`) REFERENCES `subsection`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `location_group_member_unique` ON `location_group_member` (`location_id`,`subsection_id`) WHERE "location_group_member"."archived_at" IS NULL;--> statement-breakpoint
CREATE INDEX `location_group_member_group` ON `location_group_member` (`group_id`);