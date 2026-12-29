CREATE TABLE docs_documents (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  owner_id VARCHAR(128) NOT NULL,
  title VARCHAR(200) NOT NULL,
  folder VARCHAR(80) NOT NULL DEFAULT 'General',
  content LONGTEXT NOT NULL,
  starred INTEGER NOT NULL DEFAULT 0,
  trashed INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);
--> statement-breakpoint
CREATE INDEX docs_documents_owner_idx ON docs_documents (owner_id, trashed, updated_at);
