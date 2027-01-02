CREATE TABLE IF NOT EXISTS account_changes (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  name_at INTEGER,
  username_at INTEGER,
  password_at INTEGER
);
