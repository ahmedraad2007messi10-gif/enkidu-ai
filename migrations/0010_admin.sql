ALTER TABLE users ADD COLUMN banned INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN ban_reason TEXT;
ALTER TABLE users ADD COLUMN watch INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN warns INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN verified INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN bonus INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN pending_warning TEXT;

CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'medium' CHECK (severity IN ('low', 'medium', 'high')),
  count INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed')),
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS alerts_by_status ON alerts (status, user_id);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL CHECK (json_valid(value))
);

CREATE TABLE IF NOT EXISTS admin_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action TEXT NOT NULL,
  target TEXT,
  details TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket TEXT PRIMARY KEY NOT NULL,
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS content_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK (type IN ('post', 'comment', 'message', 'media', 'story', 'user')),
  target_id TEXT NOT NULL,
  target_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 3 AND 300),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  preview TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE (type, target_id, reporter_id)
);
CREATE INDEX IF NOT EXISTS content_reports_by_status ON content_reports (status, created_at);
CREATE INDEX IF NOT EXISTS usage_by_day ON usage (day);

INSERT INTO content_reports (type, target_id, target_user_id, reason, reporter_id, preview, created_at)
SELECT 'post', r.post_id, p.user_id, r.reason, r.user_id, substr(p.title || ' ' || p.description, 1, 300), r.created_at
FROM reports r JOIN posts p ON p.id = r.post_id WHERE 1
ON CONFLICT DO NOTHING;
INSERT INTO content_reports (type, target_id, target_user_id, reason, reporter_id, preview, created_at)
SELECT 'message', COALESCE(CAST(r.message_id AS TEXT), 'old-' || r.id), r.reported_id, r.reason, r.reporter_id, substr(r.message_text, 1, 300), r.created_at
FROM server_reports r WHERE 1
ON CONFLICT DO NOTHING;
INSERT INTO content_reports (type, target_id, target_user_id, reason, reporter_id, preview, created_at)
SELECT CASE WHEN r.story_type IN ('image', 'video') THEN 'media' ELSE 'story' END, r.story_id, r.reported_id, r.reason, r.reporter_id, r.story_type, r.created_at
FROM story_reports r WHERE 1
ON CONFLICT DO NOTHING;
