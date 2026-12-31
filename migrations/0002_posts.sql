CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(8)))),
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('html', 'svg', 'markdown')),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 3 AND 60),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 200),
  content TEXT NOT NULL CHECK (length(CAST(content AS BLOB)) <= 204800),
  visibility TEXT NOT NULL CHECK (visibility IN ('public', 'friends', 'private')),
  created_at INTEGER NOT NULL,
  remix_of TEXT REFERENCES posts(id) ON DELETE SET NULL,
  share_targets TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(share_targets))
);

CREATE INDEX IF NOT EXISTS posts_feed ON posts (visibility, created_at, id);

CREATE INDEX IF NOT EXISTS posts_by_user ON posts (user_id, created_at, id);

CREATE INDEX IF NOT EXISTS posts_remixes ON posts (remix_of);

CREATE TABLE IF NOT EXISTS likes (
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 500),
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS comments_by_post ON comments (post_id, id);

CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 3 AND 300),
  created_at INTEGER NOT NULL,
  UNIQUE (post_id, user_id)
);
