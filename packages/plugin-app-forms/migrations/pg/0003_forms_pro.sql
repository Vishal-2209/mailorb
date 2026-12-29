ALTER TABLE forms_definitions ADD COLUMN settings VARCHAR(2000) NOT NULL DEFAULT '{}';
--> statement-breakpoint
ALTER TABLE forms_responses ADD COLUMN score INTEGER;
--> statement-breakpoint
ALTER TABLE forms_responses ADD COLUMN max_score INTEGER;
