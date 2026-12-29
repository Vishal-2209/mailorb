ALTER TABLE slides_decks ADD COLUMN settings VARCHAR(1000) NOT NULL DEFAULT '{}';
--> statement-breakpoint
ALTER TABLE slides_decks ADD COLUMN share_token VARCHAR(64);
--> statement-breakpoint
CREATE INDEX slides_decks_share_idx ON slides_decks (share_token);
--> statement-breakpoint
CREATE TABLE slides_versions (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  deck_id VARCHAR(64) NOT NULL,
  label VARCHAR(160) NOT NULL,
  theme VARCHAR(32) NOT NULL,
  slides TEXT NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  created_at BIGINT NOT NULL
);
--> statement-breakpoint
CREATE INDEX slides_versions_deck_idx ON slides_versions (deck_id, created_at);
--> statement-breakpoint
CREATE TABLE slides_comments (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  deck_id VARCHAR(64) NOT NULL,
  slide_id VARCHAR(64) NOT NULL DEFAULT '',
  author_id VARCHAR(128) NOT NULL,
  author_name VARCHAR(120) NOT NULL,
  body VARCHAR(2000) NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);
--> statement-breakpoint
CREATE INDEX slides_comments_deck_idx ON slides_comments (deck_id, created_at);
