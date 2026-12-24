import test from "node:test";
import assert from "node:assert/strict";
import { database } from "../scripts/database.js";
import worker from "../apps/workers/index.js";
import {
  nextDue,
  canCollectRent,
  cents,
  empty,
  apply,
  payment,
  active,
} from "../packages/domain/index.js";
import { encodeFile, decodeFile } from "../packages/contracts/index.js";
const id = () => crypto.randomUUID();
const house = {
  uuid: id(),
  name: '江景,"甲"\n楼',
  address: "",
  area: "",
  meter_info: "",
  base_rent_cents: 200000,
  deposit_cents: 0,
  remark: "",
};
const contract = {
  uuid: id(),
  tenant_id: id(),
  house_id: house.uuid,
  pay_cycle: 1,
  rent_cents: 200000,
  deposit_cents: 0,
  status: "active",
  start_date: "2024-01-31",
  end_date: "2025-01-30",
  next_due_date: "2024-01-31",
};
const create = [
  ["houses", house],
  [
    "tenants",
    {
      uuid: contract.tenant_id,
      name: "测试",
      phone: "",
      id_card: "",
      remark: "",
    },
  ],
  ["contracts", contract],
];
test("首期可收，后续提前七天开放，逾期可收，结清后关闭", () => {
  assert.ok(canCollectRent(contract, "2024-01-01"));
  const c = payment(contract, id(), "2024-01-31")[0][1];
  assert.equal(canCollectRent(c, "2024-02-21"), false);
  assert.throws(() => payment(c, id(), "2024-02-21"), /7 天/);
  assert.ok(canCollectRent(c, "2024-02-22"));
  assert.ok(canCollectRent(c, "2024-03-01"));
  assert.equal(canCollectRent({ ...c, status: "closed" }, "2024-03-01"), false);
  assert.equal(canCollectRent({ ...c, end_date: "2024-02-28" }, "2024-03-01"), false);
});
test("月底锚点、闰年和整数金额", () => {
  assert.equal(nextDue("2024-01-31", "2024-01-31", 1), "2024-02-29");
  assert.equal(nextDue("2024-01-31", "2024-02-29", 1), "2024-03-31");
  assert.equal(nextDue("2024-02-29", "2024-02-29", 12), "2025-02-28");
  assert.equal(cents("0.29"), 29);
  for (const v of ["-1", "1.005", "Infinity"]) assert.throws(() => cents(v));
});
test("签约、滚动、结清和关联删除保护", () => {
  const db = apply(empty(), create, 1);
  assert.throws(() =>
    apply(db, [["contracts", { ...contract, uuid: id() }]], 1),
  );
  assert.throws(() => apply(db, [["houses", { ...house, is_deleted: 1 }]], 1));
  const paid = apply(db, payment(contract, id(), "2024-01-31"), 2);
  assert.equal(paid.rent_records[0].period_end, "2024-02-28");
  const closed = apply(
    paid,
    payment(paid.contracts[0], id(), "2024-02-27", 123),
    3,
  );
  assert.equal(active(closed).length, 0);
  assert.equal(closed.rent_records.at(-1).amount_cents, 123);
});
test("JSON、CSV 转义与跨账本拒绝", () => {
  const s = { account_id: id(), workspace_id: id() };
  for (const csv of [true, false]) {
    const payload = encodeFile(s, apply(empty(), create, 1), csv, 12);
    assert.equal(decodeFile(s, payload)[0][1].name, house.name);
    assert.throws(() => decodeFile({ ...s, workspace_id: id() }, payload));
  }
});
function fixture() {
  const DB = database();
  async function call(path, b = {}, token = "", status = 200) {
    const response = await worker.fetch(
      new Request("https://example.org/api/" + path, {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: JSON.stringify(b),
      }),
      { DB },
    );
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data.error));
    return data;
  }
  const register = async (account) => {
    const s = await call("register", { account, password: "dummy-password" });
    return { ...s, workspace_id: s.books[0].id };
  };
  const sync = (
    s,
    changes,
    cursor = 0,
    status = 200,
    op_id = id(),
    extra = {},
  ) => {
    const scope = { account_id: s.account_id, workspace_id: s.workspace_id };
    return call(
      s.workspace_id + "/sync",
      {
        ...scope,
        clock: Date.now(),
        cursor,
        op: changes ? { ...scope, changes, op_id } : undefined,
        ...extra,
      },
      s.access_token,
      status,
    );
  };
  return { call, register, sync, DB };
}
test("注册事务回滚，令牌轮换和重放拒绝", async () => {
  const { call, register, DB } = fixture();
  DB.db.exec(
    "CREATE TRIGGER fail BEFORE INSERT ON workspace_members BEGIN SELECT RAISE(ABORT,'stop'); END",
  );
  await call(
    "register",
    { account: "x@example.org", password: "12345678" },
    "",
    400,
  );
  assert.equal(DB.db.prepare("SELECT count(*) n FROM users").get().n, 0);
  DB.db.exec("DROP TRIGGER fail");
  const a = await register("x@example.org");
  const fresh = await call("refresh", a);
  await call("refresh", a, "", 401);
  await call("books", {}, a.access_token, 401);
  assert.equal((await call("books", {}, fresh.access_token)).books.length, 1);
});
test("跨账号伪造、跨账本引用、幂等、冲突与时钟偏移", async () => {
  const { register, sync, DB } = fixture();
  const a = await register("a@example.org"),
    b = await register("b@example.org");
  const op = id();
  await sync(a, create, 0, 200, op);
  await sync(a, create, 0, 200, op);
  await sync(a, create, 0, 409);
  await sync({ ...a, access_token: b.access_token }, null, 0, 403);
  await sync(b, null, 0, 403, id(), { account_id: a.account_id });
  await sync(b, create.slice(1), 0, 400);
  await sync(b, null, 0, 400, id(), { clock: 1 });
  assert.equal((await sync(b)).db.houses.length, 0);
  assert.equal((await sync(a, null, 1)).db.contracts.length, 0);
  await sync(a, payment(contract, id(), "2024-01-31"), 1);
  assert.equal((await sync(a, null, 1)).db.rent_records.length, 1);
  assert.throws(() =>
    DB.db
      .prepare(
        "INSERT INTO contracts(workspace_id,uuid,rev,data) VALUES(?,?,?,?)",
      )
      .run(b.workspace_id, id(), 1, JSON.stringify(contract)),
  );
});
test("成员撤权立即生效，过期删除强制重拉", async () => {
  const { register, sync, DB, call } = fixture();
  const a = await register("owner@example.org"),
    b = await register("user@example.org");
  const m = { account: "user@example.org", role: "member", status: 1 };
  const endpoint = a.workspace_id + "/members";
  await call(endpoint, m, a.access_token);
  const shared = { ...b, workspace_id: a.workspace_id };
  await sync(shared, [["houses", house]]);
  await call(endpoint, m, b.access_token, 403);
  await call(endpoint, { ...m, status: 0 }, a.access_token);
  await sync(shared, null, 1, 403);
  await sync(a, [["houses", { ...house, is_deleted: 1 }]], 1);
  await worker.scheduled(null, { DB });
  assert.equal((await sync(a)).db.houses.length, 1);
  DB.db.exec("UPDATE houses SET data=json_set(data,'$.deleted_at',1)");
  await worker.scheduled(null, { DB });
  const result = await sync(a, null, 2);
  assert.equal(result.reset, true);
  assert.equal(result.db.houses.length, 0);
});
