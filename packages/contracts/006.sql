-- Password-check quotas. Store only HMAC-derived identifiers, never passwords or raw IPs.
CREATE TABLE IF NOT EXISTS auth_attempts (
  id TEXT PRIMARY KEY,
  target TEXT NOT NULL,
  source TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_attempts_pair ON auth_attempts(target,source,created_at);
CREATE INDEX IF NOT EXISTS auth_attempts_source ON auth_attempts(source,created_at);
CREATE INDEX IF NOT EXISTS auth_attempts_target ON auth_attempts(target,created_at);
CREATE INDEX IF NOT EXISTS auth_attempts_expiry ON auth_attempts(created_at);
