-- Deposit cash movements are separate from rent and from contractual amounts.
CREATE TABLE IF NOT EXISTS deposit_records (
 workspace_id TEXT REFERENCES workspaces, uuid TEXT NOT NULL, rev INTEGER NOT NULL, data TEXT NOT NULL,
 version INTEGER GENERATED ALWAYS AS (json_extract(data,'$.version')) VIRTUAL,
 updated_at INTEGER GENERATED ALWAYS AS (json_extract(data,'$.updated_at')) VIRTUAL,
 is_deleted INTEGER GENERATED ALWAYS AS (json_extract(data,'$.is_deleted')) VIRTUAL,
 deleted_at INTEGER GENERATED ALWAYS AS (json_extract(data,'$.deleted_at')) VIRTUAL,
 contract_id TEXT GENERATED ALWAYS AS (json_extract(data,'$.contract_id')) VIRTUAL,
 kind TEXT GENERATED ALWAYS AS (json_extract(data,'$.kind')) VIRTUAL,
 amount_cents INTEGER GENERATED ALWAYS AS (json_extract(data,'$.amount_cents')) VIRTUAL,
 paid_at TEXT GENERATED ALWAYS AS (json_extract(data,'$.paid_at')) VIRTUAL,
 remark TEXT GENERATED ALWAYS AS (json_extract(data,'$.remark')) VIRTUAL,
 PRIMARY KEY(workspace_id,uuid),
 FOREIGN KEY(workspace_id,contract_id) REFERENCES contracts(workspace_id,uuid));
CREATE INDEX IF NOT EXISTS deposit_records_delta ON deposit_records(workspace_id,rev);
CREATE INDEX IF NOT EXISTS deposit_records_contract ON deposit_records(workspace_id,contract_id);
