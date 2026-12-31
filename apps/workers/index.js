import { changeBook, expireBooks, nameGuard, recycled, removeMember } from "./books.js";
import { tableIndex } from "../../packages/contracts/slots.js";
import { invite, inbox, respond } from "./invites.js";
import { validEmail } from "./delivery.js";
import { sendCode, verifyCode, digest } from "./otp.js";
import {
  types,
  auditCommand,
  allows,
  linkedRecords,
  inTrash,
  trashChanges,
  apply,
  canManage,
  check,
  permissionKeys,
  rightsFor,
} from "../../packages/domain/index.js";
import { clean, mayWrite } from "../../packages/contracts/index.js";

const id = () => crypto.randomUUID();
const bytes = (s) => new TextEncoder().encode(s);
const hex = (b) =>
  Array.from(new Uint8Array(b), (v) => v.toString(16).padStart(2, "0")).join(
    "",
  );
const hash = async (s) => hex(await crypto.subtle.digest("SHA-256", bytes(s)));
async function derive(password, salt) {
  const key = await crypto.subtle.importKey(
    "raw",
    bytes(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  return hex(
    await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        salt: bytes(salt),
        iterations: 100000,
        hash: "SHA-256",
      },
      key,
      256,
    ),
  );
}
// Reserve a password attempt before doing CPU-intensive derivation.
async function checkPassword(env, sql, request, account, user, password) {
  const target = await digest(env, ["auth-target", account]);
  const source = await digest(env, ["auth-source", request.headers.get("CF-Connecting-IP") || "local"]);
  const key = id(), now = Date.now(), windowStart=now-900000;
  const reserved = await sql(
    `INSERT INTO auth_attempts(id,target,source,created_at)
     SELECT ?,?,?,? WHERE
       (SELECT COUNT(*) FROM auth_attempts WHERE target=? AND source=? AND created_at>?) < 5
       AND (SELECT COUNT(*) FROM auth_attempts WHERE source=? AND created_at>?) < 30
       AND (SELECT COUNT(*) FROM auth_attempts WHERE target=? AND created_at>?) < 20
     RETURNING id`,
    key,target,source,now,target,source,windowStart,source,windowStart,target,windowStart
  ).first();
  requireThat(reserved, 429, "密码尝试过于频繁，请稍后再试");
  const result = await derive(password, user?.salt || id());
  const ok = !!(user?.status && user.password_hash === result);
  // Release successful reservations; failed attempts remain for the rolling
  // window. Do not remove other in-flight requests.
  if (ok) await sql("DELETE FROM auth_attempts WHERE id=?", key).run();
  return ok;
}
function requireThat(ok, status, message) {
  if (!ok) throw Object.assign(new Error(message), { status });
}
const auth = (ok) => requireThat(ok, 401, "请重新登录");
const permit = (ok) => requireThat(ok, 403, "物业权限已失效");
const conflict = () => requireThat(false, 409, "版本冲突，请核对云端数据");
function accountProfile({ account, nickname }) {
  const email = account.includes("@") ? account : "";
  return {
    email,
    nickname: nickname || "",
    username: nickname || email.split("@")[0] || "旧账号",
  };
}
const selectBooks = `SELECT w.id,w.name,m.role,m.rights,owner.nickname AS ownerNickname
  FROM workspaces w JOIN workspace_members m ON w.id=m.workspace_id
  JOIN users owner ON owner.id=w.owner_id
  WHERE m.user_id=? AND m.status=1 ORDER BY w.created_at,w.id`;
async function route(request, env) {
  const now = Date.now(),
    path = new URL(request.url).pathname;
  const sql = (q, ...args) =>
    args.length ? env.DB.prepare(q).bind(...args) : env.DB.prepare(q);
  const guard = (expr, ...args) =>
    sql("INSERT INTO guards VALUES((" + expr + "))", ...args);
  const clear = sql("DELETE FROM guards");
  const reader = request.body?.getReader(),
    decoder = new TextDecoder();
  let raw = "",
    length = 0;
  if (reader)
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      requireThat(length <= 90000, 413, "操作过大，请拆分");
      raw += decoder.decode(value, { stream: true });
    }
  const b = JSON.parse(raw + decoder.decode() || "{}");
  const account = String(b.account || "")
    .trim()
    .toLowerCase();
  // Legacy conversion is separate from sign-in and never issues a session.
  if (path === "/api/migrate-email-code" || path === "/api/migrate-email") {
    const legacy = String(b.legacy || "").trim();
    requireThat(
      /^\+?\d{7,15}$/.test(legacy) &&
        validEmail(account) &&
        typeof b.password === "string" &&
        b.password.length >= 8 &&
        b.password.length <= 128,
      400,
      "请填写原账号、原密码和有效邮箱",
    );
    const user = await sql(
      "SELECT * FROM users WHERE account=? AND status=1",
      legacy,
    ).first();
    const ok = await checkPassword(env, sql, request, legacy, user, b.password);
    requireThat(
      ok,
      401,
      "原账号或密码不正确",
    );
    requireThat(
      !user.verification_email || user.verification_email === account,
      400,
      "请使用此前绑定的邮箱",
    );
    requireThat(
      !(await sql("SELECT 1 FROM users WHERE account=?", account).first()),
      409,
      "邮箱已注册，请勿合并不同账号",
    );
    if (path.endsWith("-code"))
      return sendCode(
        env,
        sql,
        user.id,
        account,
        "migrate",
        request.headers.get("CF-Connecting-IP") || "local",
      );
    await verifyCode(env, sql, user.id, account, "migrate", b.otp);
    await env.DB.batch([
      guard(
        "EXISTS(SELECT 1 FROM users WHERE id=? AND account=? AND status=1 AND (verification_email IS NULL OR verification_email=?))",
        user.id,
        legacy,
        account,
      ),
      clear,
      sql(
        "UPDATE users SET account=?,verification_email=? WHERE id=?",
        account,
        account,
        user.id,
      ),
      sql("DELETE FROM sessions WHERE user_id=?", user.id),
      sql("DELETE FROM trusted_devices WHERE user_id=?", user.id),
    ]);
    return { migrated: true };
  }
  const verificationEmail = async (purpose) => {
    requireThat(validEmail(account), 400, "请填写有效邮箱");
    const login = purpose === "login";
    requireThat(login || purpose === "register", 400, "无效的验证码用途");
    const user = await sql(
      "SELECT * FROM users WHERE account=?",
      account,
    ).first();
    if (login) {
      requireThat(
        typeof b.password === "string" &&
          b.password.length >= 8 &&
          b.password.length <= 128,
        400,
        "请先填写密码",
      );
      const ok = await checkPassword(env, sql, request, account, user, b.password);
      requireThat(
        ok,
        401,
        "账号或密码不正确",
      );
    } else {
      requireThat(
        !env.REGISTRATION_CODE || b.code === env.REGISTRATION_CODE,
        400,
        "邀请码错误",
      );
      requireThat(!user, 400, "账号已注册");
    }
    return { address: account, user };
  };
  if (path === "/api/send-code") {
    const { address } = await verificationEmail(b.purpose);
    return sendCode(
      env,
      sql,
      account,
      address,
      b.purpose,
      request.headers.get("CF-Connecting-IP") || "local",
    );
  }
  // Password recovery is a separate purpose and cannot use a login,
  // registration or invitation code. Existing login mail is unchanged.
  if (path === "/api/reset-password-code" || path === "/api/reset-password") {
    requireThat(validEmail(account), 400, "请填写有效邮箱");
    const user = await sql("SELECT * FROM users WHERE account=? AND status=1", account).first();
    if (path.endsWith("-code")) {
      return sendCode(env, sql, account, account, "reset",
        request.headers.get("CF-Connecting-IP") || "local", !!user);
    }
    requireThat(typeof b.password === "string" && b.password.length >= 8 && b.password.length <= 128,
      400, "请输入 8–128 位新密码");
    await verifyCode(env, sql, account, account, "reset", b.otp);
    requireThat(user, 400, "验证码错误或已失效，请重新获取或核对后输入");
    const salt = id(), passwordHash = await derive(b.password, salt);
    const target = await digest(env, ["destination", account]);
    await env.DB.batch([
      guard("EXISTS(SELECT 1 FROM users WHERE id=? AND status=1 AND password_hash=?)", user.id, user.password_hash),
      clear,
      sql("UPDATE users SET salt=?,password_hash=? WHERE id=?", salt, passwordHash, user.id),
      sql("DELETE FROM sessions WHERE user_id=?", user.id),
      sql("DELETE FROM trusted_devices WHERE user_id=?", user.id),
      sql("UPDATE otp_requests SET proof=NULL WHERE target=?", target)
    ]);
    return { reset: true };
  }
  const access = await hash(
    request.headers.get("Authorization")?.replace(/^Bearer /, "") || "",
  );
  const session = await sql(
    "SELECT user_id,users.account,users.nickname FROM sessions JOIN users ON users.id=user_id WHERE access=? AND expires>? AND users.status=1",
    access,
    now,
  ).first();
  if (["/api/register", "/api/login", "/api/refresh"].includes(path)) {
    let uid,
      steps = [];
    if (path === "/api/refresh") {
      const token = await hash(String(b.refresh_token));
      const old = await sql(
        "SELECT user_id FROM sessions JOIN users ON users.id=user_id WHERE refresh=? AND renew_until>? AND users.status=1",
        token,
        now,
      ).first();
      auth(old);
      uid = old.user_id;
      steps.push(
        guard("EXISTS(SELECT 1 FROM sessions WHERE refresh=?)", token),
        clear,
        sql("DELETE FROM sessions WHERE refresh=?", token),
      );
    } else {
      check(
        validEmail(account) &&
          typeof b.password === "string" &&
          b.password.length >= 8 &&
          b.password.length <= 128,
        "请输入邮箱及 8–128 位密码",
      );
      const { address, user } = await verificationEmail(path.slice(5));
      if (
        path === "/api/login" &&
        !b.otp &&
        typeof b.device_token === "string" &&
        b.device_token
      ) {
        const token = await hash(b.device_token);
        const condition =
          "EXISTS(SELECT 1 FROM trusted_devices WHERE user_id=? AND token_hash=?)";
        requireThat(
          (await sql("SELECT " + condition + " AS ok", user.id, token).first())
            .ok,
          428,
          "设备授权已失效，请重新验证邮箱",
        );
        steps.push(
          guard(condition, user.id, token),
          clear,
          sql("DELETE FROM trusted_devices WHERE token_hash=?", token),
        );
      } else {
        await verifyCode(env, sql, account, address, path.slice(5), b.otp);
      }
      if (path === "/api/register") {
        uid = id();
        const w = id(),
          salt = id();
        steps.push(
          sql(
            "INSERT INTO users(id,account,password_hash,salt,status,created_at,verification_email) VALUES(?,?,?,?,1,?,?)",
            uid,
            account,
            await derive(b.password, salt),
            salt,
            now,
            address,
          ),
          sql(
            "INSERT INTO workspaces(id,name,owner_id,created_at) VALUES(?,?,?,?)",
            w,
            "我的账本",
            uid,
            now,
          ),
          sql(
            "INSERT INTO workspace_members(workspace_id,user_id,role,status,updated_at) VALUES(?,?,?,1,?)",
            w,
            uid,
            "owner",
            now,
          ),
        );
      } else {
        uid = user.id;
        // Close the race between a successful password check and password reset.
        steps.push(guard("EXISTS(SELECT 1 FROM users WHERE id=? AND status=1 AND password_hash=?)", uid, user.password_hash), clear);
      }
    }
    let device_token;
    if (path !== "/api/refresh" && b.trust_device === true) {
      device_token = id() + id();
      steps.push(
        sql(
          "INSERT INTO trusted_devices(token_hash,user_id,created_at) VALUES(?,?,?)",
          await hash(device_token),
          uid,
          now,
        ),
      );
    }
    const access_token = id() + id(),
      refresh_token = id() + id();
    steps.push(
      sql(
        "INSERT INTO sessions VALUES(?,?,?,?,?)",
        await hash(access_token),
        await hash(refresh_token),
        uid,
        now + 900000,
        now + 2592000000,
      ),
      sql("SELECT account,nickname FROM users WHERE id=?", uid),
      sql(selectBooks, uid),
    );
    const results = await env.DB.batch(steps);
    return {
      access_token,
      refresh_token,
      device_token,
      account_id: uid,
      ...accountProfile(results.at(-2).results[0]),
      books: results.at(-1).results,
    };
  }
  auth(session);
  const u = session.user_id;
  const ctx={env,sql,guard,clear,u,now,...accountProfile(session)};
  if (path === "/api/forget-device") {
    await sql(
      "DELETE FROM trusted_devices WHERE user_id=? AND token_hash=?",
      u,
      await hash(String(b.device_token)),
    ).run();
    return {};
  }
  if (path === "/api/invitations") {
    await respond(env, sql, session, b, now);
    return {
      invitations: (await inbox(sql, session.account, now).all()).results,
      books: (await sql(selectBooks, u).all()).results,
    };
  }
  if (path === "/api/profile") {
    requireThat(typeof b.nickname === "string", 400, "请填写昵称");
    const nickname = b.nickname.trim();
    requireThat(
      nickname.length <= 24 &&
        !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(nickname),
      400,
      "昵称最多 24 个字符，不能包含控制字符",
    );
    const next=accountProfile({...session,nickname});
    const profileUpdate=await env.DB.batch([
      ...await nameGuard(ctx,"我的账本","",next.username),
      sql("UPDATE users SET nickname=? WHERE id=? AND status=1 RETURNING account,nickname",nickname,u)
    ]);
    const profile=profileUpdate.at(-1).results[0];
    auth(profile);
    return accountProfile(profile);
  }
  if (path === "/api/logout") {
    await sql("DELETE FROM sessions WHERE access=?", access).run();
    return {};
  }
  if (path === "/api/books") {
    let createdId;
    if (b.action!==undefined) {
      await changeBook(ctx,b);
    } else if (b.renameId !== undefined || b.name !== undefined) {
      const name = typeof b.name === "string" ? b.name.trim() : "";
      requireThat(
        name.length > 0 &&
          name.length <= 40 &&
          !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(name),
        400,
        "请填写 1–40 个字符的物业名",
      );
      if (b.renameId !== undefined) {
        requireThat(typeof b.renameId === "string", 400, "请选择物业");
        permit(await sql("SELECT 1 FROM workspaces WHERE id=? AND owner_id=?",b.renameId,u).first());
        const updated = await env.DB.batch([...await nameGuard(ctx,name,b.renameId),sql(
          `UPDATE workspaces SET name=? WHERE id=? AND owner_id=?
          AND EXISTS(SELECT 1 FROM workspace_members WHERE workspace_id=workspaces.id
          AND user_id=? AND role='owner' AND status=1) RETURNING id`,
          name,
          b.renameId,
          u,
          u,
        )]);
        requireThat(updated.at(-1).results.length, 403, "只有物业所有者可以改名");
      } else {
        const w = id();
        await env.DB.batch([
          ...await nameGuard(ctx,name),
          sql(
            "INSERT INTO workspaces(id,name,owner_id,created_at) VALUES(?,?,?,?)",
            w,
            name,
            u,
            now,
          ),
          sql(
            "INSERT INTO workspace_members(workspace_id,user_id,role,status,updated_at) VALUES(?,?,?,1,?)",
            w,
            u,
            "owner",
            now,
          ),
        ]);
        createdId = w;
      }
    }
    return {
      books: (await sql(selectBooks, u).all()).results,
      profile: accountProfile(session),
      createdId,
      ownedDetails:(await sql(`SELECT w.id,w.rev,w.name,
        (SELECT count(*) FROM houses h WHERE h.workspace_id=w.id AND h.is_deleted=0) AS houses
        FROM workspaces w JOIN workspace_members m ON m.workspace_id=w.id AND m.user_id=w.owner_id
        WHERE w.owner_id=? AND m.status=1`,u).all()).results,
      recycled:(await recycled(sql,u,now)).results,
      applied:b.action,
    };
  }
  const match = path.match(/^\/api\/([\da-f-]{36})\/(sync|members|purge|trash|vault)$/);
  check(match);
  const w = match[1];
  const member =
    "SELECT role FROM workspace_members WHERE workspace_id=? AND user_id=? AND status=1";
  const me = await sql(member, w, u).first();
  permit(me);
  if (match[2] === "vault") {
    permit(b.account_id===u && b.workspace_id===w);
    const rights=await sql("SELECT role,rights FROM workspace_members WHERE workspace_id=? AND user_id=? AND status=1",w,u).first();
    requireThat(allows(rights,"houses"),403,"没有房源维护权限");
    requireThat(env.UTILITY_KEY?.length>=32,503,"水电煤同步暂不可用");
    // Never accept an account, house owner or key from an untrusted payload.
    if(b.write){
      const {house,base,sealed}=b.write;
      check(typeof house==="string" && /^[a-f0-9-]{36}$/.test(house) && Number.isSafeInteger(base) && base>=0);
      const valid=(a,min,max)=>Array.isArray(a)&&a.length>=min&&a.length<=max&&a.every(n=>Number.isInteger(n)&&n>=0&&n<=255);
      check(sealed && valid(sealed.iv,12,12) && valid(sealed.body,16,8192));
      const value=JSON.stringify({iv:sealed.iv,body:sealed.body});
      const permitted="EXISTS(SELECT 1 FROM workspace_members WHERE workspace_id=? AND user_id=? AND status=1 AND role=? AND rights=?) AND EXISTS(SELECT 1 FROM houses WHERE workspace_id=? AND uuid=? AND is_deleted=0)";
      const args=[w,u,rights.role,rights.rights,w,house];
      const saved=await (base===0?
        sql("INSERT INTO utility_vault(workspace_id,account_id,house_id,revision,sealed) SELECT ?,?,?,1,? WHERE "+permitted+" ON CONFLICT DO NOTHING RETURNING revision",w,u,house,value,...args):
        sql("UPDATE utility_vault SET sealed=?,revision=revision+1 WHERE workspace_id=? AND account_id=? AND house_id=? AND revision=? AND "+permitted+" RETURNING revision",value,w,u,house,base,...args)).first();
      requireThat(saved,409,"水电煤资料已变更，请重新同步");
      return {revision:saved.revision};
    }
    const master=await crypto.subtle.importKey("raw",bytes(env.UTILITY_KEY),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
    const key=await crypto.subtle.sign("HMAC",master,bytes("hm-utilities-v1/"+w+"/"+u));
    const rows=await sql("SELECT house_id,revision,sealed FROM utility_vault WHERE workspace_id=? AND account_id=? AND EXISTS("+member+")",w,u,w,u).all();
    return {key:Array.from(new Uint8Array(key)),rows:rows.results.map(r=>({house:r.house_id,revision:r.revision,sealed:JSON.parse(r.sealed)}))};
  }
  if (match[2] === "purge" || match[2] === "trash") {
    const kind = String(b.kind || ""), key = String(b.uuid || "");
    requireThat(types.includes(kind) && /^[a-f0-9-]{36}$/.test(key), 400, "删除目标无效");
    const purging = match[2] === "purge";
    const result = await env.DB.batch([
      sql("SELECT role,rights FROM workspace_members WHERE workspace_id=? AND user_id=? AND status=1",w,u),
      sql("SELECT rev FROM workspaces WHERE id=?",w),
      ...types.map(k=>sql("SELECT data FROM "+k+" WHERE workspace_id=?",w))
    ]);
    const membership=result[0].results[0], current=result[1].results[0];
    permit(purging ? membership?.role==="owner" : allows(membership,"import"));
    requireThat(current && Number.isSafeInteger(b.cursor) && b.cursor===current.rev,409,"云端数据已更新，请同步后重试");
    const db=Object.fromEntries(types.map((k,i)=>[k,result[i+2].results.map(r=>JSON.parse(r.data))]));
    requireThat(db[kind].some(r=>r.uuid===key),404,"记录不存在");
    const rows=linkedRecords(db,kind,key), root=rows[0][1];
    const rev=current.rev+1;
    const batch=[
      guard("EXISTS("+member+" AND role=? AND rights=?) AND (SELECT rev FROM workspaces WHERE id=?)=?",w,u,membership.role,membership.rights,w,current.rev),
      clear
    ];
    if (purging) {
      requireThat(inTrash(kind,root),409,"仅可永久删除回收站记录");
      requireThat(rows.length===1 || b.includeRelated===true,409,"存在 "+(rows.length-1)+" 条关联记录，请先整体移入回收站并确认永久删除");
      requireThat(rows.slice(1).every(([,r])=>r.is_deleted),409,"关联单据尚未移入回收站，请先整体移入回收站");
      if (b.includeRelated===true)
        requireThat(b.count===rows.length,409,"关联资料数量已更新，请同步后重新确认");
      // Delete descendants before parents in one transaction. IDs are selected
      // from the authorized workspace snapshot, and the revision is guarded.
      for (const k of [...types].reverse()) {
        const ids=rows.filter(([t])=>t===k).map(([,r])=>r.uuid);
        for(let i=0;i<ids.length;i+=500)
          batch.push(sql("DELETE FROM "+k+" WHERE workspace_id=? AND uuid IN (SELECT value FROM json_each(?))",w,JSON.stringify(ids.slice(i,i+500))));
      }
      batch.push(sql("UPDATE workspaces SET rev=?,floor=? WHERE id=?",rev,rev,w));
    } else {
      requireThat(["archive","restore"].includes(b.mode),400,"无效操作");
      const group=id();
      let changes;
      try {
        changes=trashChanges(db,kind,key,b.mode,group);
        apply(db,changes,now); // validate the complete atomic change before writing
      } catch(e) {
        throw Object.assign(Error(e.message==="存在关联记录，请先处理关联单据"?"关联上级资料仍在回收站，请先恢复房源或合同":e.message),{status:409});
      }
      requireThat(b.count===changes.length,409,"关联资料数量已更新，请同步后重新确认");
      for (const k of types) {
        const ids=changes.filter(([t])=>t===k).map(([,r])=>r.uuid);
        for(let i=0;i<ids.length;i+=500) {
          const args=JSON.stringify(ids.slice(i,i+500));
          if(b.mode==="archive")
            batch.push(sql("UPDATE "+k+" SET rev=?,data=json_set(data,'$.is_deleted',1,'$.deleted_at',?,'$.updated_at',?,'$.version',version+1,'$.trash_group',?) WHERE workspace_id=? AND uuid IN (SELECT value FROM json_each(?))",rev,now,now,group,w,args));
          else {
            // Preserve closed-lease history; never reopen a lease on recovery.
            const extra=k==="contracts"?" , '$.restored_from_trash', json('true')":"";
            let expr="json_remove(json_set(data,'$.is_deleted',0,'$.deleted_at',NULL,'$.updated_at',?,'$.version',version+1), '$.trash_group')";
            if(k==="contracts") expr="CASE WHEN status='closed' THEN json_set("+expr+extra+") ELSE "+expr+" END";
            batch.push(sql("UPDATE "+k+" SET rev=?,data="+expr+" WHERE workspace_id=? AND uuid IN (SELECT value FROM json_each(?))",rev,now,...(k==="contracts"?[now]:[]),w,args));
          }
        }
      }
      batch.push(sql("UPDATE workspaces SET rev=? WHERE id=?",rev,w));
    }
    await env.DB.batch(batch);
    return {rev};
  }
  if (match[2] === "members") {
    permit(canManage(me.role, "member"));
    if (b.removeId!==undefined) {
      await removeMember(ctx,w,b.removeId);
    } else if (b.cancelId) {
      const row = await sql(
        "UPDATE invitations SET status='revoked',proof=NULL WHERE id=? AND workspace_id=? AND status='pending' AND (" +
          member +
          ") IN ('owner','admin') RETURNING id",
        b.cancelId,
        w,
        w,
        u,
      ).first();
      requireThat(row, 409, "邀请已处理或已失效");
    } else if (account) {
      const user = await sql(
        "SELECT id FROM users WHERE account=? AND status=1",
        account,
      ).first();
      check(
        user?.id !== u &&
          canManage(me.role, b.role) &&
          [0, 1].includes(b.status),
        "账号或角色无效",
      );
      const old =
        user &&
        (await sql(
          "SELECT role,rights FROM workspace_members WHERE workspace_id=? AND user_id=?",
          w,
          user.id,
        ).first());
      permit(old?.role !== "owner");
      check(
        old || (validEmail(account) && b.status === 1),
        "请填写有效的受邀邮箱",
      );
      requireThat(
        !b.createOnly || !old,
        409,
        "此账号已加入，请从成员列表编辑权限",
      );
      const rights =
        b.rights ?? (old?.role === "member" ? JSON.parse(old.rights) : []);
      check(
        Array.isArray(rights) &&
          rights.length <= permissionKeys.length &&
          rights.every((k) => permissionKeys.includes(k)),
        "权限选项无效",
      );
      const grants = JSON.stringify(rightsFor({ role: b.role, rights }));
      if (!old)
        await invite(env, sql, w, session, account, b.role, grants, now);
      else
        await env.DB.batch([
          guard("(" + member + ") IN ('owner','admin')", w, u),
          clear,
          sql(
            "UPDATE workspace_members SET role=?,status=?,updated_at=?,rights=? WHERE workspace_id=? AND user_id=? AND role!='owner'",
            b.role,
            b.status,
            now,
            grants,
            w,
            user.id,
          ),
          sql(
            "UPDATE invitations SET status='revoked',proof=NULL WHERE workspace_id=? AND inviter_id=? AND status IN ('pending','sending') AND NOT EXISTS(SELECT 1 FROM workspace_members WHERE workspace_id=? AND user_id=? AND role IN ('admin','owner') AND status=1)",
            w,
            user.id,
            w,
            user.id,
          ),
        ]);
    }
    return {
      removedId:b.removeId,
      canRemove:me.role==="owner",
      pending: (
        await sql(
          "SELECT id,email,role,rights,expires_at FROM invitations WHERE workspace_id=? AND status='pending' AND expires_at>? AND (" +
            member +
            ") IN ('owner','admin') ORDER BY created_at DESC",
          w,
          now,
          w,
          u,
        ).all()
      ).results,
      members: (
        await sql(
          "SELECT account,nickname,role,m.status,m.rights,m.user_id FROM workspace_members m JOIN users ON users.id=m.user_id WHERE workspace_id=? AND (" +
            member +
            ") IN ('owner','admin')",
          w,
          w,
          u,
        ).all()
      ).results,
    };
  }
  permit(b.account_id === u && b.workspace_id === w);
  check(
    Number.isSafeInteger(b.clock) && Math.abs(now - b.clock) < 300000,
    "请校准设备时间",
  );
  const { op, cursor } = b;
  check(Number.isSafeInteger(cursor) && cursor >= 0);
  const meta = await sql(
    "SELECT rev,floor FROM workspaces WHERE id=?",
    w,
  ).first();
  // On changes to field visibility, replace rather than merge an old cached view.
  const reset = cursor === 0 || cursor < meta.floor || cursor > meta.rev || (!op && me.role==="member");
  const csvRead = b.csvVersion===1 && !op;
  const result = await env.DB.batch([
    sql(
      "SELECT role,rights FROM workspace_members WHERE workspace_id=? AND user_id=? AND status=1",
      w,
      u,
    ),
    sql("SELECT rev,floor FROM workspaces WHERE id=?", w),
    ...types.map((k) =>
      sql(
        "SELECT data FROM " + k + " WHERE workspace_id=? AND rev>?",
        w,
        op || reset ? 0 : cursor,
      ),
    ),
    ...(op || csvRead ? [sql("SELECT entity,slot,payload FROM csv_slots WHERE workspace_id=? AND (SELECT rev FROM workspaces WHERE id=?)<>?",w,w,
      !op && !reset && Number.isSafeInteger(b.csvRev) ? b.csvRev : -1)] : []),
    ...(!op ? [sql(selectBooks, u)] : []),
  ]);
  permit(result[0].results.length);
  const membership = result[0].results[0];
  const { rev, floor } = result[1].results[0];
  if (floor !== meta.floor) conflict();
  const db = Object.fromEntries(
    types.map((k, i) => [
      k,
      result[i + 2].results.map((r) => JSON.parse(r.data)),
    ]),
  );
  const ids={}, pending=[];
  for(const row of (op || csvRead ? result[2+types.length].results : [])){
    if(row.payload)pending.push(JSON.parse(row.payload));
    else ids[row.entity]=row.slot;
  }
  if (!op) {
    if(!allows(membership,"contacts")){
      for(const t of db.tenants){t.phone="";t.id_card="";t.remark=""}
      for(const p of pending)if(p.kind===1)p.cells[3]="";
    }
    if(!allows(membership,"bonds")){
      db.deposit_records=[];
      for(const c of db.contracts)c.deposit_cents=0;
      for(const h of db.houses)h.deposit_cents=0;
    }
    // Older clients only understand incoming and outgoing balances.
    if(b.depositVersion!==2)for(const r of db.deposit_records){
      if(r.kind==="deduct"){
        r.kind="refund";
        r.remark=("【押金扣除】"+r.remark).slice(0,500);
      }
    }
    return {
      ...(env.UTILITY_KEY && b.vaultVersion===1 ? {vaultVersion:1} : {}),
      ...(csvRead ? (!reset && b.csvRev===rev ? {csvCurrent:true} : {csv:{ids,pending}}) : {}),
      rev,
      reset,
      db,
      ...accountProfile(session),
      membership,
      books: result.at(-1).results,
      invitations: (await inbox(sql, session.account, now).all()).results,
    };
  }
  permit(op.account_id === u && op.workspace_id === w);
  check(
    /^[a-f0-9-]{36}$/.test(op.op_id) &&
      Array.isArray(op.changes) &&
      (op.changes.length > 0 || (Array.isArray(op.history) && op.history.length>0)) &&
      op.changes.length <= 80,
  );
  const seen = await sql(
    "SELECT rev FROM operations WHERE workspace_id=? AND user_id=? AND op_id=?",
    w,
    u,
    op.op_id,
  ).first();
  if (seen) return { rev: seen.rev };
  if (cursor !== rev) conflict();
  const changes = op.changes.map(([k, r]) => [k, clean(k, r, k==="houses" ? db.houses.find(h=>h.uuid===r.uuid) : undefined)]);
  for(const [k,r] of changes){
    if(!allows(membership,"bonds")){
      // Existing collect/checkout grants still authorize individual entries via mayWrite.
      // Never let an older client write the masked contract amount back.
      if(k==="contracts"||k==="houses")r.deposit_cents=db[k].find(x=>x.uuid===r.uuid)?.deposit_cents??0;
    }
    if(k!=="deposit_records")continue;
    const old=db.deposit_records.find(x=>x.uuid===r.uuid);
    requireThat(!old || (old.contract_id===r.contract_id && old.kind===r.kind),409,"押金流水所属合同或类型冲突，请核对备份");
  }
  if (!mayWrite(membership, db, changes))
    throw Object.assign(Error("操作权限已变更，未上传的修改已保留"), {
      status: 403,
      code: "WRITE_DENIED",
      membership,
    });
  if(op.command)check(op.protocol===3,"同步协议版本不匹配");
  auditCommand(db,changes,op.command);
  const next = changes.length ? apply(db, changes, now) : db;
  const entries=[];
  if(op.history!==undefined){
    requireThat(allows(membership,"import"),400,"没有导入权限");
    check(Array.isArray(op.history)&&op.history.length<=80&&!changes.length);
    for(const {kind,volume,cells} of op.history){
      check([1,2].includes(kind)&&Number.isSafeInteger(volume)&&volume>=1&&volume<=9999999);
      check(Array.isArray(cells)&&cells.length===4&&cells.every(x=>typeof x==="string"&&x.length<=500&&!x.includes("\0")));
      check(/^[1-9]\d{4}$/.test(cells[0])&&cells[1].trim()&&cells[2].trim());
      if(kind===2)check(/^\d{1,12}\.\d{2}$/.test(cells[3])&&Number(cells[3])<=120000000000);
      const slot=volume+":"+cells[0];
      entries.push([slot,"history/"+slot,JSON.stringify({kind,volume,cells})]);
      pending.push({kind,volume,cells});
    }
  }
  // Reserve slots atomically with the ledger operation, including older clients.
  const assigned=tableIndex(next,ids,pending).ids;
  for(const [key,slot] of Object.entries(assigned)){
    if(ids[key])continue;
    const encoded=/^contracts\/.*-8ca5-a25b-(\d{7})([1-9]\d{4})$/.exec(key);
    requireThat(!encoded||slot===Number(encoded[1])+":"+encoded[2],409,"五位 ID 已被占用，请核对 CSV");
    entries.push([slot,key,null]);
  }
  const batch = [
    guard(
      "EXISTS(" +
        member +
        " AND role=? AND rights=?) AND (SELECT rev FROM workspaces WHERE id=?)=?",
      w,
      u,
      membership.role,
      membership.rights,
      w,
      rev,
    ),
    clear,
    sql("UPDATE workspaces SET rev=rev+1 WHERE id=?", w),
    sql("INSERT INTO operations VALUES(?,?,?,?)", w, u, op.op_id, rev + 1),
  ];
  if(entries.length)batch.push(sql(
    "INSERT INTO csv_slots(workspace_id,slot,entity,payload) SELECT ?,json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]') FROM json_each(?)",
    w,JSON.stringify(entries)));
  for (const k of types) {
    for (const r of next[k]
      .filter((row) => changes.some(([t, v]) => t === k && row.uuid === v.uuid))
      .sort(
        (a, b) => Number(a.status === "active") - Number(b.status === "active"),
      )) {
      batch.push(
        sql(
          "INSERT INTO " +
            k +
            "(workspace_id,uuid,rev,data) VALUES(?,?,?,?) ON CONFLICT(workspace_id,uuid) DO UPDATE SET rev=excluded.rev,data=excluded.data",
          w,
          r.uuid,
          rev + 1,
          JSON.stringify(r),
        ),
      );
    }
  }
  await env.DB.batch(batch);
  return { rev: rev + 1 };
}
// Use a fixed route category, never a URL with identifiers, request body,
 // email address, IP, token or provider error text.
function routeCategory(request) {
  const path = new URL(request.url).pathname;
  if (/^\/api\/[a-f0-9-]{36}\/(sync|members|purge|trash|vault)$/.test(path)) return path.split("/").at(-1);
  const name=path.slice(5);
  return path.startsWith("/api/") && ["health","login","register","refresh","logout","send-code","reset-password-code","reset-password","migrate-email","migrate-email-code","profile","books","invitations","forget-device"].includes(name) ? name : "other";
}
function observeRequest(env, requestId, category, status, start) {
  const level=status>=500?"error":status===429?"warn":"info";
  const event={event:"api_request",request_id:requestId,route:category,status,duration_ms:Math.max(0,Date.now()-start)};
  // Logging must never break a request. Tests can capture only the sanitized event.
  try {
    if(typeof env.observe==="function")env.observe(event);
    else if(level!=="info"||env.LOG_LEVEL==="info")console[level](JSON.stringify(event));
  } catch {}
}
export default {
  async fetch(request, env) {
    const requestId=id(), category=routeCategory(request), start=Date.now();
    const finish=(response)=>{observeRequest(env,requestId,category,response.status,start);return response;};
    const headers = {
      "X-Request-ID": requestId,
      "Cache-Control": "no-store",
      "Access-Control-Allow-Headers": "authorization,content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    };
    const origin = request.headers.get("origin");
    if (
      [
        "https://appassets.androidplatform.net",
        "null",
        env.APP_ORIGIN,
      ].includes(origin) &&
      origin
    )
      headers["Access-Control-Allow-Origin"] = origin;
    if (request.method === "OPTIONS") return new Response(null, { headers });
    // Data-free readiness probe; do not expose schema, account or mail configuration.
    if(request.method==="GET" && category==="health") {
      try {
        const row=await env.DB.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('users','workspaces','houses','tenants','contracts','rent_records','repairs','deposit_records','auth_attempts','sessions','otp_requests')").first();
        const ok=row?.n===11;
        return finish(Response.json({ok},{status:ok?200:503,headers}));
      } catch {
        return finish(Response.json({ok:false},{status:503,headers}));
      }
    }
    try {
      check(request.method === "POST");
      return finish(Response.json(await route(request, env), { headers }));
    } catch (e) {
      if (e.code === "ERR_SQLITE_ERROR" && (e.errcode & 255) === 5) {
        return finish(Response.json(
          { error: "数据库繁忙，请稍后重试" },
          { status: 503, headers },
        ));
      }
      const collision = /constraint|guards/i.test(e.message);
      const status =
        e.status ||
        (collision ? 409 : /SQLITE|D1_ERROR/i.test(e.message) ? 500 : 400);
      return finish(Response.json(
        {
          ...(e.code === "WRITE_DENIED"
            ? { code: e.code, membership: e.membership }
            : {}),
          error: e.status
            ? e.message
            : collision
              ? "数据冲突"
              : status === 500
                ? "数据库异常"
                : "请求或关联数据无效",
        },
        { status, headers },
      ));
    }
  },
  async scheduled(event, env) {
    const before = Date.now() - 180 * 86400000;
    const statements = [
      env.DB.prepare("DELETE FROM invitations WHERE expires_at<=?").bind(
        Date.now(),
      ),
      env.DB.prepare("DELETE FROM otp_requests WHERE created_at<=?").bind(
        Date.now() - 86400000,
      ),
      env.DB.prepare("DELETE FROM auth_attempts WHERE created_at<=?").bind(Date.now() - 900000),
      env.DB.prepare("DELETE FROM sessions WHERE renew_until<?").bind(
        Date.now(),
      ),
    ];
    for (const k of [...types].reverse()) {
      let where = "is_deleted=1 AND deleted_at<?";
      for (const [parent, child, field] of [
        ["houses", "contracts", "house_id"],
        ["houses", "repairs", "house_id"],
        ["contracts", "rent_records", "contract_id"],
        ["contracts", "deposit_records", "contract_id"],
        ["tenants", "contracts", "tenant_id"],
      ]) {
        if (k === parent)
          where +=
            " AND NOT EXISTS(SELECT 1 FROM " +
            child +
            " c WHERE c.workspace_id=" +
            k +
            ".workspace_id AND c." +
            field +
            "=" +
            k +
            ".uuid)";
      }
      statements.push(
        env.DB.prepare(
          "UPDATE workspaces SET rev=rev+1,floor=rev+1 WHERE id IN (SELECT workspace_id FROM " +
            k +
            " WHERE " +
            where +
            ")",
        ).bind(before),
        env.DB.prepare("DELETE FROM " + k + " WHERE " + where).bind(before),
      );
    }
    try {
      await env.DB.batch(statements);
      await expireBooks(env.DB,Date.now());
    } catch(e) {
      observeRequest(env,id(),"scheduled_cleanup",500,Date.now());
      throw e;
    }
  },
};
