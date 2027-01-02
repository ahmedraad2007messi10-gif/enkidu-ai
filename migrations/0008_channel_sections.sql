CREATE TABLE IF NOT EXISTS channel_sections (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(8)))),
  server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 30),
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS channel_sections_by_server ON channel_sections (server_id, created_at);
ALTER TABLE channels ADD COLUMN section_id TEXT REFERENCES channel_sections(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS channels_by_section ON channels (section_id);
