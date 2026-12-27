CREATE TABLE IF NOT EXISTS csv_slots(
 workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 slot TEXT NOT NULL,
 entity TEXT NOT NULL,
 payload TEXT,
 PRIMARY KEY(workspace_id,slot),
 UNIQUE(workspace_id,entity),
 CHECK(payload IS NULL OR json_valid(payload))
);
