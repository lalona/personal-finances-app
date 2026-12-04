-- M14: rebuild `subsection` to allow the new `correction` role (the Corrections pool). The one
-- view that reads it, v_subsection_balance, is dropped first and recreated after. The migration runner turns foreign keys off around migrations and
-- runs foreign_key_check before committing (PRAGMA foreign_keys has no effect inside a transaction).
DROP VIEW `v_subsection_balance`;--> statement-breakpoint
CREATE TABLE `__new_subsection` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	`name` text NOT NULL,
	`currency` text NOT NULL,
	`role` text NOT NULL,
	`behavior` text DEFAULT 'accumulating' NOT NULL,
	`funded_by_income_source_id` text,
	`priority` integer,
	`plan_kind` text DEFAULT 'none' NOT NULL,
	`amount_cents` integer,
	`cadence` text,
	`next_due_date` text,
	`target_cents` integer,
	`target_date` text,
	`start_date` text,
	`payment_currency` text NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`funded_by_income_source_id`) REFERENCES `income_source`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "subsection_role" CHECK("__new_subsection"."role" IN ('obligatory', 'goal', 'remainder', 'unassigned', 'correction')),
	CONSTRAINT "subsection_behavior" CHECK("__new_subsection"."behavior" IN ('accumulating', 'pass_through')),
	CONSTRAINT "subsection_plan_kind" CHECK("__new_subsection"."plan_kind" IN ('recurring', 'dated', 'line_items', 'none')),
	CONSTRAINT "subsection_cadence" CHECK("__new_subsection"."cadence" IS NULL OR "__new_subsection"."cadence" IN ('weekly', 'biweekly', 'monthly', 'yearly'))
);
--> statement-breakpoint
INSERT INTO `__new_subsection`("id", "household_id", "created_at", "updated_at", "archived_at", "name", "currency", "role", "behavior", "funded_by_income_source_id", "priority", "plan_kind", "amount_cents", "cadence", "next_due_date", "target_cents", "target_date", "start_date", "payment_currency") SELECT "id", "household_id", "created_at", "updated_at", "archived_at", "name", "currency", "role", "behavior", "funded_by_income_source_id", "priority", "plan_kind", "amount_cents", "cadence", "next_due_date", "target_cents", "target_date", "start_date", "payment_currency" FROM `subsection`;--> statement-breakpoint
DROP TABLE `subsection`;--> statement-breakpoint
ALTER TABLE `__new_subsection` RENAME TO `subsection`;--> statement-breakpoint
CREATE VIEW `v_subsection_balance` AS 
  SELECT s.id AS subsection_id, s.household_id, s.currency, COALESCE(SUM(l.amount_cents), 0) AS balance_cents
  FROM subsection s
  LEFT JOIN entry_line l ON l.subsection_id = s.id
  GROUP BY s.id
;--> statement-breakpoint
CREATE UNIQUE INDEX `subsection_system_pool` ON `subsection` (`household_id`,`currency`,`role`) WHERE "subsection"."role" IN ('remainder', 'unassigned', 'correction');--> statement-breakpoint
CREATE INDEX `subsection_funded_by` ON `subsection` (`funded_by_income_source_id`);