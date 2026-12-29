ALTER TABLE docs_documents ADD COLUMN settings VARCHAR(1000) NOT NULL DEFAULT '{}';
--> statement-breakpoint
ALTER TABLE docs_documents ADD COLUMN share_token VARCHAR(64);
--> statement-breakpoint
CREATE INDEX docs_documents_share_idx ON docs_documents (share_token);
--> statement-breakpoint
CREATE TABLE docs_versions (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  doc_id VARCHAR(64) NOT NULL,
  label VARCHAR(160) NOT NULL,
  content TEXT NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  created_at BIGINT NOT NULL
);
--> statement-breakpoint
CREATE INDEX docs_versions_doc_idx ON docs_versions (doc_id, created_at);
--> statement-breakpoint
CREATE TABLE docs_comments (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  doc_id VARCHAR(64) NOT NULL,
  author_id VARCHAR(128) NOT NULL,
  author_name VARCHAR(120) NOT NULL,
  quote VARCHAR(300) NOT NULL DEFAULT '',
  body VARCHAR(2000) NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);
--> statement-breakpoint
CREATE INDEX docs_comments_doc_idx ON docs_comments (doc_id, created_at);
