CREATE TABLE IF NOT EXISTS utility_vault(
 workspace_id TEXT NOT NULL,
 account_id TEXT NOT NULL REFERENCES users(id),
 house_id TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>0),
 sealed TEXT NOT NULL CHECK(json_valid(sealed)),
 PRIMARY KEY(workspace_id,account_id,house_id),
 FOREIGN KEY(workspace_id,house_id) REFERENCES houses(workspace_id,uuid) ON DELETE CASCADE
);
