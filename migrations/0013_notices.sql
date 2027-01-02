CREATE TABLE IF NOT EXISTS notice_reads (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  seen_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS comments_recent ON comments (post_id, created_at);
CREATE INDEX IF NOT EXISTS likes_recent ON likes (post_id, created_at);
