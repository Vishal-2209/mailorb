CREATE TABLE slides_decks (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  owner_id VARCHAR(128) NOT NULL,
  title VARCHAR(200) NOT NULL,
  theme VARCHAR(32) NOT NULL DEFAULT 'blue',
  slides LONGTEXT NOT NULL,
  starred INTEGER NOT NULL DEFAULT 0,
  trashed INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);
--> statement-breakpoint
CREATE INDEX slides_decks_owner_idx ON slides_decks (owner_id, trashed, updated_at);
