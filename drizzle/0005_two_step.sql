CREATE TABLE IF NOT EXISTS `login_two_step` (
	`email` text PRIMARY KEY NOT NULL,
	`nonce` text NOT NULL,
	`confirmed` integer NOT NULL,
	`last_used` integer NOT NULL
);
