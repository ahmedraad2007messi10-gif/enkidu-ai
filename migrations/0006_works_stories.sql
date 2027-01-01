CREATE TABLE IF NOT EXISTS works (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 60),
  type TEXT NOT NULL CHECK (type IN ('html', 'svg', 'markdown')),
  content TEXT NOT NULL CHECK (length(CAST(content AS BLOB)) <= 204800),
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS works_by_user ON works (user_id, id);
CREATE TABLE IF NOT EXISTS stories (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(8)))),
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('html', 'svg', 'markdown', 'image', 'video')),
  content TEXT NOT NULL CHECK (length(CAST(content AS BLOB)) <= 204800),
  mime TEXT,
  parts INTEGER NOT NULL DEFAULT 0,
  ready INTEGER NOT NULL DEFAULT 1,
  visibility TEXT NOT NULL CHECK (visibility IN ('public', 'friends')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS stories_by_user ON stories (user_id, expires_at);
CREATE INDEX IF NOT EXISTS stories_expiry ON stories (expires_at);
CREATE TABLE IF NOT EXISTS story_parts (
  story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  n INTEGER NOT NULL,
  data TEXT NOT NULL CHECK (length(data) <= 1000000),
  PRIMARY KEY (story_id, n)
);
CREATE TABLE IF NOT EXISTS story_views (
  story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  viewed_at INTEGER NOT NULL,
  PRIMARY KEY (story_id, user_id)
);
CREATE TABLE IF NOT EXISTS story_likes (
  story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (story_id, user_id)
);
