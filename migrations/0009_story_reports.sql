CREATE TABLE IF NOT EXISTS story_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  story_id TEXT NOT NULL,
  story_type TEXT NOT NULL,
  reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reported_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 3 AND 300),
  created_at INTEGER NOT NULL,
  UNIQUE (story_id, reporter_id)
);
CREATE INDEX IF NOT EXISTS story_reports_person ON story_reports (reported_id, created_at);
