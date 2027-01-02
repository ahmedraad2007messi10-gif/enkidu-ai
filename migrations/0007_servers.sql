CREATE TABLE IF NOT EXISTS servers (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 3 AND 30),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 200),
  visibility TEXT NOT NULL CHECK (visibility IN ('public', 'private')),
  icon_version INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  icon BLOB CHECK (length(icon) <= 102400)
);
CREATE INDEX IF NOT EXISTS servers_by_owner ON servers (owner_id);
CREATE INDEX IF NOT EXISTS servers_public ON servers (visibility, created_at);
CREATE TABLE IF NOT EXISTS server_members (
  server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'mod', 'member')),
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (server_id, user_id)
);
CREATE INDEX IF NOT EXISTS server_members_by_user ON server_members (user_id, joined_at);
CREATE TABLE IF NOT EXISTS channels (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(8)))),
  server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 30),
  removals INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS channels_by_server ON channels (server_id, created_at);
CREATE TABLE IF NOT EXISTS channel_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  text TEXT NOT NULL DEFAULT '' CHECK (length(text) <= 1000),
  work_type TEXT CHECK (work_type IN ('html', 'svg', 'markdown')),
  work_title TEXT,
  post_id TEXT REFERENCES posts(id) ON DELETE SET NULL,
  work_content TEXT CHECK (length(CAST(work_content AS BLOB)) <= 204800),
  CHECK (length(text) > 0 OR work_type IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS channel_messages_by_channel ON channel_messages (channel_id, id);
CREATE INDEX IF NOT EXISTS channel_messages_by_post ON channel_messages (post_id);
CREATE TABLE IF NOT EXISTS server_bans (
  server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  banned_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (server_id, user_id)
);
CREATE TABLE IF NOT EXISTS invites (
  code TEXT PRIMARY KEY NOT NULL CHECK (length(code) >= 32),
  server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS invites_link ON invites (server_id) WHERE user_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS invites_friend ON invites (user_id, server_id) WHERE user_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS server_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  server_id TEXT REFERENCES servers(id) ON DELETE SET NULL,
  message_id INTEGER REFERENCES channel_messages(id) ON DELETE SET NULL,
  reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reported_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 3 AND 300),
  message_text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (message_id, reporter_id)
);
