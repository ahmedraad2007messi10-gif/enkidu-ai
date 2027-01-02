CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  object_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('image', 'video', 'file')),
  mime TEXT NOT NULL,
  name TEXT NOT NULL,
  size INTEGER NOT NULL CHECK (size > 0),
  ready INTEGER NOT NULL DEFAULT 0,
  channel_message_id INTEGER UNIQUE REFERENCES channel_messages(id) ON DELETE SET NULL,
  message_id INTEGER UNIQUE REFERENCES messages(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS media_by_owner ON media (owner_id, size);
CREATE INDEX IF NOT EXISTS media_orphans ON media (ready, created_at) WHERE channel_message_id IS NULL AND message_id IS NULL;
CREATE TABLE IF NOT EXISTS message_works (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('html', 'svg', 'markdown')),
  title TEXT NOT NULL,
  content TEXT NOT NULL CHECK (length(CAST(content AS BLOB)) <= 204800)
);
CREATE TABLE IF NOT EXISTS message_removals (
  low_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  high_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  count INTEGER NOT NULL,
  PRIMARY KEY (low_id, high_id)
);
