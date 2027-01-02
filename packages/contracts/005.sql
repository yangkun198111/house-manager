CREATE TABLE trusted_devices(
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL
);
CREATE INDEX devices_by_user ON trusted_devices(user_id);
CREATE TABLE invitations(
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  inviter_id TEXT NOT NULL REFERENCES users(id),
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('member','admin')),
  rights TEXT NOT NULL,
  proof TEXT,
  status TEXT NOT NULL CHECK(status IN ('sending','pending','accepted','declined','revoked','expired','failed')),
  attempts INTEGER DEFAULT 0 NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX one_invite ON invitations(workspace_id,email) WHERE status IN ('sending','pending');
CREATE INDEX inbox ON invitations(email,created_at);
CREATE INDEX sent_invites ON invitations(inviter_id,created_at);
