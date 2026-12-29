ALTER TABLE forms_definitions ADD COLUMN response_count INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
UPDATE forms_definitions SET response_count = (SELECT COUNT(*) FROM forms_responses WHERE forms_responses.form_id = forms_definitions.id);
