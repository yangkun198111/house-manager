import test from "node:test";
import assert from "node:assert/strict";
import { database } from "../scripts/database.js";
import worker from "../apps/workers/index.js";
import {
  propertyStats,
  depositSummary,
  nextDue,
  canCollectRent,
  cents,
  empty,
  apply,
  payment,
  active,
} from "../packages/domain/index.js";
import { encodeFile, decodeFile, planImport, operationBase, rebaseOperations } from "../packages/contracts/index.js";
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
test("物业统计按实收日跨年汇总，排除删除项，退租保留流水并释放房源", () => {
  const other = { ...house, uuid: id() },
    past = { ...contract, status: "closed" };
  const db = {
    ...empty(),
    houses: [house, other, { ...house, uuid: id(), is_deleted: 1 }],
    contracts: [past, { ...contract, uuid: id(), house_id: other.uuid }],
    rent_records: [
      ["2024-12-31", 120000],
      ["2025-01-03", 3560],
      ["2025-01-04", 15, 1],
      ["2025-02-01", 10],
    ].map(([paid_at, amount_cents, is_deleted]) => ({
      contract_id: contract.uuid,
      paid_at,
      amount_cents,
      is_deleted,
    })),
    repairs: [
      {
        house_id: house.uuid,
        repair_date: "2025-01-01",
        payer: "房东",
        cost_cents: 100,
      },
      {
        house_id: other.uuid,
        repair_date: "2025-01-01",
        payer: "租客",
        cost_cents: 200,
      },
    ],
  };
  const all = propertyStats(db, "2025-01-31");
  assert.equal(all.total, 2);
  assert.equal(all.vacant[0].uuid, house.uuid);
  assert.equal(all.occupied, 1);
  assert.deepEqual(all.rent.values, [0, 0, 0, 0, 120000, 3560]);
  assert.equal(all.rent.all, 123560);
  assert.equal(all.rent.year, 3560);
  assert.equal(all.repair.all, 300);
  assert.equal(all.repair.landlord, 100);
  const one = propertyStats(db, "2025-01-31", other.uuid);
  assert.equal(one.rent.all, 0);
  assert.equal(one.repair.month, 200);
  assert.equal(one.vacant.length, 0);
  assert.equal(propertyStats(empty(), "2025-01-31").total, 0);
});
test("首期可收，后续提前七天开放，逾期可收，结清后关闭", () => {
  assert.ok(canCollectRent(contract, "2024-01-01"));
  const c = payment(contract, id(), "2024-01-31")[0][1];
  assert.equal(canCollectRent(c, "2024-02-21"), false);
  assert.throws(() => payment(c, id(), "2024-02-21"), /7 天/);
  assert.ok(canCollectRent(c, "2024-02-22"));
  assert.ok(canCollectRent(c, "2024-03-01"));
  assert.equal(canCollectRent({ ...c, status: "closed" }, "2024-03-01"), false);
  assert.equal(
    canCollectRent({ ...c, end_date: "2024-02-28" }, "2024-03-01"),
    false,
  );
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
  const messages = [];
  const env = {
    DB,
    OTP_SECRET: crypto.randomUUID(),
    deliver: async (address, purpose, code) =>
      messages.push({ address, purpose, code }),
  };
  async function issue(account, purpose = "register") {
    await call("send-code", { account, purpose });
    return messages.at(-1).code;
  }
  async function call(path, b = {}, token = "", status = 200) {
    const response = await worker.fetch(
      new Request("https://example.org/api/" + path, {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: JSON.stringify(b),
      }),
      env,
    );
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data.error));
    return data;
  }
  const register = async (account, otp) => {
    const s = await call("register", {
      account,
      password: "dummy-password",
      otp: otp || (await issue(account)),
    });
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
  async function accept(recipient) {
    const { invitations } = await call(
      "invitations",
      {},
      recipient.access_token,
    );
    return call(
      "invitations",
      {
        id: invitations[0].id,
        action: "accept",
        code: messages.at(-1).code.code,
      },
      recipient.access_token,
    );
  }
  return { call, register, sync, DB, issue, messages, env, accept };
}
test("信任设备仍校验密码，授权按账号隔离、轮换、可撤销", async () => {
  const { issue, call, register } = fixture(),
    account = "one@example.org",
    password = "dummy-password";
  const a = await call("register", {
    account,
    password,
    otp: await issue(account),
    trust_device: true,
  });
  const b = await register("two@example.org");
  const login = {
    account,
    password,
    device_token: a.device_token,
    trust_device: true,
  };
  await call("login", { ...login, password: "wrongpass" }, "", 401);
  await call("login", { ...login, account: b.email }, "", 428);
  const next = await call("login", login);
  assert.ok(next.device_token && next.device_token !== a.device_token);
  await call("login", login, "", 428);
  await call(
    "forget-device",
    { device_token: next.device_token },
    next.access_token,
  );
  await call("login", { ...login, device_token: next.device_token }, "", 428);
});
test("邀请未确认无权限，确认码绑定邮箱，权限不可篡改，不能重复加入", async () => {
  const { register, call, sync, messages } = fixture(),
    a = await register("a@example.org"),
    b = await register("b@example.org");
  const path = a.workspace_id + "/members";
  const body = {
    account: b.email,
    role: "member",
    status: 1,
    rights: ["collect"],
  };
  const { members, pending } = await call(path, body, a.access_token);
  assert.equal(members.length, 1);
  assert.equal(pending.length, 1);
  await call(path, body, a.access_token, 429);
  await sync({ ...b, workspace_id: a.workspace_id }, null, 0, 403);
  const payload = {
    id: pending[0].id,
    action: "accept",
    code: messages.at(-1).code.code,
    role: "admin",
  };
  await call("invitations", payload, a.access_token, 409);
  await call(
    "invitations",
    { ...payload, code: payload.code === "000000" ? "111111" : "000000" },
    b.access_token,
    400,
  );
  const { books, invitations } = await call(
    "invitations",
    payload,
    b.access_token,
  );
  assert.equal(invitations.length, 0);
  assert.equal(books.find((x) => x.id === a.workspace_id).role, "member");
  await call("invitations", payload, b.access_token, 409);
});
test("撤回、拒绝、过期和投递失败均不绑定", async () => {
  const { register, call, DB, env, messages } = fixture(),
    a = await register("a@example.org"),
    path = a.workspace_id + "/members";
  for (const action of ["cancel", "decline", "expire", "fail"]) {
    const b = await register(action + "@example.org");
    const body = { account: b.email, role: "admin", status: 1 };
    if (action === "fail") {
      env.deliver = async () => {
        throw Error();
      };
      await call(path, body, a.access_token, 502);
      continue;
    }
    const { pending } = await call(path, body, a.access_token),
      id = pending.find((i) => i.email === b.email).id;
    if (action === "cancel") await call(path, { cancelId: id }, a.access_token);
    if (action === "decline")
      await call("invitations", { id, action }, b.access_token);
    if (action === "expire") DB.db.exec("UPDATE invitations SET expires_at=0");
    await call(
      "invitations",
      { id, action: "accept", code: messages.at(-1).code.code },
      b.access_token,
      409,
    );
  }
  assert.equal((await call(path, {}, a.access_token)).members.length, 1);
});
test("注册事务回滚，令牌轮换和重放拒绝", async () => {
  const { call, register, DB, issue } = fixture();
  DB.db.exec(
    "CREATE TRIGGER fail BEFORE INSERT ON workspace_members BEGIN SELECT RAISE(ABORT,'stop'); END",
  );
  await call(
    "register",
    {
      account: "x@example.org",
      password: "12345678",
      otp: await issue("x@example.org"),
    },
    "",
    400,
  );
  assert.equal(DB.db.prepare("SELECT count(*) n FROM users").get().n, 0);
  DB.db.exec("DROP TRIGGER fail");
  DB.db.exec("UPDATE otp_requests SET created_at=created_at-61000");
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
  const { accept, register, sync, DB, call } = fixture();
  const a = await register("owner@example.org"),
    b = await register("user@example.org");
  const m = {
    account: "user@example.org",
    role: "member",
    status: 1,
    rights: ["houses"],
  };
  const endpoint = a.workspace_id + "/members";
  await call(endpoint, m, a.access_token);
  await accept(b);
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

test("新成员只读；按实际字段区分收租、退租和篡改合约", async () => {
  const { accept, register, sync, call } = fixture();
  const owner = await register("owner@example.org"),
    guest = await register("guest@example.org");
  const shared = { ...guest, workspace_id: owner.workspace_id };
  const path = owner.workspace_id + "/members";
  const grant = (rights, status = 200) =>
    call(
      path,
      { account: "guest@example.org", role: "member", status: 1, rights },
      owner.access_token,
      status,
    );
  await sync(owner, create);
  await grant([]);
  await accept(guest);
  assert.equal((await sync(shared)).db.houses.length, 1);
  const paymentRows = payment(contract, id(), "2024-01-31");
  assert.equal((await sync(shared, paymentRows, 1, 403)).code, "WRITE_DENIED");
  await grant(["admin"], 400);
  await grant(["collect"]);
  const tampered = structuredClone(paymentRows);
  tampered[0][1].rent_cents++;
  await sync(shared, tampered, 1, 403);
  await sync(shared, [paymentRows[1]], 1, 403);
  await sync(shared, paymentRows, 1);
  const current = (await sync(shared)).db.contracts[0];
  const closeRows = payment(current, id(), "2024-02-01", 50);
  await sync(shared, closeRows, 2, 403);
  await grant(["checkout"]);
  await sync(shared, closeRows, 2);
  await grant([]);
  const stale = await sync(
    shared,
    [["houses", { ...house, name: "越权" }]],
    3,
    403,
  );
  assert.equal(stale.membership.rights, "[]");
  assert.equal((await sync(owner)).db.houses[0].name, house.name);
});
test("单项授权、删除恢复、停用、管理员边界", async () => {
  const { accept, register, sync, call } = fixture();
  const a = await register("a@example.org"),
    b = await register("b@example.org");
  const shared = { ...b, workspace_id: a.workspace_id };
  const path = a.workspace_id + "/members";
  const m = { account: "b@example.org", role: "member", status: 1 };
  const grant = (rights) => call(path, { ...m, rights }, a.access_token);
  await grant(["houses"]);
  await accept(b);
  await sync(shared, [["houses", house]]);
  const del = [["houses", { ...house, is_deleted: 1 }]];
  await sync(shared, del, 1, 403);
  await grant(["houses", "trash"]);
  await sync(shared, del, 1);
  await sync(shared, [["houses", house]], 2);
  await grant(["repairs"]);
  await sync(shared, create.slice(1), 3, 403);
  await sync(
    shared,
    [
      [
        "repairs",
        {
          uuid: id(),
          house_id: house.uuid,
          item: "锁",
          remark: "",
          cost_cents: 100,
          payer: "房东",
          repair_date: "2024-01-10",
        },
      ],
    ],
    3,
  );
  await grant(["lease"]);
  await sync(shared, create.slice(1), 4);
  await call(path, { ...m, role: "admin" }, a.access_token);
  await call(path, { ...m, account: "a@example.org" }, b.access_token, 403);
  await call(path, m, b.access_token, 400);
  const { members } = await call(path, {}, b.access_token);
  assert.equal(
    members.find((v) => v.account === "a@example.org").role,
    "owner",
  );
});
test("QQ、163、Gmail、Hotmail 均可接收邮件，响应不包含验证码", async () => {
  const { call, messages } = fixture();
  for (const domain of ["qq.com", "163.com", "gmail.com", "hotmail.com"]) {
    const account = "user@" + domain;
    const data = await call("send-code", { account, purpose: "register" });
    assert.deepEqual(data, { sent: true, retry_after: 60, expires_in: 300 });
    assert.equal(messages.at(-1).address, account);
    assert.match(messages.at(-1).code, /^\d{6}$/);
    await call("send-code", { account, purpose: "register" }, "", 429);
  }
});
test("只允许邮箱注册、发码和登录，登录验证码不可重复使用", async () => {
  const { call, DB, messages, register } = fixture();
  const password = "dummy-password",
    phone = "13800000000",
    account = "owner@example.org";
  for (const purpose of ["register", "login"]) {
    await call(
      "send-code",
      { purpose, account: phone, password, email: account },
      "",
      400,
    );
    await call(purpose, { account: phone, password, otp: "123456" }, "", 400);
  }
  assert.equal(messages.length, 0);
  const first = await register(account);
  DB.db.exec("UPDATE otp_requests SET created_at=created_at-61000");
  const login = { account, password, purpose: "login" };
  await call("send-code", { ...login, password: "incorrect" }, "", 401);
  await call("send-code", { ...login, email: "other@example.org" });
  assert.equal(messages.at(-1).address, account);
  const otp = messages.at(-1).code;
  const session = await call("login", { ...login, otp });
  assert.equal(session.account_id, first.account_id);
  assert.equal(session.username, "owner");
  await call("login", { ...login, otp }, "", 400);
});
test("旧账号迁移需原密码与新邮箱验证码，保留原账号和账本", async () => {
  const { register, call, messages, DB } = fixture();
  const previous = await register("previous@example.org");
  const legacy = "13800000000",
    account = "new@example.org",
    password = "dummy-password";
  DB.db
    .prepare("UPDATE users SET account=?,verification_email=NULL WHERE id=?")
    .run(legacy, previous.account_id);
  const data = { legacy, account, password };
  await call(
    "migrate-email-code",
    { ...data, password: "wrong-pass" },
    "",
    401,
  );
  await call("migrate-email-code", data);
  const otp = messages.at(-1).code;
  assert.equal(messages.at(-1).purpose, "migrate");
  await call(
    "migrate-email",
    { ...data, account: "other@example.org", otp },
    "",
    400,
  );
  assert.deepEqual(await call("migrate-email", { ...data, otp }), {
    migrated: true,
  });
  await call("books", {}, previous.access_token, 401);
  DB.db.exec("UPDATE otp_requests SET created_at=created_at-61000");
  await call("send-code", { account, password, purpose: "login" });
  const current = await call("login", {
    account,
    password,
    otp: messages.at(-1).code,
  });
  assert.equal(current.account_id, previous.account_id);
  assert.equal(current.books[0].id, previous.workspace_id);
});
test("错误五次、过期、跨账号和未配置发信均拒绝", async () => {
  const { call, DB, issue, env } = fixture();
  const account = "one@qq.com",
    password = "password123";
  const otp = await issue(account);
  await call("register", { account, password }, "", 400);
  await call("register", { account: "two@qq.com", password, otp }, "", 400);
  for (let i = 0; i < 5; i++)
    await call(
      "register",
      { account, password, otp: otp === "000000" ? "111111" : "000000" },
      "",
      400,
    );
  await call("register", { account, password, otp }, "", 400);
  DB.db.exec("UPDATE otp_requests SET created_at=created_at-61000");
  const next = await issue(account);
  DB.db.exec("UPDATE otp_requests SET expires_at=0");
  await call("register", { account, password, otp: next }, "", 400);
  delete env.deliver;
  await call("send-code", { account, purpose: "register" }, "", 503);
});
test("Resend 请求和失败处理", async (t) => {
  const { env, call } = fixture();
  delete env.deliver;
  env.RESEND_FROM = "test@example.org";
  env.RESEND_API_KEY = "test-only";
  let request;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    request = { url, body: JSON.parse(options.body) };
    return Response.json({ id: "accepted" });
  });
  await call("send-code", { account: "test@163.com", purpose: "register" });
  assert.equal(request.url, "https://api.resend.com/emails");
  assert.deepEqual(request.body.to, ["test@163.com"]);
  assert.match(request.body.text, /\d{6}/);
  globalThis.fetch.mock.mockImplementation(async () =>
    Response.json({ error: "fail" }, { status: 403 }),
  );
  await call(
    "send-code",
    { account: "test2@163.com", purpose: "register" },
    "",
    502,
  );
});

test("SMTP 配置使用加密连接，支持授权码及 OAuth2", async () => {
  const { smtpOptions } = await import("../scripts/smtp.js");
  for (const domain of ["qq.com", "163.com", "gmail.com", "hotmail.com"]) {
    const options = smtpOptions({
      SMTP_USER: "user@" + domain,
      SMTP_PASS: "test",
    });
    assert.equal(options.requireTLS, true);
    assert.equal(options.secure, domain !== "hotmail.com");
  }
  assert.equal(
    smtpOptions({ SMTP_USER: "user@hotmail.com", SMTP_ACCESS_TOKEN: "token" })
      .auth.type,
    "OAuth2",
  );
});

test("昵称只影响当前账号，刷新会话后保留，留空恢复默认名", async () => {
  const { register, call, sync } = fixture();
  const a = await register("first@example.org"),
    b = await register("second@example.org");
  const profile = {
    nickname: "  林间小屋  ",
    user_id: b.account_id,
    account: "second@example.org",
  };
  await call("profile", profile, "", 401);
  await call("profile", { nickname: "a".repeat(25) }, a.access_token, 400);
  const updated = await call("profile", profile, a.access_token);
  assert.equal(updated.email, "first@example.org");
  assert.equal(updated.username, "林间小屋");
  assert.equal((await sync(a)).username, "林间小屋");
  assert.equal((await sync(b)).username, "second");
  const fresh = await call("refresh", a);
  assert.equal(fresh.username, "林间小屋");
  assert.equal(fresh.books[0].id, a.workspace_id);
  const reset = await call("profile", { nickname: "" }, fresh.access_token);
  assert.equal(reset.username, "first");
});

test("账本名与昵称独立同步，只有所有者能改账本名称", async () => {
  const { accept, register, sync, call } = fixture();
  const owner = await register("owner@example.org"),
    guest = await register("guest@example.org");
  const shared = { ...guest, workspace_id: owner.workspace_id };
  const change = { renameId: owner.workspace_id, name: " 南巷公寓 " };
  const endpoint = owner.workspace_id + "/members";
  await call("profile", { nickname: "小院管家" }, owner.access_token);
  await call("profile", { nickname: "维修师傅" }, guest.access_token);
  await call(
    endpoint,
    { account: "guest@example.org", role: "member", status: 1 },
    owner.access_token,
  );
  await accept(guest);
  for (const role of ["member", "admin"]) {
    const { members } = await call(
      endpoint,
      { account: "guest@example.org", role, status: 1 },
      owner.access_token,
    );
    assert.equal(
      members.find((r) => r.user_id === guest.account_id).nickname,
      "维修师傅",
    );
    await call("books", change, guest.access_token, 403);
  }
  const before = await sync(shared);
  const sharedBook = before.books.find((w) => w.id === owner.workspace_id);
  assert.equal(sharedBook.ownerNickname, "小院管家");
  assert.equal(before.username, "维修师傅");
  assert.equal(sharedBook.name, "我的账本");
  await call("books", { ...change, name: "   " }, owner.access_token, 400);
  const result = await call("books", change, owner.access_token);
  assert.equal(result.books.length, 1);
  assert.equal(result.books[0].name, "南巷公寓");
  assert.equal(result.profile.username, "小院管家");
  await call("profile", { nickname: "新昵称" }, owner.access_token);
  const after = await sync(shared);
  const book = after.books.find((w) => w.id === owner.workspace_id);
  assert.equal(book.name, "南巷公寓");
  assert.equal(book.ownerNickname, "新昵称");
  assert.equal(after.rev, before.rev);
  assert.equal((await call("refresh", owner)).books[0].name, "南巷公寓");
});

test("已退租合同恢复后保持历史状态、同步及导出均保留标记", async () => {
  const { register, sync, accept, call } = fixture();
  const a = await register("restore-owner@example.org");
  const b = await register("restore-member@example.org");
  await sync(a, create);
  await sync(a, payment(contract, id(), "2024-02-01", 123), 1);
  const closed = (await sync(a)).db.contracts[0];
  assert.equal(closed.status, "closed");
  const changes = [["contracts", { ...closed, restored_from_trash: true }]];
  await call(a.workspace_id + "/members", {
    account: "restore-member@example.org", role: "member", status: 1,
    rights: ["trash", "checkout"],
  }, a.access_token);
  await accept(b);
  await sync({ ...b, workspace_id: a.workspace_id }, changes, 2, 403);
  await sync(a, changes, 2);
  const { db } = await sync(a);
  assert.equal(db.contracts[0].restored_from_trash, true);
  assert.equal(db.contracts[0].status, "closed");
  assert.equal(active(db).length, 0);
  assert.equal(db.rent_records.length, 1);
  assert.equal(propertyStats(db, "2024-02-01").vacant.length, 1);
  for (const csv of [false, true]) {
    const restored = decodeFile(a, encodeFile(a, db, csv, Date.now()));
    assert.equal(restored.find(([k]) => k === "contracts")[1].restored_from_trash, true);
  }
  await sync(a, [["contracts", { ...contract, restored_from_trash: true }]], 3, 400);
  await call(a.workspace_id + "/purge", {
    kind: "contracts", uuid: contract.uuid, cursor: 3
  }, a.access_token, 409);
});

test("永久删除拒绝在用记录及过时游标，并让旧客户端重新拉取", async () => {
  const { register, call, sync } = fixture();
  const a = await register("purge-owner@example.org");
  const purge = (cursor, status) => call(a.workspace_id + "/purge", {
    kind: "houses", uuid: house.uuid, cursor
  }, a.access_token, status);
  await sync(a, [["houses", house]]);
  await purge(1, 409);
  await sync(a, [["houses", { ...house, is_deleted: 1 }]], 1);
  await purge(1, 409);
  assert.equal((await purge(2, 200)).rev, 3);
  const result = await sync(a, null, 2);
  assert.equal(result.reset, true);
  assert.equal(result.db.houses.length, 0);
});

test("大容量整账本恢复分批保留全部记录及关联，且每批符合云端限制", async () => {
  const { register, sync } = fixture();
  const a = await register("bulk-owner@example.org");
  const source = Array.from({length: 85}, (_,i) => {
    const h = {...house, uuid: id(), name:"备份房源"+i};
    const t = {...create[1][1], uuid:id()};
    const c = {...contract, uuid:id(),house_id:h.uuid,tenant_id:t.uuid};
    return [["houses",h],["tenants",t],["contracts",c]];
  }).flat();
  const original = apply(empty(), source, 1);
  for (const csv of [false,true]) {
    const decoded = decodeFile(a, encodeFile(a, original, csv, 1));
    const plan = planImport(empty(), decoded, 2);
    assert.ok(plan.batches.length > 1);
    assert.ok(plan.batches.every(b => b.length <= 80 && new TextEncoder().encode(JSON.stringify(b)).length <= 80000));
    assert.equal(plan.db.houses.length,85);
    assert.equal(plan.db.contracts.length,85);
  }
  let cursor = 0;
  for (const b of planImport(empty(), source, 2).batches) {
    cursor = (await sync(a,b,cursor)).rev;
  }
  const downloaded=(await sync(a)).db;
  assert.equal(downloaded.houses.length,85);
  assert.equal(downloaded.tenants.length,85);
  assert.equal(downloaded.contracts.length,85);
  assert.equal(planImport(downloaded, source, 3).batches.length,0);
  assert.throws(() => planImport(downloaded,[["houses",{...downloaded.houses[0],is_deleted:1}]],4), /关联/);
  assert.equal(downloaded.houses[0].is_deleted,0);
});

test("分批恢复含已删除父记录的完整备份，并保留正常关联", () => {
  const h={...house,is_deleted:1};
  const t={...create[1][1],is_deleted:1};
  const c={...contract,is_deleted:1,status:"closed"};
  const rows=[["houses",h],["tenants",t],["contracts",c]];
  const filler=Array.from({length:82},(_,i)=>["houses",{...house,uuid:id(),name:"房"+i}]);
  const plan=planImport(empty(),[...rows,...filler],1);
  assert.equal(plan.db.houses.length,83);
  assert.equal(plan.db.contracts[0].is_deleted,1);
  assert.ok(plan.batches.length>1);
});

test("忘记密码：独立验证码、错误校验、撤销旧会话和设备、保留账本", async () => {
  const {call, issue, messages, DB, sync} = fixture();
  const account="reset@example.org", password="dummy-password", fresh="new-password-123";
  const a=await call("register",{account,password,otp:await issue(account),trust_device:true});
  a.workspace_id=a.books[0].id;
  await sync(a,[["houses",house]]);
  DB.db.exec("UPDATE otp_requests SET created_at=created_at-61000");
  const unknown=await call("reset-password-code",{account:"unknown@example.org"});
  assert.equal(messages.length,1);
  const known=await call("reset-password-code",{account});
  assert.deepEqual(known,unknown);
  assert.equal(messages.at(-1).purpose,"reset");
  const otp=messages.at(-1).code;
  await call("login",{account,password,otp}, "",400);
  await call("reset-password",{account,password:fresh,otp:otp==="000000"?"111111":"000000"},"",400);
  assert.deepEqual(await call("reset-password",{account,password:fresh,otp}),{reset:true});
  await call("reset-password",{account,password:fresh,otp},"",400);
  await call("profile",{},a.access_token,401);
  await call("refresh",{refresh_token:a.refresh_token},"",401);
  await call("login",{account,password,device_token:a.device_token},"",401);
  await call("login",{account,password:fresh,device_token:a.device_token},"",428);
  DB.db.exec("UPDATE otp_requests SET created_at=created_at-61000");
  await call("send-code",{account,password:fresh,purpose:"login"});
  const b=await call("login",{account,password:fresh,otp:messages.at(-1).code});
  assert.equal(b.account_id,a.account_id);
  assert.equal(b.books[0].id,a.workspace_id);
  assert.equal((await sync({...b,workspace_id:a.workspace_id})).db.houses[0].uuid,house.uuid);
});

test("登录失败限速按账号与来源保护，滚动窗口到期后可登录", async () => {
  const {call,issue,DB,env} = fixture();
  const account="limited@example.org", password="dummy-password";
  const a=await call("register",{account,password,otp:await issue(account),trust_device:true});
  const bad={account,password:"wrong-password",device_token:a.device_token};
  for(let i=0;i<5;i++) await call("login",bad,"",401);
  await call("login",bad,"",429);
  await call("send-code",{account,password,purpose:"login"},"",429);
  const response=await worker.fetch(new Request("https://example.org/api/login",{
    method:"POST",headers:{"CF-Connecting-IP":"192.0.2.10"},
    body:JSON.stringify({account,password,device_token:a.device_token,trust_device:true})
  }),env);
  assert.equal(response.status,200);
  DB.db.exec("UPDATE auth_attempts SET created_at=created_at-901000");
  const next=await call("login",{account,password,device_token:(await response.json()).device_token});
  assert.equal(next.account_id,a.account_id);
  await worker.scheduled({},env);
  assert.equal(DB.db.prepare("SELECT count(*) AS count FROM auth_attempts").get().count,0);
});

test("并发错误密码不能绕过限速，来源总额度也限制多账号尝试", async () => {
  const {env,DB} = fixture();
  const attempt = account => worker.fetch(new Request("https://example.org/api/login",{
    method:"POST",headers:{"CF-Connecting-IP":"192.0.2.15"},
    body:JSON.stringify({account,password:"wrong-password"})
  }),env).then(r=>r.status);
  const statuses=await Promise.all(Array.from({length:10},()=>attempt("missing@example.org")));
  assert.equal(statuses.filter(v=>v===401).length,5);
  assert.equal(statuses.filter(v=>v===429).length,5);
  for(let i=0;i<25;i++) assert.equal(await attempt("other"+i+"@example.org"),401);
  assert.equal(await attempt("last@example.org"),429);
  assert.equal(DB.db.prepare("SELECT count(*) AS count FROM auth_attempts").get().count,30);
});

test("多设备修改不同房源可安全合并，修改同一房源则比较并保留本机操作", async () => {
  const {register,sync}=fixture();
  const a=await register("concurrent@example.org");
  const other={...house,uuid:id(),name:"另一套"};
  await sync(a,[["houses",house],["houses",other]]);
  const baseline=(await sync(a)).db;
  const changes=[["houses",{...house,name:"本机修改"}]];
  const op={changes,base:operationBase(baseline,changes)};
  await sync(a,[["houses",{...other,name:"第二设备修改"}]],1);
  const remote=await sync(a);
  const book=a.books[0];
  const result=rebaseOperations(remote.db,[op],book,Date.now());
  assert.equal(result.ok,true);
  assert.equal(result.db.houses.find(r=>r.uuid===house.uuid).name,"本机修改");
  assert.equal(result.db.houses.find(r=>r.uuid===other.uuid).name,"第二设备修改");
  await sync(a,op.changes,remote.rev);
  const after=(await sync(a)).db;
  const next=[["houses",{...house,name:"待上传"}]];
  const conflict=rebaseOperations(after,[{changes:next,base:operationBase(baseline,next)}],book,Date.now());
  assert.equal(conflict.ok,false);
  assert.equal(conflict.details[0].local.name,"待上传");
  assert.equal(conflict.details[0].cloud.name,"本机修改");
  assert.equal(rebaseOperations(after,[{changes:next}],book,Date.now()).ok,false);
  assert.equal(after.houses.find(r=>r.uuid===house.uuid).name,"本机修改");
});

test("多操作队列顺序重放，遇到重复收租和权限撤销安全暂停", () => {
  const base=apply(empty(),create,1);
  const paymentRows=payment(contract,id(),"2024-01-31");
  const op={changes:paymentRows,base:operationBase(base,paymentRows)};
  const remote=apply(base,payment(contract,id(),"2024-01-31"),2);
  assert.equal(rebaseOperations(remote,[op],{role:"owner"},3).ok,false);
  assert.equal(rebaseOperations(base,[op],{role:"member",rights:[]},3).ok,false);
  const changes=[["houses",{...house,name:"一"}]];
  const one={changes,base:operationBase(base,changes)};
  const updated=apply(base,changes,2);
  const changes2=[["houses",{...house,name:"二"}]];
  const two={changes:changes2,base:operationBase(updated,changes2)};
  assert.equal(rebaseOperations(base,[one,two],{role:"owner"},3).db.houses[0].name,"二");
});

test("独立押金流水部分收取与退还、权限限制、统计和备份兼容", async () => {
  const {register,sync,call,accept}=fixture();
  const a=await register("deposit-owner@example.org"), b=await register("deposit-member@example.org");
  const c={...contract,deposit_cents:50000};
  await sync(a,[...create.slice(0,2),["contracts",c]]);
  const receive={uuid:id(),contract_id:c.uuid,kind:"receive",amount_cents:30000,paid_at:"2024-01-31",remark:"首笔"};
  const refund={uuid:id(),contract_id:c.uuid,kind:"refund",amount_cents:10000,paid_at:"2024-02-01",remark:"部分退还"};
  const member={account:"deposit-member@example.org",role:"member",status:1,rights:["collect"]};
  await call(a.workspace_id+"/members",member,a.access_token);
  await accept(b);
  const shared={...b,workspace_id:a.workspace_id};
  await sync(shared,[["deposit_records",receive]],1);
  await sync(shared,[["deposit_records",refund]],2,403);
  await sync(a,[["deposit_records",{...receive,uuid:id(),amount_cents:30000}]],2,400);
  await sync(a,[["deposit_records",{...refund,paid_at:"2024-01-01"}]],2,400);
  await sync(a,[["deposit_records",{...refund,amount_cents:40000}]],2,400);
  await sync(a,payment(c,id(),"2024-02-01",123),2);
  await call(a.workspace_id+"/members",{...member,rights:["checkout"]},a.access_token);
  await sync(shared,[["deposit_records",refund]],3);
  const {db}=await sync(a);
  assert.deepEqual(depositSummary(db,c.uuid),{received:30000,refunded:10000,deducted:0,balance:20000});
  const report=propertyStats(db,"2024-02-01",house.uuid);
  assert.equal(report.rent.all,123);
  assert.equal(report.deposit.receive.all,30000);
  assert.equal(report.deposit.refund.month,10000);
  assert.equal(report.vacant.length,1);
  await call(a.workspace_id+"/purge",{kind:"contracts",uuid:c.uuid,cursor:4},a.access_token,409);
  for(const csv of [false,true]) {
    const payload=encodeFile(a,db,csv,10);
    const changes=decodeFile(a,payload);
    assert.equal(changes.find(([k,r])=>k==="contracts"&&r.uuid===c.uuid)[1].deposit_cents,50000);
    // Editable CSV carries the agreed amount. The full JSON backup also carries the ledger.
    assert.equal(changes.filter(([k])=>k==="deposit_records").length,csv?0:2);
    const restored=planImport(csv?db:empty(),csv?decodeFile(a,payload,db):changes,11).db;
    assert.deepEqual(depositSummary(restored,c.uuid),depositSummary(db,c.uuid));
    assert.deepEqual(restored.deposit_records.map(r=>r.uuid).sort(),[receive.uuid,refund.uuid].sort());
  }
  const legacy={...db};delete legacy.deposit_records;
  const old=JSON.stringify({schema:1,account_id:a.account_id,workspace_id:a.workspace_id,time:1,db:legacy});
  assert.equal(decodeFile(a,old).filter(([k])=>k==="deposit_records").length,0);
  assert.equal(planImport(db,decodeFile(a,old),11).db.deposit_records.length,2);
});

test("生产健康检查及异常事件不含请求中的账号、密码、账本或地址", async () => {
  const {env,DB}=fixture();
  const events=[];
  env.observe=e=>events.push(e);
  const healthy=await worker.fetch(new Request("https://example.org/api/health"),env);
  assert.equal(healthy.status,200);
  assert.deepEqual(await healthy.json(),{ok:true});
  const request=new Request("https://example.org/api/"+id()+"/sync?private=secret",{
    method:"POST",headers:{Authorization:"Bearer secret-token","CF-Connecting-IP":"192.0.2.30"},
    body:JSON.stringify({account:"private@example.org",password:"secret-password"})
  });
  await worker.fetch(request,env);
  const eventText=JSON.stringify(events);
  for(const secret of ["private@example.org","secret-token","secret-password","192.0.2.30","private=secret"])
    assert.ok(!eventText.includes(secret));
  assert.equal(events.at(-1).route,"sync");
  assert.equal(events[0].request_id,healthy.headers.get("X-Request-ID"));
  DB.db.exec("DROP TABLE auth_attempts");
  const failed=await worker.fetch(new Request("https://example.org/api/health"),env);
  assert.equal(failed.status,503);
  assert.deepEqual(await failed.json(),{ok:false});
  assert.equal(events.at(-1).status,503);
});

test("房屋关联资料整体回收、恢复、永久删除：租客及其他房屋保留，禁止误删在租和未退押金", async () => {
  const {register,sync,call,accept,DB}=fixture();
  const owner=await register("trash-group@example.org"), guest=await register("trash-viewer@example.org");
  const c={...contract,deposit_cents:50000};
  const other={...house,uuid:id(),name:"保留房源"};
  const otherLease={...c,uuid:id(),house_id:other.uuid,status:"closed"};
  const repair={uuid:id(),house_id:house.uuid,repair_date:"2024-01-31",item:"门锁",cost_cents:3301,payer:"房东",remark:""};
  const earlier={...repair,uuid:id(),is_deleted:1};
  const otherRepair={...repair,uuid:id(),house_id:other.uuid};
  const receipt={uuid:id(),contract_id:c.uuid,kind:"receive",paid_at:"2024-01-31",amount_cents:50000,remark:""};
  const refund={...receipt,uuid:id(),kind:"refund",paid_at:"2024-02-01"};
  const trash=(mode,cursor,count,status=200,token=owner.access_token,kind="houses",uuid=house.uuid)=>
    call(owner.workspace_id+"/trash",{kind,uuid,mode,cursor,count},token,status);
  const purge=(cursor,count,includeRelated,status=200,token=owner.access_token)=>
    call(owner.workspace_id+"/purge",{kind:"houses",uuid:house.uuid,cursor,count,includeRelated},token,status);
  await sync(owner,[...create.slice(0,2),["contracts",c],["houses",other],["contracts",otherLease],["repairs",repair],["repairs",earlier],["repairs",otherRepair],["deposit_records",receipt]]);
  assert.match((await trash("archive",1,5,409)).error,/在租合同/);
  await sync(owner,payment(c,id(),"2024-02-01",123),1);
  assert.match((await trash("archive",2,5,409)).error,/未结清押金/);
  await sync(owner,[["deposit_records",refund]],2);
  await call(owner.workspace_id+"/members",{account:"trash-viewer@example.org",status:1,role:"member",rights:["trash","houses"]},owner.access_token);
  await accept(guest);
  await trash("archive",3,6,403,guest.access_token);
  await trash("archive",2,6,409);
  await trash("archive",3,5,409);
  await trash("archive",3,6);
  let snap=await sync(owner);
  assert.equal(snap.rev,4);
  assert.equal(snap.db.houses.find(r=>r.uuid===house.uuid).is_deleted,1);
  assert.equal(snap.db.contracts.find(r=>r.uuid===c.uuid).is_deleted,1);
  assert.equal(snap.db.rent_records[0].is_deleted,1);
  assert.ok(snap.db.deposit_records.every(r=>r.is_deleted===1));
  assert.equal(snap.db.repairs.find(r=>r.uuid===earlier.uuid).trash_group,undefined);
  assert.equal(snap.db.houses.find(r=>r.uuid===other.uuid).is_deleted,0);
  assert.equal(snap.db.contracts.find(r=>r.uuid===otherLease.uuid).is_deleted,0);
  assert.equal(snap.db.tenants[0].is_deleted,0);
  const marker=snap.db.houses.find(r=>r.uuid===house.uuid).trash_group;
  assert.ok(marker);
  assert.equal(decodeFile(owner,encodeFile(owner,snap.db,false,1)).find(([k,r])=>k==="houses"&&r.uuid===house.uuid)[1].trash_group,marker);
  await purge(4,7,false,409);
  await purge(4,7,true,403,guest.access_token);
  await trash("restore",4,1,409,owner.access_token,"contracts",c.uuid);
  await trash("restore",4,6);
  snap=await sync(owner);
  assert.equal(snap.rev,5);
  assert.equal(snap.db.contracts.find(r=>r.uuid===c.uuid).status,"closed");
  assert.equal(snap.db.contracts.find(r=>r.uuid===c.uuid).restored_from_trash,true);
  assert.equal(snap.db.rent_records[0].amount_cents,123);
  assert.deepEqual(depositSummary(snap.db,c.uuid),{received:50000,refunded:50000,deducted:0,balance:0});
  assert.equal(snap.db.repairs.find(r=>r.uuid===earlier.uuid).is_deleted,1);
  assert.equal(snap.db.houses.find(r=>r.uuid===house.uuid).trash_group,undefined);
  await trash("archive",5,6);
  await purge(6,6,true,409);
  await purge(5,7,true,409);
  await purge(6,7,true);
  snap=await sync(owner,null,6);
  assert.ok(snap.reset);
  assert.equal(snap.rev,7);
  assert.deepEqual(snap.db.houses.map(r=>r.uuid),[other.uuid]);
  assert.deepEqual(snap.db.contracts.map(r=>r.uuid),[otherLease.uuid]);
  assert.deepEqual(snap.db.repairs.map(r=>r.uuid),[otherRepair.uuid]);
  assert.equal(snap.db.rent_records.length,0);
  assert.equal(snap.db.deposit_records.length,0);
  assert.equal(snap.db.tenants.length,1);
  assert.deepEqual(DB.db.prepare("PRAGMA foreign_key_check").all(),[]);
});

test("旧回收站的退租合同必须先回收关联流水，批量 520 条原子恢复及永久删除", async()=>{
  const {register,sync,call,DB}=fixture();
  const owner=await register("trash-large@example.org");
  const c={...contract,status:"closed"};
  await sync(owner,[...create.slice(0,2),["contracts",c]]);
  const records=Array.from({length:520},()=>["rent_records",{
    uuid:id(),contract_id:c.uuid,period_start:"2024-01-31",period_end:"2024-01-31",paid_at:"2024-01-31",amount_cents:1,remark:""
  }]);
  let rev=1;
  for(let i=0;i<records.length;i+=80)rev=(await sync(owner,records.slice(i,i+80),rev)).rev;
  const change=(mode,count,status=200)=>call(owner.workspace_id+"/trash",{kind:"contracts",uuid:c.uuid,mode,cursor:rev,count},owner.access_token,status);
  const purge=(status)=>call(owner.workspace_id+"/purge",{kind:"contracts",uuid:c.uuid,cursor:rev,count:521,includeRelated:true},owner.access_token,status);
  assert.match((await purge(409)).error,/尚未移入/);
  await change("archive",520,409);
  rev=(await change("archive",521)).rev;
  assert.equal((await sync(owner)).db.rent_records.filter(r=>r.is_deleted).length,520);
  rev=(await change("restore",521)).rev;
  assert.equal((await sync(owner)).db.rent_records.filter(r=>!r.is_deleted).length,520);
  rev=(await change("archive",521)).rev;
  await purge(200);
  assert.equal((await sync(owner)).db.rent_records.length,0);
  assert.equal((await sync(owner)).db.houses.length,1);
  assert.deepEqual(DB.db.prepare("PRAGMA foreign_key_check").all(),[]);
});

test("默认显示名、改名、改昵称和并发同名校验，保留旧同名记录", async()=>{
  const {register,call,DB}=fixture(),a=await register("lee@example.org");
  const books=(payload,status=200)=>call("books",payload,a.access_token,status);
  await books({name:" LEE的房源 "},409);
  const {createdId}=await books({name:"北楼"});
  await books({renameId:createdId,name:"lee的房源"},409);
  await books({name:"阿林的房源"});
  await call("profile",{nickname:"阿林"},a.access_token,409);
  const attempts=await Promise.allSettled([books({name:"西苑"}),books({name:"西苑"})]);
  assert.equal(attempts.filter(x=>x.status==="fulfilled").length,1);
  assert.equal((await books({})).books.filter(x=>x.name==="西苑").length,1);
  DB.db.prepare("UPDATE workspaces SET name=? WHERE id=?").run("lee的房源",createdId);
  await books({action:"archive",bookId:createdId});
  await books({action:"restore",bookId:createdId},409);
  await books({renameId:a.workspace_id,name:"东院"});
  await books({action:"restore",bookId:createdId});
});
test("整物业回收站：最后物业、越权、有效合约、未清押金、恢复与30天清理",async()=>{
  const {register,call,DB,sync,env}=fixture(),a=await register("home@example.org"),other=await register("other@example.org");
  const bookId=a.workspace_id;
  const manage=(action,status=200,actor=a)=>call("books",{action,bookId},actor.access_token,status);
  await manage("archive",409);
  await call("books",{name:"备用"},a.access_token);
  await manage("archive",403,other);
  await manage("leave",403);
  await sync(a,create);
  assert.match((await manage("archive",409)).error,/合约/);
  const db=DB.db;
  db.prepare("UPDATE contracts SET data=json_set(data,'$.status','closed') WHERE workspace_id=?").run(bookId);
  db.prepare("INSERT INTO deposit_records(workspace_id,uuid,rev,data) VALUES(?,?,1,?)").run(bookId,id(),JSON.stringify({kind:"receive",contract_id:contract.uuid,amount_cents:350,is_deleted:0}));
  assert.match((await manage("archive",409)).error,/押金/);
  db.prepare("INSERT INTO deposit_records(workspace_id,uuid,rev,data) VALUES(?,?,1,?)").run(bookId,id(),JSON.stringify({kind:"refund",contract_id:contract.uuid,amount_cents:350,is_deleted:0}));
  const archived=await manage("archive");
  assert.equal(archived.books.length,1);
  assert.equal(archived.recycled[0].id,bookId);
  await sync(a,null,0,403);
  await manage("restore",403,other);
  await worker.scheduled({},env);
  await manage("restore");
  assert.equal((await sync(a)).db.houses[0].uuid,house.uuid);
  await manage("archive");
  db.prepare("UPDATE workspace_members SET updated_at=? WHERE workspace_id=?").run(Date.now()-31*86400000,bookId);
  await manage("restore",410);
  await worker.scheduled({},env);
  assert.equal(db.prepare("SELECT id FROM workspaces WHERE id=?").get(bookId),undefined);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM workspaces").get().n,2);
  assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
});
test("成员移除与主动退出撤权，恢复不启用已停用成员，允许重新邀请",async()=>{
  const {register,call,accept,sync,DB}=fixture(),a=await register("host@example.org"),b=await register("member@example.org"),c=await register("boss@example.org");
  const bookId=a.workspace_id,shared={...b,workspace_id:bookId};
  const members=(payload,actor=a,status=200)=>call(bookId+"/members",payload,actor.access_token,status);
  const invite=async(user,role)=>{await members({account:user.email,role,status:1});await accept(user)};
  await invite(b,"member");await invite(c,"admin");
  await members({removeId:b.account_id},c,403);
  await members({removeId:a.account_id},a,403);
  await call("books",{name:"备用"},a.access_token);
  await members({account:b.email,role:"member",status:0});
  await call("books",{action:"archive",bookId},a.access_token);
  await members({},c,403);
  await call("books",{action:"restore",bookId},a.access_token);
  await sync(shared,null,0,403);
  await members({},c);
  await members({account:b.email,role:"member",status:1});
  await sync(shared);
  await members({removeId:b.account_id});
  await sync(shared,null,0,403);
  assert.equal((await members({})).members.length,2);
  await members({account:b.email,role:"member",status:1},a,429);
  DB.db.prepare("UPDATE invitations SET created_at=created_at-61000 WHERE email=?").run(b.email);
  await invite(b,"member");
  await sync(shared);
  await call("books",{action:"leave",bookId},b.access_token);
  await sync(shared,null,0,403);
  assert.equal(DB.db.prepare("SELECT count(*) n FROM users").get().n,3);
});

test("物业删除确认时资料变化会拦截，数据库故障不撤回邀请或留下半删除",async()=>{
  const {register,call,DB,sync}=fixture(),a=await register("audit@example.org"),bookId=a.workspace_id;
  const books=(body,status=200)=>call("books",body,a.access_token,status);
  const list=await books({name:"保留"});
  const details=list.ownedDetails.find(d=>d.id===bookId);
  await sync(a,[["houses",house]]);
  const action={action:"archive",bookId};
  assert.match((await books({...action,expectedRev:details.rev,expectedName:details.name},409)).error,/已变化/);
  await call(bookId+"/members",{account:"yet@example.org",role:"member",status:1},a.access_token);
  const db=DB.db;
  db.exec("CREATE TRIGGER simulated_failure BEFORE UPDATE ON workspace_members WHEN NEW.status=2 BEGIN SELECT RAISE(ABORT,'SQLITE failure'); END");
  await books(action,500);
  assert.equal((await books({})).recycled.length,0);
  assert.equal((await sync(a)).db.houses.length,1);
  assert.equal((await call(bookId+"/members",{},a.access_token)).pending.length,1);
  db.exec("DROP TRIGGER simulated_failure");
  await books(action);
  await books({action:"restore",bookId});
  assert.equal((await call(bookId+"/members",{},a.access_token)).pending.length,0);
});
