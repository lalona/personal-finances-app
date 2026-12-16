CREATE TABLE `location_bucket` (
	`household_id` text NOT NULL,
	`location_id` text NOT NULL,
	`bucket_id` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`archived_at` text,
	PRIMARY KEY(`location_id`, `bucket_id`),
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`bucket_id`) REFERENCES `bucket`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `location_bucket_bucket` ON `location_bucket` (`bucket_id`);--> statement-breakpoint
-- Every bucket is kept in each of your locations where a movement has used it, so nothing goes missing.
INSERT OR IGNORE INTO `location_bucket` (`household_id`, `location_id`, `bucket_id`, `created_at`)
SELECT DISTINCT m.`household_id`, p.`location_id`, p.`bucket_id`, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM `movement` m
JOIN (
  SELECT `id`, `from_location_id` AS `location_id`, `from_bucket_id` AS `bucket_id` FROM `movement`
  UNION ALL SELECT `id`, `to_location_id`, `to_bucket_id` FROM `movement`
) p ON p.`id` = m.`id`
JOIN `location` l ON l.`id` = p.`location_id` AND l.`owner` = 'mine';
--> statement-breakpoint
-- From now on, a movement on one of your locations keeps its bucket there (again, if it had stopped).
CREATE TRIGGER `movement_keeps_buckets` AFTER INSERT ON `movement`
BEGIN
  INSERT INTO `location_bucket` (`household_id`, `location_id`, `bucket_id`, `created_at`)
  SELECT NEW.`household_id`, NEW.`from_location_id`, NEW.`from_bucket_id`, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE (SELECT `owner` FROM `location` WHERE `id` = NEW.`from_location_id`) = 'mine'
  ON CONFLICT (`location_id`, `bucket_id`) DO UPDATE SET `archived_at` = NULL;
  INSERT INTO `location_bucket` (`household_id`, `location_id`, `bucket_id`, `created_at`)
  SELECT NEW.`household_id`, NEW.`to_location_id`, NEW.`to_bucket_id`, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE (SELECT `owner` FROM `location` WHERE `id` = NEW.`to_location_id`) = 'mine'
  ON CONFLICT (`location_id`, `bucket_id`) DO UPDATE SET `archived_at` = NULL;
END;
