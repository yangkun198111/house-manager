import { configured, deliver, validEmail, hmac } from "./delivery.js";
const fail = (status, message) => {
  throw Object.assign(Error(message), { status });
};
const invalid = () => fail(400, "验证码错误或已失效，请重新获取或核对后输入");
export function generate() {
  const a = new Uint32Array(1);
  do {
    crypto.getRandomValues(a);
  } while (a[0] >= 4294000000);
  return String(a[0] % 1000000).padStart(6, "0");
}
export async function digest(env, values) {
  if (typeof env.OTP_SECRET !== "string" || env.OTP_SECRET.length < 32)
    fail(503, "验证码服务尚未配置");
  const bytes = await hmac(
    new TextEncoder().encode(env.OTP_SECRET),
    JSON.stringify(values),
  );
  return Array.from(new Uint8Array(bytes), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
}
export async function sendCode(env, sql, account, address, purpose, ip, deliverCode = true) {
  if (
    !validEmail(address) ||
    !["login", "register", "migrate", "reset"].includes(purpose)
  )
    fail(400, "请填写有效邮箱");
  if (!configured(env)) fail(503, "邮件验证码服务尚未配置");
  const target = await digest(env, ["destination", address]);
  const source = await digest(env, ["ip", ip]);
  const key = await digest(env, ["account", account, address, purpose]);
  const code = generate(),
    id = crypto.randomUUID(),
    now = Date.now();
  const proof = await digest(env, [id, key, code]);
  // Reserve quota and cooldown in one SQLite statement, including in-flight sends.
  const reservation = await sql(
    `INSERT INTO otp_requests(id,target,source,account_key,created_at,expires_at)
 SELECT ?,?,?,?,?,? WHERE
 NOT EXISTS (SELECT 1 FROM otp_requests WHERE target=? AND created_at>?)
 AND (SELECT COUNT(*) FROM otp_requests WHERE target=? AND created_at>?)<10
 AND (SELECT COUNT(*) FROM otp_requests WHERE source=? AND created_at>?)<30
 RETURNING id`,
    id,
    target,
    source,
    key,
    now,
    now + 300000,
    target,
    now - 60000,
    target,
    now - 86400000,
    source,
    now - 3600000,
  ).first();
  if (!reservation) fail(429, "发送过于频繁，请稍后再试");
  const accepted = { sent: true, retry_after: 60, expires_in: 300 };
  // Reserve the same quota even for an unknown password-reset address.
  // Return the same response without sending mail or creating a valid proof.
  if (!deliverCode) return accepted;
  try {
    await deliver(env, address, purpose, code);
  } catch {
    if (purpose === "reset") return accepted;
    fail(502, "验证码发送失败，请稍后重试或联系管理员");
  }
  // Only the latest successfully accepted request for this address remains valid.
  await env.DB.batch([
    sql(
      "UPDATE otp_requests SET proof=NULL WHERE target=? AND created_at<?",
      target,
      now,
    ),
    sql("UPDATE otp_requests SET proof=? WHERE id=?", proof, id),
  ]);
  return accepted;
}
export async function verifyCode(env, sql, account, address, purpose, code) {
  if (!code) fail(400, "请刷新登录或注册页面，发送并填写邮箱验证码");
  if (typeof code !== "string" || !/^\d{6}$/.test(code)) invalid();
  const key = await digest(env, ["account", account, address, purpose]);
  const row = await sql(
    "SELECT id FROM otp_requests WHERE account_key=? AND proof IS NOT NULL ORDER BY created_at DESC LIMIT 1",
    key,
  ).first();
  if (!row) invalid();
  const proof = await digest(env, [row.id, key, code]);
  // A single conditional update consumes a match, or charges one failed guess.
  const result = await sql(
    `UPDATE otp_requests SET
  used=CASE WHEN proof=? THEN 1 ELSE 0 END,
  attempts=attempts+1,
  proof=CASE WHEN proof=? OR attempts>=4 THEN NULL ELSE proof END
  WHERE id=? AND account_key=? AND used=0 AND attempts<5 AND expires_at>? AND proof IS NOT NULL
  RETURNING used`,
    proof,
    proof,
    row.id,
    key,
    Date.now(),
  ).first();
  if (result?.used !== 1) invalid();
}
