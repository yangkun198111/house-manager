import { configured, deliver } from "./delivery.js";
import { digest, generate } from "./otp.js";
import { permissionSummary } from "../../packages/domain/index.js";

function ensure(ok, status, message) {
  if (!ok) throw Object.assign(Error(message), { status });
}
const manager =
  "SELECT 1 FROM workspace_members WHERE workspace_id=? AND user_id=? AND status=1 AND role IN ('owner','admin')";
const liveInvite = `i.status='pending' AND i.expires_at>? AND i.attempts<5
 AND EXISTS(SELECT 1 FROM workspace_members m WHERE m.workspace_id=i.workspace_id AND m.user_id=i.inviter_id AND m.status=1 AND m.role IN ('owner','admin'))`;
export function inbox(sql, email, now) {
  return sql(
    `SELECT i.id,i.role,i.rights,i.expires_at,w.name,owner.nickname ownerNickname,
   u.account inviter,u.nickname inviterName FROM invitations i
   JOIN workspaces w ON w.id=i.workspace_id JOIN users owner ON owner.id=w.owner_id
   JOIN users u ON u.id=i.inviter_id AND u.status=1
   WHERE i.email=? AND ${liveInvite} ORDER BY i.created_at DESC`,
    email,
    now,
  );
}
export async function invite(env, sql, w, session, email, role, rights, now) {
  ensure(configured(env), 503, "请先配置邀请邮件服务");
  const u = session.user_id,
    code = generate(),
    id = crypto.randomUUID();
  const proof = await digest(env, ["invite", id, email, code]);
  const expires = now + 604800000;
  await sql(
    "UPDATE invitations SET status='expired',proof=NULL WHERE workspace_id=? AND email=? AND status IN ('sending','pending') AND (expires_at<=? OR (status='sending' AND created_at<?))",
    w,
    email,
    now,
    now - 120000,
  ).run();
  const reserved = await sql(
    `INSERT INTO invitations(id,workspace_id,inviter_id,email,role,rights,proof,status,created_at,expires_at)
 SELECT ?,?,?,?,?,?,?,'sending',?,? WHERE EXISTS(${manager})
 AND NOT EXISTS(SELECT 1 FROM workspace_members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND u.account=?)
 AND NOT EXISTS(SELECT 1 FROM invitations WHERE workspace_id=? AND email=? AND status IN ('sending','pending'))
 AND NOT EXISTS(SELECT 1 FROM invitations WHERE email=? AND created_at>?)
 AND (SELECT count(*) FROM invitations WHERE inviter_id=? AND created_at>?)<30
 AND (SELECT count(*) FROM invitations WHERE email=? AND created_at>?)<10 RETURNING id`,
    id,
    w,
    u,
    email,
    role,
    rights,
    proof,
    now,
    expires,
    w,
    u,
    w,
    email,
    w,
    email,
    email,
    now - 60000,
    u,
    now - 3600000,
    email,
    now - 86400000,
  ).first();
  ensure(reserved, 429, "已有待确认邀请或发送过于频繁，请稍后重试");
  try {
    await deliver(env, email, "invite", {
      code,
      inviter: session.account,
      permissions: permissionSummary({ role, rights }),
    });
  } catch {
    await sql(
      "UPDATE invitations SET status='failed',proof=NULL WHERE id=? AND status='sending'",
      id,
    ).run();
    ensure(false, 502, "邀请邮件未发送成功，未添加成员，请稍后重试");
  }
  const sent = await sql(
    "UPDATE invitations SET status='pending' WHERE id=? AND status='sending' RETURNING id",
    id,
  ).first();
  ensure(sent, 409, "邀请已失效");
}
export async function respond(env, sql, session, b, now) {
  const email = session.account,
    u = session.user_id;
  if (!b.action) return;
  ensure(
    typeof b.id === "string" && ["accept", "decline"].includes(b.action),
    400,
    "邀请操作无效",
  );
  if (b.action === "decline") {
    const rejected = await sql(
      "UPDATE invitations SET status='declined',proof=NULL WHERE id=? AND email=? AND status='pending' AND expires_at>? RETURNING id",
      b.id,
      email,
      now,
    ).first();
    ensure(rejected, 409, "邀请已失效");
    return;
  }
  ensure(
    typeof b.code === "string" && /^\d{6}$/.test(b.code),
    400,
    "请输入邮件中的 6 位邀请确认码",
  );
  const proof = await digest(env, ["invite", b.id, email, b.code]);
  const invalid = await sql(
    `UPDATE invitations SET attempts=attempts+1,
 status=CASE WHEN attempts>=4 THEN 'expired' ELSE status END,
 proof=CASE WHEN attempts>=4 THEN NULL ELSE proof END
 WHERE id=? AND email=? AND status='pending' AND expires_at>? AND proof!=? RETURNING id`,
    b.id,
    email,
    now,
    proof,
  ).first();
  ensure(!invalid, 400, "邀请确认码错误，连续输错 5 次将失效");
  // Bind only from the immutable invitation. Recheck inviter authority inside the transaction.
  const result = await env.DB.batch([
    sql(
      `INSERT INTO workspace_members(workspace_id,user_id,role,status,updated_at,rights)
 SELECT i.workspace_id,?,i.role,1,?,i.rights FROM invitations i
 JOIN users recipient ON recipient.id=? AND recipient.account=i.email AND recipient.status=1
 JOIN users sender ON sender.id=i.inviter_id AND sender.status=1
 WHERE i.id=? AND i.email=? AND i.proof=? AND ${liveInvite}
 AND NOT EXISTS(SELECT 1 FROM workspace_members m WHERE m.workspace_id=i.workspace_id AND m.user_id=?)
 RETURNING workspace_id`,
      u,
      now,
      u,
      b.id,
      email,
      proof,
      now,
      u,
    ),
    sql(
      "UPDATE invitations SET status='accepted',proof=NULL WHERE id=? AND email=? AND status='pending' AND changes()=1",
      b.id,
      email,
    ),
  ]);
  ensure(
    result[0].results.length === 1,
    409,
    "邀请已处理、已失效或不属于此账号",
  );
}
