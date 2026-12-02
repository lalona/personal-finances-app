CREATE TABLE `entry` (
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
	CONSTRAINT "entry_kind" CHECK("entry"."kind" IN ('income', 'allocation', 'expense', 'transfer', 'conversion', 'loan_draw', 'loan_repayment', 'adjustment', 'opening_balance', 'reversal')),
	CONSTRAINT "entry_reversal" CHECK(("entry"."kind" = 'reversal') = ("entry"."reverses_entry_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `entry_reverses` ON `entry` (`reverses_entry_id`);--> statement-breakpoint
CREATE INDEX `entry_household_occurred` ON `entry` (`household_id`,`occurred_on`);--> statement-breakpoint
CREATE INDEX `entry_parent` ON `entry` (`parent_entry_id`);--> statement-breakpoint
CREATE INDEX `entry_income_source` ON `entry` (`income_source_id`,`planning_date`);--> statement-breakpoint
CREATE INDEX `entry_loan` ON `entry` (`loan_id`);--> statement-breakpoint
CREATE TABLE `entry_line` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`entry_id` text NOT NULL,
	`subsection_id` text,
	`location_id` text,
	`currency` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`orig_amount_cents` integer,
	`orig_currency` text,
	`rate_e8` integer,
	`created_at` text NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`entry_id`) REFERENCES `entry`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`subsection_id`) REFERENCES `subsection`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "entry_line_target" CHECK(("entry_line"."subsection_id" IS NULL) <> ("entry_line"."location_id" IS NULL)),
	CONSTRAINT "entry_line_amount" CHECK("entry_line"."amount_cents" <> 0),
	CONSTRAINT "entry_line_orig" CHECK(("entry_line"."orig_amount_cents" IS NULL) = ("entry_line"."orig_currency" IS NULL) AND ("entry_line"."orig_currency" IS NULL) = ("entry_line"."rate_e8" IS NULL))
);
--> statement-breakpoint
CREATE INDEX `entry_line_entry` ON `entry_line` (`entry_id`);--> statement-breakpoint
CREATE INDEX `entry_line_subsection` ON `entry_line` (`subsection_id`);--> statement-breakpoint
CREATE INDEX `entry_line_location` ON `entry_line` (`location_id`);--> statement-breakpoint
CREATE TABLE `exchange_rate` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	`from_currency` text NOT NULL,
	`to_currency` text NOT NULL,
	`rate_e8` integer NOT NULL,
	`kind` text NOT NULL,
	`effective_date` text NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "exchange_rate_kind" CHECK("exchange_rate"."kind" IN ('planning', 'observed')),
	CONSTRAINT "exchange_rate_positive" CHECK("exchange_rate"."rate_e8" > 0),
	CONSTRAINT "exchange_rate_pair" CHECK("exchange_rate"."from_currency" <> "exchange_rate"."to_currency")
);
--> statement-breakpoint
CREATE INDEX `exchange_rate_pair_date` ON `exchange_rate` (`household_id`,`from_currency`,`to_currency`,`effective_date`);--> statement-breakpoint
CREATE TABLE `household` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`home_currency` text NOT NULL,
	`weeks_per_month` text DEFAULT '4' NOT NULL,
	`week_starts_on` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "household_weeks_per_month" CHECK("household"."weeks_per_month" IN ('4', '4.3')),
	CONSTRAINT "household_week_starts_on" CHECK("household"."week_starts_on" BETWEEN 1 AND 7)
);
--> statement-breakpoint
CREATE TABLE `income_source` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	`name` text NOT NULL,
	`currency` text NOT NULL,
	`is_spending_period_source` integer DEFAULT false NOT NULL,
	`default_location_id` text,
	`cadence` text NOT NULL,
	`anchor_date` text NOT NULL,
	`arrival` text DEFAULT 'fixed' NOT NULL,
	`min_expected_cents` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`default_location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "income_source_cadence" CHECK("income_source"."cadence" IN ('weekly', 'biweekly', 'monthly', 'yearly')),
	CONSTRAINT "income_source_arrival" CHECK("income_source"."arrival" IN ('fixed', 'irregular')),
	CONSTRAINT "income_source_min_expected" CHECK("income_source"."min_expected_cents" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `income_source_spending_period` ON `income_source` (`household_id`,`currency`) WHERE "income_source"."is_spending_period_source" = 1 AND "income_source"."archived_at" IS NULL;--> statement-breakpoint
CREATE TABLE `line_item` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	`subsection_id` text NOT NULL,
	`name` text NOT NULL,
	`estimate_cents` integer NOT NULL,
	`payment_currency` text NOT NULL,
	`cadence` text NOT NULL,
	`next_due_date` text,
	`share_bp` integer DEFAULT 10000 NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`subsection_id`) REFERENCES `subsection`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "line_item_cadence" CHECK("line_item"."cadence" IN ('weekly', 'biweekly', 'monthly', 'yearly')),
	CONSTRAINT "line_item_share_bp" CHECK("line_item"."share_bp" BETWEEN 1 AND 10000)
);
--> statement-breakpoint
CREATE INDEX `line_item_subsection` ON `line_item` (`subsection_id`);--> statement-breakpoint
CREATE TABLE `loan` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	`name` text NOT NULL,
	`borrower_subsection_id` text NOT NULL,
	`lender_currency` text NOT NULL,
	`repay_amount_cents` integer,
	`repay_cadence` text,
	`repay_start_date` text,
	`closed_at` text,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`borrower_subsection_id`) REFERENCES `subsection`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `loan_lender` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	`loan_id` text NOT NULL,
	`subsection_id` text NOT NULL,
	`principal_cents` integer NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`loan_id`) REFERENCES `loan`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`subsection_id`) REFERENCES `subsection`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "loan_lender_principal" CHECK("loan_lender"."principal_cents" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `loan_lender_unique` ON `loan_lender` (`loan_id`,`subsection_id`);--> statement-breakpoint
CREATE TABLE `location` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	`name` text NOT NULL,
	`currency` text NOT NULL,
	`kind` text NOT NULL,
	`self_cap_cents` integer,
	`payoff_weeks` integer,
	`prepay_cents` integer,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "location_kind" CHECK("location"."kind" IN ('bank', 'cash', 'credit_card', 'other')),
	CONSTRAINT "location_payoff_weeks" CHECK("location"."payoff_weeks" IS NULL OR "location"."payoff_weeks" BETWEEN 1 AND 4),
	CONSTRAINT "location_card_fields" CHECK("location"."kind" = 'credit_card' OR ("location"."self_cap_cents" IS NULL AND "location"."payoff_weeks" IS NULL AND "location"."prepay_cents" IS NULL))
);
--> statement-breakpoint
CREATE INDEX `location_household` ON `location` (`household_id`);--> statement-breakpoint
CREATE TABLE `member` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	`display_name` text NOT NULL,
	`role` text NOT NULL,
	`microsoft_account_id` text,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "member_role" CHECK("member"."role" IN ('owner', 'viewer'))
);
--> statement-breakpoint
CREATE INDEX `member_household` ON `member` (`household_id`);--> statement-breakpoint
CREATE TABLE `reconciliation` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	`as_of` text NOT NULL,
	`status` text NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "reconciliation_status" CHECK("reconciliation"."status" IN ('matched', 'gap_open', 'gap_adjusted'))
);
--> statement-breakpoint
CREATE TABLE `reconciliation_balance` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	`reconciliation_id` text NOT NULL,
	`location_id` text NOT NULL,
	`actual_cents` integer NOT NULL,
	`expected_cents` integer NOT NULL,
	`difference_cents` integer NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reconciliation_id`) REFERENCES `reconciliation`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `reconciliation_balance_unique` ON `reconciliation_balance` (`reconciliation_id`,`location_id`);--> statement-breakpoint
CREATE TABLE `spending_category` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	`name` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `subsection` (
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
	`target_cents` integer,
	`target_date` text,
	`start_date` text,
	`payment_currency` text NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`funded_by_income_source_id`) REFERENCES `income_source`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "subsection_role" CHECK("subsection"."role" IN ('obligatory', 'goal', 'remainder', 'unassigned')),
	CONSTRAINT "subsection_behavior" CHECK("subsection"."behavior" IN ('accumulating', 'pass_through')),
	CONSTRAINT "subsection_plan_kind" CHECK("subsection"."plan_kind" IN ('recurring', 'dated', 'line_items', 'none')),
	CONSTRAINT "subsection_cadence" CHECK("subsection"."cadence" IS NULL OR "subsection"."cadence" IN ('weekly', 'biweekly', 'monthly', 'yearly'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subsection_system_pool` ON `subsection` (`household_id`,`currency`,`role`) WHERE "subsection"."role" IN ('remainder', 'unassigned');--> statement-breakpoint
CREATE INDEX `subsection_funded_by` ON `subsection` (`funded_by_income_source_id`);--> statement-breakpoint
CREATE VIEW `v_currency_total` AS 
  SELECT l.household_id, l.currency, SUM(l.amount_cents) AS total_cents
  FROM entry_line l
  WHERE l.location_id IS NOT NULL
  GROUP BY l.household_id, l.currency
;--> statement-breakpoint
CREATE VIEW `v_loan_balance` AS 
  SELECT ln.id AS loan_id, ln.household_id, ln.lender_currency,
    COALESCE(SUM(b.principal_cents), 0) AS principal_cents,
    COALESCE(SUM(b.balance_cents), 0) AS balance_cents
  FROM loan ln
  LEFT JOIN v_loan_lender_balance b ON b.loan_id = ln.id
  GROUP BY ln.id
;--> statement-breakpoint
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
CREATE VIEW `v_location_balance` AS 
  SELECT loc.id AS location_id, loc.household_id, loc.currency, COALESCE(SUM(l.amount_cents), 0) AS balance_cents
  FROM location loc
  LEFT JOIN entry_line l ON l.location_id = loc.id
  GROUP BY loc.id
;--> statement-breakpoint
CREATE VIEW `v_subsection_balance` AS 
  SELECT s.id AS subsection_id, s.household_id, s.currency, COALESCE(SUM(l.amount_cents), 0) AS balance_cents
  FROM subsection s
  LEFT JOIN entry_line l ON l.subsection_id = s.id
  GROUP BY s.id
;--> statement-breakpoint
-- Hand-written: the ledger is append-only. Corrections are reversal entries.
CREATE TRIGGER `entry_no_update` BEFORE UPDATE ON `entry` BEGIN SELECT RAISE(ABORT, 'The ledger is append-only: entries cannot be changed'); END;--> statement-breakpoint
CREATE TRIGGER `entry_no_delete` BEFORE DELETE ON `entry` BEGIN SELECT RAISE(ABORT, 'The ledger is append-only: entries cannot be deleted'); END;--> statement-breakpoint
CREATE TRIGGER `entry_line_no_update` BEFORE UPDATE ON `entry_line` BEGIN SELECT RAISE(ABORT, 'The ledger is append-only: entry lines cannot be changed'); END;--> statement-breakpoint
CREATE TRIGGER `entry_line_no_delete` BEFORE DELETE ON `entry_line` BEGIN SELECT RAISE(ABORT, 'The ledger is append-only: entry lines cannot be deleted'); END;
