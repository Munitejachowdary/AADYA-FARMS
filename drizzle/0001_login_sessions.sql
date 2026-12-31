CREATE TABLE `login_sessions` (
	`digest` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`expires` integer NOT NULL
);
