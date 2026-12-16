CREATE TABLE `planned_cover` (
	`household_id` text NOT NULL,
	`planned_id` text NOT NULL,
	`movement_id` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`planned_id`, `movement_id`),
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`planned_id`) REFERENCES `planned_movement`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`movement_id`) REFERENCES `movement`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `planned_cover_movement` ON `planned_cover` (`movement_id`);--> statement-breakpoint
ALTER TABLE `planned_movement` ADD `expected_currency` text;--> statement-breakpoint
ALTER TABLE `planned_movement` ADD `kind` text DEFAULT 'plan' NOT NULL;--> statement-breakpoint
ALTER TABLE `planned_movement` ADD `cover_amount` integer;--> statement-breakpoint
-- Existing plans expect their amount in the from location's currency.
UPDATE `planned_movement` SET `expected_currency` = (SELECT `currency` FROM `location` WHERE `location`.`id` = `planned_movement`.`from_location_id`) WHERE `expected_currency` IS NULL;
