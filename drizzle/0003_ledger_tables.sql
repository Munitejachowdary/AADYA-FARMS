CREATE TABLE `agent_logs` (
	`farm_id` text NOT NULL,
	`id` text NOT NULL,
	`position` integer NOT NULL,
	`revision` integer NOT NULL,
	`deleted` integer DEFAULT 0 NOT NULL,
	`data` text NOT NULL,
	`phone` text GENERATED ALWAYS AS (json_extract("data", '$.phone')) VIRTUAL,
	`event_id` text GENERATED ALWAYS AS (json_extract("data", '$.eventId')) VIRTUAL,
	PRIMARY KEY(`farm_id`, `id`)
);
--> statement-breakpoint
CREATE INDEX `agent_logs_phone` ON `agent_logs` (`farm_id`,`phone`,`position`);--> statement-breakpoint
CREATE INDEX `agent_logs_position` ON `agent_logs` (`farm_id`,`position`);--> statement-breakpoint
CREATE TABLE `customers` (
	`farm_id` text NOT NULL,
	`id` text NOT NULL,
	`position` integer NOT NULL,
	`revision` integer NOT NULL,
	`deleted` integer DEFAULT 0 NOT NULL,
	`data` text NOT NULL,
	`name` text GENERATED ALWAYS AS (json_extract("data", '$.name')) VIRTUAL,
	`phone` text GENERATED ALWAYS AS (json_extract("data", '$.phone')) VIRTUAL,
	`route_id` text GENERATED ALWAYS AS (json_extract("data", '$.routeId')) VIRTUAL,
	PRIMARY KEY(`farm_id`, `id`)
);
--> statement-breakpoint
CREATE INDEX `customers_revision` ON `customers` (`farm_id`,`revision`);--> statement-breakpoint
CREATE TABLE `deliveries` (
	`farm_id` text NOT NULL,
	`id` text NOT NULL,
	`position` integer NOT NULL,
	`revision` integer NOT NULL,
	`deleted` integer DEFAULT 0 NOT NULL,
	`data` text NOT NULL,
	`customer_id` text GENERATED ALWAYS AS (json_extract("data", '$.customerId')) VIRTUAL,
	`date` text GENERATED ALWAYS AS (json_extract("data", '$.date')) VIRTUAL,
	`item` text GENERATED ALWAYS AS (json_extract("data", '$.item')) VIRTUAL,
	`amount` real GENERATED ALWAYS AS (json_extract("data", '$.amount')) VIRTUAL,
	`bottle_returned` integer GENERATED ALWAYS AS (json_extract("data", '$.bottleReturned')) VIRTUAL,
	PRIMARY KEY(`farm_id`, `id`)
);
--> statement-breakpoint
CREATE INDEX `deliveries_revision` ON `deliveries` (`farm_id`,`revision`);--> statement-breakpoint
CREATE INDEX `deliveries_date` ON `deliveries` (`farm_id`,`date`);--> statement-breakpoint
CREATE INDEX `deliveries_customer` ON `deliveries` (`farm_id`,`customer_id`,`date`);--> statement-breakpoint
CREATE INDEX `deliveries_bottles` ON `deliveries` (`farm_id`) WHERE "bottle_returned" = 0 AND "deleted" = 0;--> statement-breakpoint
CREATE TABLE `farmer_collections` (
	`farm_id` text NOT NULL,
	`id` text NOT NULL,
	`position` integer NOT NULL,
	`revision` integer NOT NULL,
	`deleted` integer DEFAULT 0 NOT NULL,
	`data` text NOT NULL,
	`farmer_id` text GENERATED ALWAYS AS (json_extract("data", '$.farmerId')) VIRTUAL,
	`date` text GENERATED ALWAYS AS (json_extract("data", '$.date')) VIRTUAL,
	`litres` real GENERATED ALWAYS AS (json_extract("data", '$.litres')) VIRTUAL,
	`amount` real GENERATED ALWAYS AS (json_extract("data", '$.amount')) VIRTUAL,
	PRIMARY KEY(`farm_id`, `id`)
);
--> statement-breakpoint
CREATE INDEX `farmer_collections_revision` ON `farmer_collections` (`farm_id`,`revision`);--> statement-breakpoint
CREATE INDEX `farmer_collections_farmer` ON `farmer_collections` (`farm_id`,`farmer_id`);--> statement-breakpoint
CREATE TABLE `farmer_payments` (
	`farm_id` text NOT NULL,
	`id` text NOT NULL,
	`position` integer NOT NULL,
	`revision` integer NOT NULL,
	`deleted` integer DEFAULT 0 NOT NULL,
	`data` text NOT NULL,
	`farmer_id` text GENERATED ALWAYS AS (json_extract("data", '$.farmerId')) VIRTUAL,
	`date` text GENERATED ALWAYS AS (json_extract("data", '$.date')) VIRTUAL,
	`amount` real GENERATED ALWAYS AS (json_extract("data", '$.amount')) VIRTUAL,
	PRIMARY KEY(`farm_id`, `id`)
);
--> statement-breakpoint
CREATE INDEX `farmer_payments_revision` ON `farmer_payments` (`farm_id`,`revision`);--> statement-breakpoint
CREATE INDEX `farmer_payments_farmer` ON `farmer_payments` (`farm_id`,`farmer_id`);--> statement-breakpoint
CREATE TABLE `farmers` (
	`farm_id` text NOT NULL,
	`id` text NOT NULL,
	`position` integer NOT NULL,
	`revision` integer NOT NULL,
	`deleted` integer DEFAULT 0 NOT NULL,
	`data` text NOT NULL,
	`name` text GENERATED ALWAYS AS (json_extract("data", '$.name')) VIRTUAL,
	`phone` text GENERATED ALWAYS AS (json_extract("data", '$.phone')) VIRTUAL,
	PRIMARY KEY(`farm_id`, `id`)
);
--> statement-breakpoint
CREATE INDEX `farmers_revision` ON `farmers` (`farm_id`,`revision`);--> statement-breakpoint
CREATE TABLE `farms` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`revision` integer NOT NULL,
	`full_sync_from` integer NOT NULL,
	`last_write` text NOT NULL,
	`updated_at` text NOT NULL,
	`updated_by` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `feedbacks` (
	`farm_id` text NOT NULL,
	`id` text NOT NULL,
	`position` integer NOT NULL,
	`revision` integer NOT NULL,
	`deleted` integer DEFAULT 0 NOT NULL,
	`data` text NOT NULL,
	`customer_id` text GENERATED ALWAYS AS (json_extract("data", '$.customerId')) VIRTUAL,
	`date` text GENERATED ALWAYS AS (json_extract("data", '$.date')) VIRTUAL,
	`status` text GENERATED ALWAYS AS (json_extract("data", '$.status')) VIRTUAL,
	PRIMARY KEY(`farm_id`, `id`)
);
--> statement-breakpoint
CREATE INDEX `feedbacks_date` ON `feedbacks` (`farm_id`,`date`);--> statement-breakpoint
CREATE TABLE `invoice_numbers` (
	`farm_id` text NOT NULL,
	`id` text NOT NULL,
	`position` integer NOT NULL,
	`revision` integer NOT NULL,
	`deleted` integer DEFAULT 0 NOT NULL,
	`data` text NOT NULL,
	PRIMARY KEY(`farm_id`, `id`)
);
--> statement-breakpoint
CREATE INDEX `invoice_numbers_revision` ON `invoice_numbers` (`farm_id`,`revision`);--> statement-breakpoint
CREATE TABLE `ledger_history` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`farm_id` text NOT NULL,
	`revision` integer NOT NULL,
	`collection` text NOT NULL,
	`record_id` text NOT NULL,
	`before` text,
	`after` text,
	`changed_by` text NOT NULL,
	`changed_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ledger_history_farm` ON `ledger_history` (`farm_id`,`id`);--> statement-breakpoint
CREATE INDEX `ledger_history_record` ON `ledger_history` (`farm_id`,`collection`,`record_id`);--> statement-breakpoint
CREATE TABLE `payments` (
	`farm_id` text NOT NULL,
	`id` text NOT NULL,
	`position` integer NOT NULL,
	`revision` integer NOT NULL,
	`deleted` integer DEFAULT 0 NOT NULL,
	`data` text NOT NULL,
	`customer_id` text GENERATED ALWAYS AS (json_extract("data", '$.customerId')) VIRTUAL,
	`date` text GENERATED ALWAYS AS (json_extract("data", '$.date')) VIRTUAL,
	`bill_month` text GENERATED ALWAYS AS (json_extract("data", '$.billMonth')) VIRTUAL,
	`amount` real GENERATED ALWAYS AS (json_extract("data", '$.amount')) VIRTUAL,
	PRIMARY KEY(`farm_id`, `id`)
);
--> statement-breakpoint
CREATE INDEX `payments_revision` ON `payments` (`farm_id`,`revision`);--> statement-breakpoint
CREATE INDEX `payments_customer` ON `payments` (`farm_id`,`customer_id`);--> statement-breakpoint
CREATE TABLE `referrals` (
	`farm_id` text NOT NULL,
	`id` text NOT NULL,
	`position` integer NOT NULL,
	`revision` integer NOT NULL,
	`deleted` integer DEFAULT 0 NOT NULL,
	`data` text NOT NULL,
	`friend_phone` text GENERATED ALWAYS AS (json_extract("data", '$.friendPhone')) VIRTUAL,
	`status` text GENERATED ALWAYS AS (json_extract("data", '$.status')) VIRTUAL,
	PRIMARY KEY(`farm_id`, `id`)
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`farm_id` text NOT NULL,
	`id` text NOT NULL,
	`position` integer NOT NULL,
	`revision` integer NOT NULL,
	`deleted` integer DEFAULT 0 NOT NULL,
	`data` text NOT NULL,
	PRIMARY KEY(`farm_id`, `id`)
);
--> statement-breakpoint
CREATE INDEX `settings_revision` ON `settings` (`farm_id`,`revision`);--> statement-breakpoint
CREATE TABLE `supply_pauses` (
	`farm_id` text NOT NULL,
	`id` text NOT NULL,
	`position` integer NOT NULL,
	`revision` integer NOT NULL,
	`deleted` integer DEFAULT 0 NOT NULL,
	`data` text NOT NULL,
	`customer_id` text GENERATED ALWAYS AS (json_extract("data", '$.customerId')) VIRTUAL,
	`start_date` text GENERATED ALWAYS AS (json_extract("data", '$.startDate')) VIRTUAL,
	`end_date` text GENERATED ALWAYS AS (json_extract("data", '$.endDate')) VIRTUAL,
	PRIMARY KEY(`farm_id`, `id`)
);
--> statement-breakpoint
CREATE INDEX `supply_pauses_revision` ON `supply_pauses` (`farm_id`,`revision`);--> statement-breakpoint
CREATE INDEX `supply_pauses_customer` ON `supply_pauses` (`farm_id`,`customer_id`);--> statement-breakpoint
CREATE TRIGGER `ledger_moved_to_tables` BEFORE UPDATE ON `ledger_state`
WHEN OLD.id = 1 AND EXISTS (SELECT 1 FROM ledger_state WHERE id = 3)
BEGIN SELECT RAISE(ABORT, 'The ledger has moved to tables'); END;
