ALTER TABLE docs_documents ADD COLUMN excerpt VARCHAR(300) NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE docs_documents ADD COLUMN word_count INTEGER NOT NULL DEFAULT 0;
