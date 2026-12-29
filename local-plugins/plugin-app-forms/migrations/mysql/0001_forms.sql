CREATE TABLE forms_definitions (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  owner_id VARCHAR(128) NOT NULL,
  share_token VARCHAR(64) NOT NULL,
  title VARCHAR(200) NOT NULL,
  description VARCHAR(1000) NOT NULL DEFAULT '',
  questions LONGTEXT NOT NULL,
  accepting INTEGER NOT NULL DEFAULT 1,
  trashed INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX forms_definitions_token_idx ON forms_definitions (share_token);
--> statement-breakpoint
CREATE INDEX forms_definitions_owner_idx ON forms_definitions (owner_id, trashed, updated_at);
--> statement-breakpoint
CREATE TABLE forms_responses (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  form_id VARCHAR(64) NOT NULL,
  respondent_name VARCHAR(120),
  respondent_email VARCHAR(254),
  answers LONGTEXT NOT NULL,
  submitted_at BIGINT NOT NULL
);
--> statement-breakpoint
CREATE INDEX forms_responses_form_idx ON forms_responses (form_id, submitted_at);
