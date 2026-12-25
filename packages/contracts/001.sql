CREATE TABLE users(id TEXT PRIMARY KEY,account TEXT UNIQUE NOT NULL,password_hash TEXT NOT NULL,salt TEXT NOT NULL,status INTEGER DEFAULT 1,created_at INTEGER);
CREATE TABLE workspaces(id TEXT PRIMARY KEY,name TEXT NOT NULL,owner_id TEXT REFERENCES users,created_at INTEGER,rev INTEGER DEFAULT 0,floor INTEGER DEFAULT 0);
CREATE TABLE workspace_members(workspace_id TEXT REFERENCES workspaces,user_id TEXT REFERENCES users,role TEXT CHECK(role IN ('owner','admin','member')),status INTEGER,updated_at INTEGER,PRIMARY KEY(workspace_id,user_id));
CREATE TABLE sessions(access TEXT PRIMARY KEY,refresh TEXT UNIQUE,user_id TEXT REFERENCES users,expires INTEGER,renew_until INTEGER);
CREATE TABLE operations(workspace_id TEXT REFERENCES workspaces,user_id TEXT,op_id TEXT,rev INTEGER,PRIMARY KEY(workspace_id,user_id,op_id),UNIQUE(workspace_id,rev));
CREATE TABLE guards(ok INTEGER NOT NULL CHECK(ok=1));
CREATE TABLE houses(
 workspace_id TEXT REFERENCES workspaces,uuid TEXT NOT NULL,rev INTEGER NOT NULL,data TEXT NOT NULL,
 version INTEGER GENERATED ALWAYS AS (json_extract(data,'$.version')) VIRTUAL,
 updated_at INTEGER GENERATED ALWAYS AS (json_extract(data,'$.updated_at')) VIRTUAL,
 is_deleted INTEGER GENERATED ALWAYS AS (json_extract(data,'$.is_deleted')) VIRTUAL,
 deleted_at INTEGER GENERATED ALWAYS AS (json_extract(data,'$.deleted_at')) VIRTUAL,
 name TEXT GENERATED ALWAYS AS (json_extract(data,'$.name')) VIRTUAL,
 address TEXT GENERATED ALWAYS AS (json_extract(data,'$.address')) VIRTUAL,
 area TEXT GENERATED ALWAYS AS (json_extract(data,'$.area')) VIRTUAL,
 base_rent_cents INTEGER GENERATED ALWAYS AS (json_extract(data,'$.base_rent_cents')) VIRTUAL,
 deposit_cents INTEGER GENERATED ALWAYS AS (json_extract(data,'$.deposit_cents')) VIRTUAL,
 meter_info TEXT GENERATED ALWAYS AS (json_extract(data,'$.meter_info')) VIRTUAL,
 remark TEXT GENERATED ALWAYS AS (json_extract(data,'$.remark')) VIRTUAL,
 PRIMARY KEY(workspace_id,uuid));
CREATE INDEX houses_delta ON houses(workspace_id,rev);
CREATE TABLE tenants(
 workspace_id TEXT REFERENCES workspaces,uuid TEXT NOT NULL,rev INTEGER NOT NULL,data TEXT NOT NULL,
 version INTEGER GENERATED ALWAYS AS (json_extract(data,'$.version')) VIRTUAL,
 updated_at INTEGER GENERATED ALWAYS AS (json_extract(data,'$.updated_at')) VIRTUAL,
 is_deleted INTEGER GENERATED ALWAYS AS (json_extract(data,'$.is_deleted')) VIRTUAL,
 deleted_at INTEGER GENERATED ALWAYS AS (json_extract(data,'$.deleted_at')) VIRTUAL,
 name TEXT GENERATED ALWAYS AS (json_extract(data,'$.name')) VIRTUAL,
 phone TEXT GENERATED ALWAYS AS (json_extract(data,'$.phone')) VIRTUAL,
 id_card TEXT GENERATED ALWAYS AS (json_extract(data,'$.id_card')) VIRTUAL,
 remark TEXT GENERATED ALWAYS AS (json_extract(data,'$.remark')) VIRTUAL,
 PRIMARY KEY(workspace_id,uuid));
CREATE INDEX tenants_delta ON tenants(workspace_id,rev);
CREATE TABLE contracts(
 workspace_id TEXT REFERENCES workspaces,uuid TEXT NOT NULL,rev INTEGER NOT NULL,data TEXT NOT NULL,
 version INTEGER GENERATED ALWAYS AS (json_extract(data,'$.version')) VIRTUAL,
 updated_at INTEGER GENERATED ALWAYS AS (json_extract(data,'$.updated_at')) VIRTUAL,
 is_deleted INTEGER GENERATED ALWAYS AS (json_extract(data,'$.is_deleted')) VIRTUAL,
 deleted_at INTEGER GENERATED ALWAYS AS (json_extract(data,'$.deleted_at')) VIRTUAL,
 house_id TEXT GENERATED ALWAYS AS (json_extract(data,'$.house_id')) VIRTUAL,
 tenant_id TEXT GENERATED ALWAYS AS (json_extract(data,'$.tenant_id')) VIRTUAL,
 start_date TEXT GENERATED ALWAYS AS (json_extract(data,'$.start_date')) VIRTUAL,
 end_date TEXT GENERATED ALWAYS AS (json_extract(data,'$.end_date')) VIRTUAL,
 pay_cycle INTEGER GENERATED ALWAYS AS (json_extract(data,'$.pay_cycle')) VIRTUAL,
 rent_cents INTEGER GENERATED ALWAYS AS (json_extract(data,'$.rent_cents')) VIRTUAL,
 deposit_cents INTEGER GENERATED ALWAYS AS (json_extract(data,'$.deposit_cents')) VIRTUAL,
 next_due_date TEXT GENERATED ALWAYS AS (json_extract(data,'$.next_due_date')) VIRTUAL,
 status TEXT GENERATED ALWAYS AS (json_extract(data,'$.status')) VIRTUAL,
 PRIMARY KEY(workspace_id,uuid), FOREIGN KEY(workspace_id,house_id) REFERENCES houses(workspace_id,uuid), FOREIGN KEY(workspace_id,tenant_id) REFERENCES tenants(workspace_id,uuid));
CREATE INDEX contracts_delta ON contracts(workspace_id,rev);
CREATE TABLE rent_records(
 workspace_id TEXT REFERENCES workspaces,uuid TEXT NOT NULL,rev INTEGER NOT NULL,data TEXT NOT NULL,
 version INTEGER GENERATED ALWAYS AS (json_extract(data,'$.version')) VIRTUAL,
 updated_at INTEGER GENERATED ALWAYS AS (json_extract(data,'$.updated_at')) VIRTUAL,
 is_deleted INTEGER GENERATED ALWAYS AS (json_extract(data,'$.is_deleted')) VIRTUAL,
 deleted_at INTEGER GENERATED ALWAYS AS (json_extract(data,'$.deleted_at')) VIRTUAL,
 contract_id TEXT GENERATED ALWAYS AS (json_extract(data,'$.contract_id')) VIRTUAL,
 period_start TEXT GENERATED ALWAYS AS (json_extract(data,'$.period_start')) VIRTUAL,
 period_end TEXT GENERATED ALWAYS AS (json_extract(data,'$.period_end')) VIRTUAL,
 amount_cents INTEGER GENERATED ALWAYS AS (json_extract(data,'$.amount_cents')) VIRTUAL,
 paid_at INTEGER GENERATED ALWAYS AS (json_extract(data,'$.paid_at')) VIRTUAL,
 remark TEXT GENERATED ALWAYS AS (json_extract(data,'$.remark')) VIRTUAL,
 PRIMARY KEY(workspace_id,uuid), FOREIGN KEY(workspace_id,contract_id) REFERENCES contracts(workspace_id,uuid));
CREATE INDEX rent_records_delta ON rent_records(workspace_id,rev);
CREATE TABLE repairs(
 workspace_id TEXT REFERENCES workspaces,uuid TEXT NOT NULL,rev INTEGER NOT NULL,data TEXT NOT NULL,
 version INTEGER GENERATED ALWAYS AS (json_extract(data,'$.version')) VIRTUAL,
 updated_at INTEGER GENERATED ALWAYS AS (json_extract(data,'$.updated_at')) VIRTUAL,
 is_deleted INTEGER GENERATED ALWAYS AS (json_extract(data,'$.is_deleted')) VIRTUAL,
 deleted_at INTEGER GENERATED ALWAYS AS (json_extract(data,'$.deleted_at')) VIRTUAL,
 house_id TEXT GENERATED ALWAYS AS (json_extract(data,'$.house_id')) VIRTUAL,
 repair_date TEXT GENERATED ALWAYS AS (json_extract(data,'$.repair_date')) VIRTUAL,
 item TEXT GENERATED ALWAYS AS (json_extract(data,'$.item')) VIRTUAL,
 cost_cents INTEGER GENERATED ALWAYS AS (json_extract(data,'$.cost_cents')) VIRTUAL,
 payer TEXT GENERATED ALWAYS AS (json_extract(data,'$.payer')) VIRTUAL,
 remark TEXT GENERATED ALWAYS AS (json_extract(data,'$.remark')) VIRTUAL,
 PRIMARY KEY(workspace_id,uuid), FOREIGN KEY(workspace_id,house_id) REFERENCES houses(workspace_id,uuid));
CREATE INDEX repairs_delta ON repairs(workspace_id,rev);
CREATE UNIQUE INDEX occupied ON contracts(workspace_id,house_id) WHERE status='active' AND is_deleted=0;
