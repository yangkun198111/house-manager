export type Scope = { account_id: string; workspace_id: string };
export type Entity =
  | "houses"
  | "contracts"
  | "tenants"
  | "repairs"
  | "rent_records"
  | "deposit_records";
export type Change = [Entity, { uuid: string; [field: string]: unknown }];
export type Op = Scope & {
  op_id: string;
  changes: Change[];
  attempt_count: number;
  last_error: string;
  created_at: number;
};
export interface LedgerRepository {
  read(scope: Scope): Promise<string | null>;
  write(scope: Scope, state: string): Promise<void>;
  remove(scope: Scope): Promise<void>;
}
export interface SyncQueuePort {
  push(op: Op, revision: number): Promise<number>;
}
export interface AuthSessionPort {
  load(): Promise<string | null>;
  save(session: string | null): Promise<void>;
}
export interface ReminderPort {
  schedule(dates: string[], time?: string): Promise<void>;
  clear(): Promise<void>;
}
export interface BackupFilePort {
  save(name: string, body: string): Promise<void>;
}
export type ErrorCode =
  | 400
  | 401
  | 403
  | 409
  | 413
  | 428
  | 429
  | 500
  | 502
  | 503;
