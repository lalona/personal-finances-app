ALTER TABLE `household` ADD `home_currency` text DEFAULT 'USD' NOT NULL;--> statement-breakpoint
ALTER TABLE `household` ADD `spending_bucket_id` text REFERENCES bucket(id);