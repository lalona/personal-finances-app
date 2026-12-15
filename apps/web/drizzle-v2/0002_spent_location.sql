PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_location` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`owner` text NOT NULL,
	`currency` text NOT NULL,
	`system_role` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "location_kind" CHECK("__new_location"."kind" IN ('checking', 'savings', 'cash', 'credit_card', 'someone_else', 'other', 'outside')),
	CONSTRAINT "location_system_role" CHECK("__new_location"."system_role" IS NULL OR ("__new_location"."system_role" = 'spent' AND "__new_location"."owner" = 'outside')),
	CONSTRAINT "location_owner" CHECK("__new_location"."owner" IN ('mine', 'outside')),
	CONSTRAINT "location_outside_kind" CHECK(("__new_location"."owner" = 'outside') = ("__new_location"."kind" = 'outside')),
	CONSTRAINT "location_currency" CHECK(length("__new_location"."currency") = 3)
);
--> statement-breakpoint
INSERT INTO `__new_location`("id", "household_id", "name", "kind", "owner", "currency", "system_role", "sort_order", "created_at", "updated_at", "archived_at") SELECT "id", "household_id", "name", "kind", "owner", "currency", NULL, "sort_order", "created_at", "updated_at", "archived_at" FROM `location`;--> statement-breakpoint
DROP TABLE `location`;--> statement-breakpoint
ALTER TABLE `__new_location` RENAME TO `location`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `location_one_spent` ON `location` (`household_id`,`system_role`,`currency`) WHERE "location"."system_role" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `location_household` ON `location` (`household_id`);