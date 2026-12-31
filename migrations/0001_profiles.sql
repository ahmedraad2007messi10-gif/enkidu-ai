CREATE TABLE IF NOT EXISTS profiles (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  public_id TEXT NOT NULL UNIQUE DEFAULT (lower(hex(randomblob(8)))),
  display_name TEXT CHECK (length(display_name) BETWEEN 2 AND 30),
  bio TEXT NOT NULL DEFAULT '' CHECK (length(bio) <= 160),
  avatar BLOB CHECK (length(avatar) <= 102400),
  avatar_version INTEGER NOT NULL DEFAULT 0,
  level INTEGER NOT NULL DEFAULT 1,
  xp INTEGER NOT NULL DEFAULT 0,
  rank TEXT NOT NULL DEFAULT 'عضو'
);
