CREATE TABLE `subsection_location` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	`subsection_id` text NOT NULL,
	`location_id` text NOT NULL,
	`is_main` integer DEFAULT false NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`subsection_id`) REFERENCES `subsection`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subsection_location_main` ON `subsection_location` (`subsection_id`) WHERE "subsection_location"."is_main" = 1 AND "subsection_location"."archived_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `subsection_location_unique` ON `subsection_location` (`subsection_id`,`location_id`) WHERE "subsection_location"."archived_at" IS NULL;--> statement-breakpoint
-- Rebuild `entry` to allow the new `placement` kind. The migration runner turns foreign keys
-- off around migrations (PRAGMA foreign_keys has no effect inside a transaction). The views
-- that read `entry` are dropped first and recreated after, and so are its triggers.
DROP VIEW `v_loan_balance`;--> statement-breakpoint
DROP VIEW `v_loan_lender_balance`;--> statement-breakpoint
CREATE TABLE `__new_entry` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`kind` text NOT NULL,
	`occurred_on` text NOT NULL,
	`planning_date` text,
	`income_source_id` text,
	`parent_entry_id` text,
	`line_item_id` text,
	`loan_id` text,
	`reconciliation_id` text,
	`reverses_entry_id` text,
	`spending_category_id` text,
	`replaces_entry_id` text,
	`estimate_cents` integer,
	`previous_due_date` text,
	`previous_estimate_cents` integer,
	`raised_estimate_cents` integer,
	`note` text,
	`created_by` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`income_source_id`) REFERENCES `income_source`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`parent_entry_id`) REFERENCES `entry`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`line_item_id`) REFERENCES `line_item`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`loan_id`) REFERENCES `loan`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reconciliation_id`) REFERENCES `reconciliation`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reverses_entry_id`) REFERENCES `entry`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`spending_category_id`) REFERENCES `spending_category`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `member`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "entry_kind" CHECK("__new_entry"."kind" IN ('income', 'allocation', 'expense', 'transfer', 'conversion', 'loan_draw', 'loan_repayment', 'adjustment', 'opening_balance', 'reversal', 'placement')),
	CONSTRAINT "entry_reversal" CHECK(("__new_entry"."kind" = 'reversal') = ("__new_entry"."reverses_entry_id" IS NOT NULL))
);
--> statement-breakpoint
INSERT INTO `__new_entry`("id", "household_id", "kind", "occurred_on", "planning_date", "income_source_id", "parent_entry_id", "line_item_id", "loan_id", "reconciliation_id", "reverses_entry_id", "spending_category_id", "replaces_entry_id", "estimate_cents", "previous_due_date", "previous_estimate_cents", "raised_estimate_cents", "note", "created_by", "created_at") SELECT "id", "household_id", "kind", "occurred_on", "planning_date", "income_source_id", "parent_entry_id", "line_item_id", "loan_id", "reconciliation_id", "reverses_entry_id", "spending_category_id", "replaces_entry_id", "estimate_cents", "previous_due_date", "previous_estimate_cents", "raised_estimate_cents", "note", "created_by", "created_at" FROM `entry`;--> statement-breakpoint
DROP TABLE `entry`;--> statement-breakpoint
ALTER TABLE `__new_entry` RENAME TO `entry`;--> statement-breakpoint
CREATE TRIGGER `entry_no_update` BEFORE UPDATE ON `entry` BEGIN SELECT RAISE(ABORT, 'The ledger is append-only: entries cannot be changed'); END;--> statement-breakpoint
CREATE TRIGGER `entry_no_delete` BEFORE DELETE ON `entry` BEGIN SELECT RAISE(ABORT, 'The ledger is append-only: entries cannot be deleted'); END;--> statement-breakpoint
CREATE VIEW `v_loan_lender_balance` AS 
  SELECT ll.id AS loan_lender_id, ll.loan_id, ll.household_id, ll.subsection_id, ll.principal_cents,
    COALESCE(r.repaid, 0) AS repaid_cents,
    ll.principal_cents - COALESCE(r.repaid, 0) AS balance_cents
  FROM loan_lender ll
  LEFT JOIN (
    SELECT COALESCE(o.loan_id, e.loan_id) AS loan_id, l.subsection_id, SUM(l.amount_cents) AS repaid
    FROM entry_line l
    JOIN entry e ON e.id = l.entry_id
    LEFT JOIN entry o ON o.id = e.reverses_entry_id
    WHERE l.subsection_id IS NOT NULL
      AND ((e.kind = 'loan_repayment' AND e.loan_id IS NOT NULL) OR (e.kind = 'reversal' AND o.loan_id IS NOT NULL))
    GROUP BY 1, 2
  ) r ON r.loan_id = ll.loan_id AND r.subsection_id = ll.subsection_id
;--> statement-breakpoint
CREATE VIEW `v_loan_balance` AS 
  SELECT ln.id AS loan_id, ln.household_id, ln.lender_currency,
    COALESCE(SUM(b.principal_cents), 0) AS principal_cents,
    COALESCE(SUM(b.balance_cents), 0) AS balance_cents
  FROM loan ln
  LEFT JOIN v_loan_lender_balance b ON b.loan_id = ln.id
  GROUP BY ln.id
;--> statement-breakpoint
CREATE UNIQUE INDEX `entry_reverses` ON `entry` (`reverses_entry_id`);--> statement-breakpoint
CREATE INDEX `entry_household_occurred` ON `entry` (`household_id`,`occurred_on`);--> statement-breakpoint
CREATE INDEX `entry_parent` ON `entry` (`parent_entry_id`);--> statement-breakpoint
CREATE INDEX `entry_income_source` ON `entry` (`income_source_id`,`planning_date`);--> statement-breakpoint
CREATE INDEX `entry_loan` ON `entry` (`loan_id`);--> statement-breakpoint
ALTER TABLE `entry_line` ADD `held_location_id` text REFERENCES location(id);--> statement-breakpoint
CREATE INDEX `entry_line_held` ON `entry_line` (`subsection_id`,`held_location_id`);--> statement-breakpoint
ALTER TABLE `household` ADD `placed_at` text;--> statement-breakpoint
CREATE VIEW `v_share_balance` AS 
  SELECT l.household_id, l.subsection_id, l.held_location_id AS location_id, l.currency,
    SUM(l.amount_cents) AS balance_cents
  FROM entry_line l
  WHERE l.subsection_id IS NOT NULL
  GROUP BY l.household_id, l.subsection_id, l.held_location_id
;--> statement-breakpoint
CREATE TABLE `pending_move` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`source_entry_id` text NOT NULL,
	`subsection_id` text NOT NULL,
	`from_location_id` text NOT NULL,
	`to_location_id` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`resolved_entry_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`source_entry_id`) REFERENCES `entry`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`subsection_id`) REFERENCES `subsection`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`from_location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`to_location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`resolved_entry_id`) REFERENCES `entry`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "pending_move_status" CHECK("pending_move"."status" IN ('pending', 'done', 'skipped')),
	CONSTRAINT "pending_move_amount" CHECK("pending_move"."amount_cents" > 0)
);
--> statement-breakpoint
CREATE INDEX `pending_move_status_idx` ON `pending_move` (`household_id`,`status`);--> statement-breakpoint
CREATE INDEX `pending_move_source` ON `pending_move` (`source_entry_id`);--> statement-breakpoint
