CREATE TABLE otp_requests (
  id TEXT PRIMARY KEY,
  target TEXT NOT NULL,
  source TEXT NOT NULL,
  account_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  proof TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  used INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX otp_target_time ON otp_requests(target,created_at);
CREATE INDEX otp_source_time ON otp_requests(source,created_at);
CREATE INDEX otp_account_time ON otp_requests(account_key,created_at);
CREATE INDEX otp_cleanup ON otp_requests(created_at);
ALTER TABLE users ADD COLUMN verification_email TEXT;
