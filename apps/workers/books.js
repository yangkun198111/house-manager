// status 0 is individually disabled, 1 active, 2 suspended by the owner's
// recycle bin. All business reads and writes require status=1.
const retention = 30 * 86400000;
const fail = (status,message) => {throw Object.assign(new Error(message),{status})};
const defaultName = "我的账本";
const displayed = (name,username) => name===defaultName ? username+"的房源" : name;
const normalize = name => name.normalize("NFKC").trim().toLowerCase();

// Recheck the entire owned name set inside the same D1 transaction as the
// write. This also handles pre-existing duplicate names without rewriting them.
export async function nameGuard(ctx,name,exclude="",newUsername=null) {
  const {sql,u,guard,username}=ctx;
  const rows=(await sql(`SELECT w.id,w.name FROM workspaces w JOIN workspace_members m
    ON m.workspace_id=w.id AND m.user_id=w.owner_id
    WHERE w.owner_id=? AND m.status=1 ORDER BY w.id`,u).all()).results;
  const skipCheck=newUsername!==null&&!rows.some(r=>r.name===defaultName);
  const target=normalize(displayed(name,newUsername??username));
  if(!skipCheck&&rows.some(r=>r.id!==exclude && !(newUsername!==null&&r.name===defaultName) &&
     normalize(displayed(r.name,newUsername??username))===target))
    fail(409,"已有同名物业，请换个名称");
  return [guard(`(SELECT json_group_array(json_array(id,name)) FROM
    (SELECT w.id,w.name FROM workspaces w JOIN workspace_members m
     ON m.workspace_id=w.id AND m.user_id=w.owner_id WHERE w.owner_id=? AND m.status=1 ORDER BY w.id))
    =json(?) AND (SELECT coalesce(nickname,'') FROM users WHERE id=?)=?`,
    u,JSON.stringify(rows.map(r=>[r.id,r.name])),u,ctx.nickname||""),ctx.clear];
}

export function recycled(sql,u,now){
  return sql(`SELECT w.id,w.name,m.updated_at+? AS expires FROM workspaces w
    JOIN workspace_members m ON m.workspace_id=w.id AND m.user_id=w.owner_id
    WHERE w.owner_id=? AND m.role='owner' AND m.status=2 AND m.updated_at>?
    ORDER BY m.updated_at DESC`,retention,u,now-retention).all();
}

export async function changeBook(ctx,b) {
  const {sql,u,now,guard,clear,env}=ctx;
  const w=b.bookId;
  if(typeof w!=="string"||!["archive","restore","leave"].includes(b.action))fail(400,"请选择物业");
  if(b.action==="leave")return removeMember(ctx,w,u,true);
  const row=await sql(`SELECT w.name,w.rev,m.status,m.updated_at FROM workspaces w JOIN workspace_members m
    ON m.workspace_id=w.id AND m.user_id=w.owner_id WHERE w.id=? AND w.owner_id=? AND m.role='owner'`,w,u).first();
  if(!row)fail(403,"仅所有者可删除或恢复物业");
  if(b.expectedRev!==undefined&&(row.rev!==b.expectedRev||row.name!==b.expectedName))
    fail(409,"物业资料已变化，请重新打开我的物业核对");
  const restore=b.action==="restore";
  if(row.status!==(restore?2:1))fail(409,"物业状态已改变，请刷新");
  if(restore&&row.updated_at<=now-retention)fail(410,"已超过 30 天恢复期限");
  const batch=[guard(`EXISTS(SELECT 1 FROM workspace_members m JOIN workspaces w ON m.workspace_id=w.id
    WHERE w.id=? AND w.owner_id=? AND m.user_id=? AND m.role='owner' AND m.status=?
    AND m.updated_at=? AND w.rev=? AND w.name=?)`,w,u,u,row.status,row.updated_at,row.rev,row.name),clear];
  if(restore){
    batch.push(...await nameGuard(ctx,row.name,w));
  }else{
    const other="EXISTS(SELECT 1 FROM workspace_members WHERE user_id=? AND role='owner' AND status=1 AND workspace_id<>?)";
    const active="EXISTS(SELECT 1 FROM contracts WHERE workspace_id=? AND is_deleted=0 AND status='active')";
    const unsettled=`EXISTS(SELECT 1 FROM deposit_records WHERE workspace_id=? AND is_deleted=0
      GROUP BY contract_id HAVING SUM(CASE kind WHEN 'receive' THEN amount_cents ELSE -amount_cents END)<>0)`;
    for(const [expr,args,message] of [
      [other,[u,w],"请至少保留一个自有物业"],
      ["NOT "+active,[w],"存在有效合约，请先退租"],
      ["NOT "+unsettled,[w],"存在未结清押金，请先完成结算"]
    ]){
      if(!(await sql("SELECT "+expr+" AS ok",...args).first()).ok)fail(409,message);
      batch.push(guard(expr,...args),clear);
    }
    batch.push(sql("UPDATE invitations SET status='revoked',proof=NULL WHERE workspace_id=? AND status IN ('pending','sending')",w));
  }
  batch.push(sql("UPDATE workspace_members SET status=?,updated_at=? WHERE workspace_id=? AND status=?",restore?1:2,now,w,row.status));
  await env.DB.batch(batch);
}

export async function removeMember(ctx,w,target,leaving=false) {
  const {sql,u,guard,clear,env}=ctx;
  if(typeof target!=="string" || (!leaving&&target===u))fail(403,"不能移除自己或所有者");
  const allowed=`EXISTS(SELECT 1 FROM workspace_members WHERE workspace_id=? AND user_id=? AND status=1 AND role ${leaving?"!='owner'":"='owner'"})
    AND EXISTS(SELECT 1 FROM workspace_members WHERE workspace_id=? AND user_id=? AND role!='owner' AND status IN (0,1))`;
  const args=[w,u,w,target];
  if(!(await sql("SELECT "+allowed+" AS ok",...args).first()).ok)fail(403,"无权操作该成员或成员已退出");
  await env.DB.batch([guard(allowed,...args),clear,
    sql("DELETE FROM workspace_members WHERE workspace_id=? AND user_id=? AND role!='owner'",w,target),
    sql("UPDATE invitations SET status='revoked',proof=NULL WHERE workspace_id=? AND inviter_id=? AND status IN ('pending','sending')",w,target)]);
}

// Purge only the exact expired ID that was rechecked inside the transaction.
export async function expireBooks(db,now){
  const cutoff=now-retention;
  const expired=`SELECT w.id FROM workspaces w JOIN workspace_members m ON m.workspace_id=w.id AND m.user_id=w.owner_id
    WHERE m.role='owner' AND m.status=2 AND m.updated_at<=? AND NOT EXISTS
    (SELECT 1 FROM workspace_members a WHERE a.workspace_id=w.id AND a.status=1)`;
  const rows=await db.prepare(expired+" LIMIT 20").bind(cutoff).all();
  for(const {id} of rows.results){
    await db.batch([
      db.prepare("INSERT INTO guards VALUES(EXISTS("+expired+" AND w.id=?))").bind(cutoff,id),
      db.prepare("DELETE FROM guards"),
      ...["utility_vault","csv_slots","operations","invitations","deposit_records","rent_records","repairs","contracts","tenants","houses","workspace_members"]
        .map(table=>db.prepare("DELETE FROM "+table+" WHERE workspace_id=?").bind(id)),
      db.prepare("DELETE FROM workspaces WHERE id=?").bind(id)
    ]);
  }
}

