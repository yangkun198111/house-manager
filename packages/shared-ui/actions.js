async function writeExport(name,body){
  if(native)return check(await bridge("export",name,body)==="ok","无法启动文件导出");
  const a=document.createElement("a");
  a.download=name;
  a.href=URL.createObjectURL(new Blob([body],{type:name.endsWith(".xlsx")?"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":name.endsWith(".csv")?"text/csv;charset=utf-8":"application/json"}));
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
async function exportData(csv){
  check(allowed("export"),"没有导出权限");
  if(csv)return tableDialog();
  const now=Date.now();
  return writeExport("house-manager-"+scope.workspace_id+"-"+now+".json",fullBackup(scope,state.db,now,state));
}
function tableDialog(){
  const {ids}=tableIndex(state.db,state.csvIds,state.csvPending);
  const tables=tableView(state.db,ids,state.csvPending);
  const cards=tables.map((parts,k)=>[...parts].sort(([a],[b])=>a-b).map(([volume,rows])=>
    row(tableSpecs[k][0]+(parts.size>1?" · 第 "+volume+" 卷":"")+" · "+rows.length+" 条",
      tableSpecs[k].slice(1).join("、"),button("saveTable","保存 CSV",k+":"+volume))).join("")).join("");
  dialog("CSV 三张表",
    cards+
    (state.csvPending?.length?button("pendingTable","查看未关联记录（"+state.csvPending.length+"）"):"")+button("dataTools","返回数据与备份"));
}
async function saveTable(id){
  const turn=epoch;
  const [kind,volume]=id.split(":").map(Number);
  const stamp=await tableScope(scope);
  const file=await transact(async()=>{
    check(allowed("export"),"没有导出权限");
    const {ids}=tableIndex(state.db,state.csvIds,state.csvPending);
    const rows=tableView(state.db,ids,state.csvPending)[kind].get(volume);
    check(rows,"数据已变化，请重新打开导出");
    const body=encodeTable(kind,rows);
    if(Object.keys(ids).length!==Object.keys(state.csvIds||{}).length)await save({...state,csvIds:ids});
    return {body,name:tableSpecs[kind][0]+"-"+stamp+"-v"+volume+"-"+rows.length+"-"+Date.now()+".csv"};
  },turn);
  if(file && turn===epoch)return writeExport(file.name,file.body);
}
function pendingTable(page=0){
  const list=state.csvPending||[],offset=page*40;
  const contents=list.slice(offset,offset+40).map(({kind,volume,cells})=>
    row(tableSpecs[kind][0]+" · "+volume+" / "+esc(cells[0]),cells.slice(1).map(esc).join(" · "))).join("");
  dialog("未关联记录",contents+
    (page?button("pendingTable","上一页",page-1):"")+(offset+40<list.length?button("pendingTable","下一页",page+1):"")+
    button("dataTools","返回数据与备份"));
}
async function importTable(text,name){
  const turn=epoch;
  const {kind,lines,legacy}=decodeTable(text,true);
  check(lines.length,"本表没有数据，无需导入");
  const match=/^(在租|退租|维修)-([a-f0-9]{16})-v([1-9]\d*)-(\d+)-(\d+)(?: ?\(\d+\))?\.csv$/i.exec(name);
  const stamp=await tableScope(scope);
  if(turn!==epoch)return;
  if(match){
    check(match[1]===tableSpecs[kind][0]&&match[2]===stamp,"文件类别、账号或物业不匹配");
    check(+match[4]===lines.length,"记录数与导出时不符，文件可能被截断");
  }
  const volume=match?Number(match[3]):1;
  check(Number.isSafeInteger(volume)&&volume<=9999999,"分卷编号错误");
  const source=state;
  const notes=[],assigned=fillImportIds(source,[{kind,volume,lines}],notes);
  const plan=tablePlan(source,kind,volume,lines,!!match);
  if(plan.changes.length)planImport(source.db,plan.changes,Date.now());
  const details=plan.diffs.map(x=>"<li>"+esc(x)+"</li>").join("");
  if(!plan.added&&!plan.changes.length){
    return dialog("核对完成","<p>"+tableSpecs[kind][0]+" "+plan.equal+" 条与本机一致，未重复写入。</p>"+importNotes(notes)+button("dataTools","返回数据与备份"));
  }
  dialog("确认导入"+tableSpecs[kind][0],"物业 · "+esc(bookTitle(currentBook()))+
    "<p>新增 "+plan.created+" 条 · 相同 "+plan.equal+" 条 · 更新 "+plan.diffs.length+" 条 · 未关联 "+plan.added+" 条</p>"+
    importNotes(notes)+(assigned?"<p>自动分配 "+assigned+" 个五位 ID</p>":"")+
    (legacy?"<p>旧表未提供起租日，沿用原合同日期。</p>":"")+
    (plan.created?"<p>将按编号新建房源、租客和在租合同并同步。新合同按月付，首次应收日为起租日，押金初值为 0，不生成任何收款流水。</p>":"")+
    (plan.added?"<p>未关联记录将单独同步，可查看和重新导出。不会补写缺失的合同信息或维修日期，不计入统计。</p>":"")+
    (details?"<p>以下更新将同步到云端</p><ul>"+details+"</ul>":""),
    ()=>transact(async()=>{
      check(allows(currentBook(),"import"),"没有导入权限");
      check(state.csvPending===source.csvPending&&state.csvIds===source.csvIds&&sameRecords(state.db,source.db),"数据已变化，请重新核对");
      const patch={csvIds:plan.ids,csvPending:plan.pending,csvVerified:false};
      if(plan.changes.length)await importLocal(plan.changes,patch);
      else {await save({...state,...patch});if(turn===epoch){clearTimeout(timer);timer=setTimeout(sync,250)}}
      if(turn===epoch&&plan.added)pendingTable();
    },turn),"确认导入");
}
// Keep the recovery password and decrypted utility values out of app storage.
async function recoveryKey(password,salt){
  const base=await crypto.subtle.importKey("raw",new TextEncoder().encode(password),"PBKDF2",false,["deriveKey"]);
  return crypto.subtle.deriveKey({name:"PBKDF2",hash:"SHA-256",salt,iterations:600000},base,
    {name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
}
function packBytes(bytes){
  const chunks=[];
  for(let n=0;n<bytes.length;n+=24576)chunks.push(btoa(String.fromCharCode(...bytes.subarray(n,n+24576))));
  return chunks.join("");
}
function unpackBytes(text){
  const raw=atob(text),buf=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)buf[i]=raw.charCodeAt(i);
  return buf;
}
async function protectLedger(owner,snapshot,password){
  check(password.length>=12,"备份密码至少 12 位");
  check(!Object.keys(snapshot.utilityConflicts||{}).length,"请先解决水电煤冲突");
  const file=JSON.parse(fullBackup(owner,snapshot.db,Date.now(),snapshot));
  const secrets=[];
  for(const [id,encrypted] of Object.entries(snapshot.utilities||{})){
    if(encrypted)secrets.push([id,await utilityCipher(owner,id,encrypted,false)]);
  }
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
  const plaintext=new TextEncoder().encode(JSON.stringify({file,secrets}));
  const data=await crypto.subtle.encrypt({name:"AES-GCM",iv},await recoveryKey(password,salt),plaintext);
  return JSON.stringify({hmEncrypted:1,salt:packBytes(salt),iv:packBytes(iv),data:packBytes(new Uint8Array(data))});
}
async function unlockLedger(owner,box,password){
  let contents;
  try{
    const key=await recoveryKey(password,unpackBytes(box.salt));
    const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:unpackBytes(box.iv)},key,unpackBytes(box.data));
    contents=JSON.parse(new TextDecoder().decode(plain));
  }catch{throw Error("密码错误或备份已损坏")}
  assertScope(owner,contents.file);
  return contents;
}
function secureDialog(box){
  const turn=epoch,owner=scope;
  check(currentBook().role==="owner","仅物业所有者可以操作完整备份");
  dialog(box?"解锁完整备份":"创建加密完整备份",
    input("pass","备份密码","","password")+
    (box?"":input("repeat","再次输入密码","","password")+"<p>至少 12 位。包含账本和本机水电煤资料，请妥善保管密码。</p>"),
    async v=>{
      check(currentBook().role==="owner"&&turn===epoch,"物业已切换");
      const snapshot=state,form=modal.querySelector("form");
      if(box){
        const {file,secrets}=await unlockLedger(owner,box,v.pass);
        if(turn===epoch&&form.isConnected&&modal.open)return importData(JSON.stringify(file),"",secrets);
        return;
      }
      check(v.pass===v.repeat,"两次输入的密码不一致");
      const body=await protectLedger(owner,snapshot,v.pass);
      if(turn!==epoch||!form.isConnected||!modal.open)return;
      check(currentBook().role==="owner"&&snapshot.db===state.db&&snapshot.utilities===state.utilities,"数据已变化，请重新备份");
      await writeExport("HouseManager-secure-"+Date.now()+".json",body);
      form.reset();
      modal.close();
    },box?"核对备份":"加密导出");
}
async function restoreSecrets(owner,original,merged,secrets){
  const utilities={...original.utilities},utilityDirty={...original.utilityDirty};
  const ids=new Set(merged.houses.map(h=>h.uuid));
  let added=0,kept=0;
  for(const [id,value] of secrets){
    check(ids.has(id),"水电煤所属房源不存在");
    // Never overwrite an existing or previously cleared vault entry.
    if(utilities[id]||original.utilityVersions?.[id]||utilityDirty[id]||original.utilityConflicts?.[id]){kept++;continue}
    utilities[id]=await utilityCipher(owner,id,value,true);
    utilityDirty[id]=true;
    added++;
  }
  return {utilities,utilityDirty,added,kept};
}

async function importData(text,name="",secrets=null) {
  if(text.trimStart().startsWith("{")){
    const box=JSON.parse(text);
    if(box.hmEncrypted===1)return secureDialog(box);
  }
  check(allowed("import"), "没有导入权限");
  if(/^"?ID"?,/.test(text.trimStart()))return importTable(text,name);
  if(/\.csv$/i.test(name)&&!/^("?当前租客信息"?,|workspace_id,account_id,time,entity,json)/.test(text.trimStart()))
    throw Error("CSV 表头无效，请使用在租、退租或维修表，勿增加或调换栏目");
  const turn=epoch,original=state,source=state.db;
  const changes = decodeFile(scope, text.trim(),source);
  const core=/^"?当前租客信息"?,/.test(text.trim());
  const plan=planImport(source,changes,Date.now()),planned=plan.batches.flat();
  const file=text.trim().startsWith("{")?JSON.parse(text):null;
  const patch=file&&(file.csvPending||file.csvIds)?backupExtras(file,state,plan.db):null;
  let secretInfo="",secretCount=0;
  if(secrets){
    check(currentBook().role==="owner"&&patch,"仅所有者可恢复完整备份");
    const {utilities,utilityDirty,added,kept}=await restoreSecrets(scope,original,plan.db,secrets);
    if(turn!==epoch||!modal.open)return;
    secretCount=added;
    if(added)Object.assign(patch,{utilities,utilityDirty});
    secretInfo="<p>水电煤新增 "+added+" 套 · 保留现有版本 "+kept+" 套</p>";
  }
  const added=patch?patch.csvPending.length-(state.csvPending||[]).length:0;
  const existing=Object.fromEntries(types.map(k=>[k,new Set(source[k].map(r=>r.uuid))]));
  const updates=planned.filter(([k,r])=>existing[k].has(r.uuid)).length;
  const count=(kind,status)=>changes.filter(([k,r])=>k===kind&&!r.is_deleted&&(!status||r.status===status)).length;
  const details=core ? "当前租客 "+count("contracts","active")+" 条 · 退租租客 "+count("contracts","closed")+" 条 · 维修 "+count("repairs")+" 条" : "";
  check(changes.length||added||file?.csvPending?.length,"备份没有可导入的记录");
  const summary=types.map(k=>[recordLabels[k],changes.filter(([t,r])=>t===k&&!r.is_deleted).length])
    .filter(([,n])=>n).map(([k,n])=>k+" "+n).join(" · ");
  const deleted=changes.filter(([,r])=>r.is_deleted).length;
  dialog(
    "确认合并",
    secretInfo+`${core?"旧版备份包含三表之外的原始字段。确认后将按旧版完整合并。<br>":""}导入到「${esc(bookTitle(currentBook()))}」${added?" · 新增未关联记录 "+added+" 条":""}<p>${details || summary}</p><p>新增 ${planned.length-updates} 条 · 更新 ${updates} 条 · 相同 ${changes.length-planned.length} 条</p>${deleted?"含已删除记录 "+deleted+" 条。":""}按关联编号合并，统计含关联房源和租客。未列出的记录保持不变。${core?"押金为合同约定金额，不会新增收退流水。":""}`,
    () => transact(async()=>{
      check(allowed("import")&&sameRecords(state.db,source)&&original.csvIds===state.csvIds&&original.csvPending===state.csvPending,"本机资料已变化，请重新核对");
      if(secrets)check(currentBook().role==="owner"&&original.utilities===state.utilities&&original.utilityDirty===state.utilityDirty,"水电煤资料已变化，请重新核对");
      if(!planned.length&&(added||secretCount)){
        if(!added){await save({...state,utilities:patch.utilities,utilityDirty:patch.utilityDirty});if(turn===epoch){modal.close();clearTimeout(timer);timer=setTimeout(sync,250)}return;}
        await save({...state,...patch});
        if(turn===epoch){clearTimeout(timer);timer=setTimeout(sync,250);pendingTable()}
        return;
      }
      return importLocal(changes,patch||{});
    },turn),
    "确认导入",
  );
}
function memberEditor(m) {
  const existing = !!m;
  const preset =
    m?.role === "admin" ? "admin" : rightsFor(m).length ? "custom" : "view";
  const identity = existing
    ? "<b>" + esc(memberName(m)) + "</b><small>" + esc(m.account) + "</small>"
    : input("account", "受邀人邮箱", "", "email");
  const options = permissionKeys
    .map(
      (k) =>
        `<label class="grant"><input type="checkbox" name="${k}" ${allows(m, k) ? "checked" : ""}><span>${permissionLabels[k]}</span></label>`,
    )
    .join("");
  dialog(
    existing ? "编辑权限" : "添加成员",
    identity +
      select(
        "preset",
        "权限方案",
        [
          ["view", "仅查看"],
          ["custom", "自定义权限"],
          ["admin", "管理员 · 全部业务和成员管理"],
        ],
        preset,
      ) +
      '<div class="grants">' +
      options +
      '</div>' +
      button("members", "返回成员列表"),
    async (v) => {
      const admin = v.preset === "admin";
      const rights = admin
        ? permissionKeys
        : permissionKeys.filter((k) => v[k] === "on");
      check(
        !rights.includes("trash") ||
          rights.includes("houses") ||
          rights.includes("repairs"),
        "删除与恢复需同时勾选房源维护或维修登记",
      );
      await post(scope.workspace_id + "/members", {
        account: m?.account || v.account.trim(),
        role: admin ? "admin" : "member",
        status: m?.status ?? 1,
        rights,
        createOnly: !existing,
      });
      await members();
    },
    existing ? "保存权限" : "发送邀请",
  );
  const form = modal.querySelector("form"),
    presetInput = form.elements.preset;
  function refresh(reset) {
    const admin = presetInput.value === "admin";
    for (const key of permissionKeys) {
      const box = form.elements[key];
      if (admin || presetInput.value === "view") box.checked = admin;
      else if (reset) box.checked = false;
      box.disabled = admin;
    }
  }
  presetInput.onchange = () => refresh(true);
  for (const k of permissionKeys)
    form.elements[k].onchange = () => {
      presetInput.value = permissionKeys.some(
        (key) => form.elements[key].checked,
      )
        ? "custom"
        : "view";
      refresh(false);
    };
  refresh(false);
}
async function members() {
  const { members: list, pending = [] } = await post(
    scope.workspace_id + "/members",
  );
  dialog(
    "成员管理",
    primary("addMember", "添加成员") +
      pending
        .map(
          (i) =>
            '<section class="member"><b>' +
            esc(i.email) +
            "</b><small>待对方确认 · " +
            permissionSummary(i) +
            "</small><small>" +
            new Date(i.expires_at).toLocaleString() +
            " 到期</small>" +
            button("cancelInvite", "撤回邀请", i.id) +
            "</section>",
        )
        .join("") +
      list
        .map((m) => {
          const own = m.user_id === scope.account_id;
          const locked = own || m.role === "owner";
          const detail = (m.status ? "" : "已停用 · ") + permissionSummary(m);
          return (
            '<section class="member"><b>' +
            esc(memberName(m)) +
            (own ? "（我）" : "") +
            "</b><small>" +
            esc(m.account) +
            "</small><small>" +
            detail +
            "</small>" +
            (own
              ? button("rename", "修改昵称", "members")
              : locked
                ? ""
                : button("editMember", "编辑权限", JSON.stringify(m)) +
                  button(
                    "toggle",
                    m.status ? "停用" : "启用",
                    JSON.stringify(m),
                  )) +
            "</section>"
          );
        })
        .join(""),
  );
}
async function deviceKey(account) {
  const data = new TextEncoder().encode(account.trim().toLowerCase());
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return (
    "trust_" +
    Array.from(bytes, (n) => n.toString(16).padStart(2, "0")).join("")
  );
}
async function updateTrust() {
  const form = document.querySelector("#auth");
  if (
    !form ||
    form.dataset.register === "true" ||
    form.dataset.migrate === "true" ||
    form.dataset.reset === "true"
  )
    return;
  const { account, otp } = form.elements,
    email = account.value;
  const trusted =
    account.validity.valid && (await storage.get(await deviceKey(email)));
  if (!form.isConnected || account.value !== email) return;
  otp.disabled = form.querySelector("#otpFields").hidden = !!trusted;
}
function pendingInvites() {
  return (session.invitations || []).filter((i) => i.expires_at > Date.now());
}
async function showInvites(body = {}) {
  const current = session;
  const turn = epoch;
  let offline = false;
  try {
    const { books, invitations } = await post("invitations", body);
    if (current !== session || turn !== epoch) return;
    current.invitations = invitations;
    if (books.some((b) => b.id === current.current)) current.books = books;
    await storage.set("session", current);
  } catch (err) {
    if (body.action || !(err instanceof TypeError)) throw err;
    offline = true;
  }
  if (current !== session || turn !== epoch) return;
  render();
  if (body.action) {
    modal.close();
    notify(
      body.action === "accept"
        ? "已加入，可在设置的「我的物业」中切换"
        : "已拒绝邀请",
    );
    return;
  }
  dialog(
    "消息中心",
    (offline ? "<small>离线中，联网后可更新和处理邀请</small>" : "") +
      (pendingInvites()
        .map(
          (i) =>
            '<section class="member"><small>房源共享邀请</small><b>' +
            esc(bookTitle(i)) +
            "</b><small>邀请人：" +
            esc(i.inviterName || "") +
            " " +
            esc(i.inviter) +
            "</small><small>" +
            roles[i.role] +
            " · " +
            permissionSummary(i) +
            "</small><small>" +
            new Date(i.expires_at).toLocaleString() +
            " 到期</small>" +
            (offline
              ? ""
              : button("review", "核对邀请", i.id) +
                button("decline", "拒绝", i.id)) +
            "</section>",
        )
        .join("") || blank("暂无新消息")),
  );
}
const resendTimes = new Map();
let otpTimer;
function updateSendButton() {
  clearTimeout(otpTimer);
  const form = document.querySelector("#auth");
  if (!form) return;
  const button = form.querySelector("[data-a=sendCode]");
  if (button.dataset.pending) return;
  const account = form.elements.account.value.trim().toLowerCase();
  const left = Math.ceil(((resendTimes.get(account) || 0) - Date.now()) / 1000);
  button.disabled = left > 0;
  button.textContent = left > 0 ? left + " 秒后重发" : "发送验证码";
  if (left > 0) otpTimer = setTimeout(updateSendButton, 500);
}
async function requestCode() {
  const form = document.querySelector("#auth");
  const account = form.elements.account.value.trim().toLowerCase();
  const btn = form.querySelector("[data-a=sendCode]");
  if (btn.disabled || !form.elements.account.reportValidity()) return;
  const migrate = form.dataset.migrate === "true";
  const reset = form.dataset.reset === "true";
  if (migrate && !form.elements.legacy.reportValidity()) return;
  const purpose = reset ? "reset" : form.dataset.register === "true" ? "register" : "login";
  btn.disabled = true;
  form.elements.otp.value = "";
  btn.dataset.pending = "1";
  btn.textContent = "发送中…";
  try {
    const result = await post(
      reset ? "reset-password-code" : migrate ? "migrate-email-code" : "send-code",
      {
        account,
        purpose,
        code: form.elements.code?.value,
        legacy: form.elements.legacy?.value,
        password:
          purpose === "login" ? form.elements.password.value : undefined,
      },
      false,
    );
    resendTimes.set(account, Date.now() + result.retry_after * 1000);
    if (
      form.isConnected &&
      form.elements.account.value.trim().toLowerCase() === account
    ) {
      form.elements.otp.focus();
      notify(reset ? "若邮箱已注册，重置邮件将发送，5 分钟内有效" : "验证邮件已发送，5 分钟内有效");
    }
  } catch (e) {
    if (form.isConnected)
      notify(e instanceof TypeError ? "无法发送，请检查网络" : e.message);
  } finally {
    delete btn.dataset.pending;
    updateSendButton();
  }
}
function bookTitle(book) {
  if (book.name !== "我的账本") return book.name;
  const owner = book.role === "owner" ? session.username : book.ownerNickname;
  return owner ? owner + "的房源" : "共享房源";
}
function profileCard(origin) {
  return '<section class="profile profileCompact"><small>我的账号</small>' +
    '<div class="profileIdentity"><b>' + esc(session.username || "…") +
    '</b><small>' + esc(session.email || "") + '</small>' +
    button("rename", "修改昵称 ›", origin, "renameLink") + '</div></section>';
}
function memberName(m) {
  return m.user_id === scope.account_id
    ? session.username
    : m.nickname || m.account.split("@")[0];
}
async function refreshBooks(payload = {}) {
  const current = session;
  const { books, profile, createdId } = await post("books", payload);
  if (current !== session) return false;
  if (!books.some((b) => b.id === scope.workspace_id)) {
    await sync();
    return false;
  }
  Object.assign(current, profile, { books });
  if (createdId) {
    await switchTo(current, createdId);
    return false;
  }
  await storage.set("session", current);
  if (current !== session) return false;
  render();
  return true;
}
function manageBooks() {
  function section(title, owned) {
    const books = session.books.filter((b) => (b.role === "owner") === owned);
    if (!books.length) return "";
    return (
      '<section class="bookGroup"><h3>' +
      title +
      "</h3>" +
      books
        .map((book) => {
          const active = scope.workspace_id === book.id;
          const info = owned
            ? "所有者"
            : roles[book.role] + " · " + permissionSummary(book);
          return row(
            esc(bookTitle(book)),
            info,
             '<div class="bookActions">'+
              (owned ? button("renameBook", "改名", book.id) : "") +
              (active
                ? '<span class="currentBook" aria-current="true">当前</span>'
                : button("switch", "切换", book.id))+"</div>",
          );
        })
        .join("") +
      "</section>"
    );
  }
  dialog(
    "我的物业",
    profileCard("books") +
      section("我创建的", true) +
      section("他人共享给我的", false) +
      '<label>新物业名称<input name="name" required maxlength="40" placeholder="例如：公寓、商铺"></label>',
    async ({ name }) => {
      await refreshBooks({ name: name.trim() });
    },
    "创建物业",
  );
}
function renameBook(id) {
  const book = session.books.find((b) => b.id === id && b.role === "owner");
  check(book, "仅所有者可以修改物业名");
  dialog(
    "修改物业名称",
    '<label>物业名称<input name="name" maxlength="40" value="' +
      esc(book.name === "我的账本" ? "" : book.name) +
      '" placeholder="' +
      esc(bookTitle({ ...book, name: "我的账本" })) +
      '"></label>',
    async ({ name }) => {
      if (await refreshBooks({ renameId: id, name: name.trim() || "我的账本" }))
        manageBooks();
    },
    "保存物业名",
    "backBooks",
  );
}
function accountPanel() {
  const pending = state.queue.length;
  const description = pending
    ? "当前物业有 " +
      pending +
      " 条待同步操作，切换后仍保存在本机，重新登录原账号后继续同步。"
    : "切换后将退出当前账号，请用另一个邮箱登录。";
  dialog(
    "切换账号",
    profileCard("account") +
      "<p>" +
      description +
      "</p>" +
      primary("logout", "使用其他账号登录"),
  );
}
function renameProfile(origin) {
  dialog(
    "修改昵称",
    '<label>账号昵称<input name="nickname" type="text" maxlength="24" autocomplete="nickname" value="' +
      esc(session.nickname ?? session.username ?? "") +
      '" placeholder="输入昵称"></label>',
    async ({ nickname }) => {
      const current = session;
      const profile = await post("profile", { nickname: nickname.trim() });
      if (current !== session) return;
      Object.assign(current, profile);
      await storage.set("session", current);
      if (current !== session) return;
      render();
      if (origin === "books") manageBooks();
      else if (origin === "members") await members();
      else if (origin === "settings") modal.close();
      else accountPanel();
    },
    "保存昵称",
  );
}
function depositManager(){
  if(modal.open)modal.close();
  page=3;render();window.scrollTo(0,0);
}
const depositLabels={receive:"实收押金",refund:"退还押金",deduct:"扣除押金"};
function depositHeader(d){
  return '<section class="bondTotal"><span>金额</span><b>¥ '+yuan(d.balance)+'</b><div>'+
    [["实收",d.received],["退还",d.refunded],["扣除",d.deducted]].map(([label,n])=>
      '<span>'+label+'<strong>¥ '+yuan(n)+'</strong></span>').join("")+'</div></section>';
}
function deposits(){
  if(!allowed("bonds"))return blank("没有查看押金流水的权限");
  const db=visibleLedger(),today=localDay();
  const list=live(db,"contracts").map(c=>({c,d:depositSummary(db,c.uuid,today)}));
  const section=(title,rows)=>!rows.length?"":group(title+" · "+rows.length)+rows.map(({c,d})=>
    row(nameOf("houses",c.house_id)+" · "+nameOf("tenants",c.tenant_id),
      esc(c.start_date)+" 起 · 约定 ¥ "+yuan(c.deposit_cents)+"<br>实收 ¥ "+yuan(d.received)+" · 余额 ¥ "+yuan(d.balance),
      button("depositDetail","管理",c.uuid))).join("");
  return (db===state.db?"":blank("仅统计可见房源"))+depositHeader(depositSummary(db,null,today))+
    section("在租",list.filter(x=>x.c.status==="active"))+
    section("退租待结清",list.filter(x=>x.c.status==="closed"&&x.d.balance))+
    section("历史租约",list.filter(x=>x.c.status==="closed"&&!x.d.balance))+
    (list.length?"":blank("暂无租约"));
}
function depositDetail(id) {
  const c=live(state.db,"contracts").find(r=>r.uuid===id);
  check(c,"合同不存在");
  const d=depositSummary(state.db,id,localDay());
  const records=live(state.db,"deposit_records").filter(r=>r.contract_id===id).sort((a,b)=>b.paid_at.localeCompare(a.paid_at));
  dialog("押金详情",'<b>'+nameOf("houses",c.house_id)+" · "+nameOf("tenants",c.tenant_id)+'</b>'+
    depositHeader(d)+'<small>'+esc(c.start_date)+' 起 · 约定 ¥ '+yuan(c.deposit_cents)+'</small>'+
    (allowed("import")?button("setBond",c.deposit_cents?"修改押金":"设置押金",id):"")+
    (allowed("collect")&&d.received<c.deposit_cents?primary("depositReceive",c.status==="closed"?"补录已收押金":"收取押金",id):"")+
    (allowed("checkout")&&d.balance>0?'<div class="bondActions">'+primary("depositRefund","退还押金",id)+button("depositDeduct","扣除押金",id)+'</div>':"")+
    '<h3>押金流水</h3>'+(records.map(r=>row(depositLabels[r.kind]+" ¥ "+yuan(r.amount_cents),esc(r.paid_at+" · "+(r.remark||"无备注")))).join("")||blank("暂无押金流水"))+
    button("depositManager","返回押金管理"));
}
function depositEntry(id,kind) {
  const c=live(state.db,"contracts").find(r=>r.uuid===id);
  check(c && allowed(kind==="receive"?"collect":"checkout"),"没有此项操作权限");
  const d=depositSummary(state.db,id,localDay());
  const max=kind==="receive"?c.deposit_cents-d.received:d.balance;
  check(max>0,"当前无可登记金额");
  dialog(kind==="receive"?(c.status==="closed"?"补录已收押金":"收取押金"):depositLabels[kind],
    "<b>"+nameOf("houses",c.house_id)+" · "+nameOf("tenants",c.tenant_id)+"</b>"+
    input("amount","金额（元）",kind==="deduct"?"":(max/100).toFixed(2),"number").replace('min="0"','inputmode="decimal" min="0.01" max="'+(max/100).toFixed(2)+'"')+
    input("paid_at","发生日期",localDay(),"date")+
    input("remark","备注（选填）","","text",false),
    v=>{
      const amount=cents(v.amount);
      check(amount>0&&amount<=max,"押金金额超出可登记范围");
      check(validDate(v.paid_at)&&v.paid_at<=localDay(),"发生日期不能晚于今天");
      return commit([["deposit_records",{uuid:uid(),contract_id:id,kind,amount_cents:amount,paid_at:v.paid_at,remark:v.remark}]]);
    },"确认"+depositLabels[kind]);
}
function conflictSummary() {
  const data=state.conflict;
  if(!data)return "";
  const labels={houses:"房源",tenants:"租客",contracts:"合同",rent_records:"租金流水",repairs:"维修",deposit_records:"押金流水"};
  const fieldLabels={room_no:"房号",management_phone:"管理处电话",name:"名称",address:"地址",area:"面积",meter_info:"表号/读数",remark:"备注",
    item:"项目",phone:"电话",id_card:"证件",status:"状态",is_deleted:"删除标记",
    base_rent_cents:"基础月租",rent_cents:"月租",deposit_cents:"押金",cost_cents:"费用",
    amount_cents:"金额",start_date:"开始日期",end_date:"结束日期",next_due_date:"下次交租日",
    pay_cycle:"付款周期",repair_date:"维修日期",paid_at:"入账日期",payer:"承担方",
    period_start:"付款起始",period_end:"付款截止",restored_from_trash:"历史恢复标记",
    house_id:"所属房源",tenant_id:"租客",contract_id:"所属合同"};
  const present=(key,v)=>v===undefined||v===null?"无":key.endsWith("_cents")?"¥ "+yuan(v):esc(Array.isArray(v)?JSON.stringify(v):v);
  const sections=(data.details||[]).slice(0,20).map(({kind,local,cloud})=>{
    const keys=new Set([...Object.keys(local||{}),...Object.keys(cloud||{})]);
    const rows=[...keys].filter(k=>k!=="uuid"&&JSON.stringify(local?.[k])!==JSON.stringify(cloud?.[k])).map(k=>
      "<li><b>"+esc(fieldLabels[k]||k)+"</b><small>本机："+present(k,local?.[k])+" · 云端："+present(k,cloud?.[k])+"</small></li>").join("");
    return '<section class="member"><b>'+esc(labels[kind]||kind)+" · "+esc(local?.name||local?.item||cloud?.name||"记录")+"</b><ul>"+rows+"</ul></section>";
  }).join("");
  return "<p>"+esc(data.reason)+"</p>"+sections;
}
function trashName(k,r) {
  if(k==="contracts")return nameOf("houses",r.house_id)+" · "+nameOf("tenants",r.tenant_id);
  if(k==="rent_records"||k==="deposit_records") {
    const c=state.db.contracts.find(c=>c.uuid===r.contract_id);
    const label=k==="rent_records"?"租金":depositLabels[r.kind];
    return esc(label+" ¥ "+yuan(r.amount_cents)+" · "+r.paid_at)+(c?" · "+nameOf("houses",c.house_id):"");
  }
  return esc(k==="houses"?houseLabel(r):r.name||r.item||recordLabels[k]);
}
function trashCounts(rows) {
  return types.map(k=>[recordLabels[k],rows.filter(([t])=>t===k).length])
    .filter(([,n])=>n).map(([label,n])=>label+" "+n+" 条").join("、");
}
function trashPreview(rows) {
  return '<section class="alarmSettingsNote"><small>'+esc(trashCounts(rows))+'</small></section>';
}
function trashOnline() {
  check(navigator.onLine,"整体处理关联资料需要联网");
  check(!busy&&!blocked&&!state.queue.length,"请先完成云端同步后再处理关联资料");
}
async function changeTrash(kind,key,mode,count,includeRelated=false) {
  trashOnline();
  // Prevent periodic sync and local edits from racing the irreversible request.
  const turn=epoch;
  trashPending=busy=true;statusText();
  clearTimeout(timer);
  try {
    await post(scope.workspace_id+(mode==="purge"?"/purge":"/trash"),{
      ...scope,kind,uuid:key,mode,cursor:state.cursor,count,includeRelated
    });
    if(turn!==epoch)return;
    // Keep unaffected cached rows and encrypted utility credentials until
    // the authoritative full snapshot has arrived.
    await save({...state,cursor:0});
    if(turn!==epoch)return;
    modal.close();
  } finally {
    if(turn===epoch) {trashPending=busy=false;statusText();}
  }
  if(turn===epoch) {
    await sync();
    if(!warning&&!blocked&&state.cursor>0)notify(mode==="purge"?"已永久删除":mode==="archive"?"已移入回收站":"已恢复资料");
  }
}
function archiveDialog(kind,key) {
  const rows=linkedRecords(state.db,kind,key), root=rows[0][1];
  const affected=rows.filter(([,r])=>!r.is_deleted);
  const block=archiveBlock(state.db,rows);
  if(block) return dialog("暂不能删除",
    '<p>'+esc(block)+'</p>'+trashPreview(rows)+
    (rows.some(([k,r])=>k==="contracts"&&!r.is_deleted&&r.status==="active")?button("focus", "查看在租合同", rows.find(([k,r])=>k==="contracts"&&!r.is_deleted&&r.status==="active")[1].uuid):button("depositManager","查看押金管理")));
  const group=affected.length>1;
  if(group&&!allowed("import")) return dialog("关联资料需要管理权限",
    "<p>此记录包含关联单据，请联系具有全部业务维护权限的管理员整体处理。</p>"+trashPreview(affected));
  return dialog(kind==="houses"?"删除房屋":"移入回收站",
    '<p>'+trashName(kind,root)+'</p>'+trashPreview(affected)+
    (group?"<p>以上资料会一起移入回收站，可整体恢复。其他房屋和租客档案不受影响。</p>":"<p>此记录可从回收站恢复，尚未永久删除。</p>"),
    ()=>group?changeTrash(kind,key,"archive",affected.length):commit([[kind,{...root,is_deleted:1}]]),
    kind==="houses"?"确定":group?"确认整体移入回收站":"确认移入回收站");
}
function restoreTrash(kind,key) {
  const rows=restoreRows(state.db,kind,key);
  const changes=trashChanges(state.db,kind,key,"restore");
  try {apply(state.db,changes,Date.now());}
  catch(e) {return dialog("暂不能恢复","<p>"+esc(e.message==="存在关联记录，请先处理关联单据"?"请先恢复关联房源、合同或租客档案，再恢复此记录。":e.message)+"</p>"+button("trash","返回回收站"));}
  if(rows.length===1)return commit(changes);
  check(allowed("import"),"整体恢复需要全部业务维护权限");
  return dialog("整体恢复资料",trashPreview(rows)+"<p>只恢复本次成组移入回收站的资料；之前已删除的记录不会恢复。已退租合同仍为历史合同。</p>",
    ()=>changeTrash(kind,key,"restore",rows.length),"确认整体恢复");
}
function purgeDialog(kind,key) {
  const rows=linkedRecords(state.db,kind,key),root=rows[0][1];
  check(currentBook().role==="owner","仅物业所有者可永久删除");
  if(rows.slice(1).some(([,r])=>!r.is_deleted)) {
    // Older closed leases appear in trash even while their ledger remains
    // live. First make the full group recoverable rather than silently purge.
    return archiveDialog(kind,key);
  }
  return dialog("永久删除",
    '<p>'+trashName(kind,root)+'</p>'+trashPreview(rows)+
    '<p>将永久删除以上资料，所有设备同步后生效。删除后无法从回收站恢复。</p>',
    ()=>changeTrash(kind,key,"purge",rows.length,true),
    "确定");
}
async function refreshPage(){
  if (!session || busy || modal.open) return;
  if (blocked && !state.denied) return act("resolve");
  const turn=epoch;
  await sync();
  if(turn!==epoch || !session) return;
  if(!modal.open)notify(warning || (state.queue.length ? "仍有待同步记录" : "已刷新"));
}
// A pull starts only at the top of a signed-in page. Never interrupt forms,
// horizontal swipes or multi-touch zoom, and do not reload the document.
let pullStart=null;
function endPull(){
  pullStart=null;
  delete main.dataset.pull;
}
main.addEventListener("touchstart", e=>{
  endPull();
  if(!session||busy||scrollY>0||modal.open||e.touches.length!==1||
     e.target.closest("input,select,textarea,nav,button,summary"))return;
  const {clientX:x,clientY:y}=e.touches[0];
  pullStart={x,y,turn:epoch};
},{passive:true});
main.addEventListener("touchmove",e=>{
  if(!pullStart)return;
  if(e.touches.length!==1||scrollY>0||modal.open)return endPull();
  const {clientX:x,clientY:y}=e.touches[0],dy=y-pullStart.y;
  if(dy<0||Math.abs(x-pullStart.x)>Math.max(12,dy))return endPull();
  if(dy<12){delete main.dataset.pull;return;}
  if(e.cancelable)e.preventDefault();
  main.dataset.pull=dy>=74?"松开刷新":"下拉刷新";
},{passive:false});
main.addEventListener("touchcancel",endPull);
main.addEventListener("touchend",()=>{
  const ready=pullStart?.turn===epoch&&main.dataset.pull==="松开刷新";
  endPull();
  if(ready)refreshPage().catch(showError);
});
// Android's edge gesture and in-page swipes share the same cancel-only path.
function houseBack() {
  if (modal.open) {
    const submit = modal.querySelector('footer [type="submit"]');
    if (submit?.disabled && !submit.dataset.blocked) return true;
    if (submit && modal.querySelector("form")?.dataset.edited &&
        !window.confirm("有未保存的修改，确定放弃并返回？")) return true;
    const cancel = modal.classList?.contains("houseDialog") ? null : modal.querySelector("footer [data-a]");
    if (cancel) cancel.click();
    else modal.close();
    return true;
  }
  if (!session || !page) return false;
  const previous = tabTrail.length > 1 ? tabTrail[tabTrail.length-2] : 0;
  act("tab",String(previous)).catch(showError);
  return true;
}

let backTouch = null;
document.addEventListener("touchstart",e=>{
  backTouch = null;
  if (e.touches.length !== 1 || (!modal.open && (!session || !page))) return;
  const {clientX:x,clientY:y,identifier}=e.touches[0];
  if (x > innerWidth*.5 || e.target.closest("input,textarea,select,[contenteditable],nav")) return;
  for(let el=e.target;el && el!==document.body;el=el.parentElement){
    if(el.scrollWidth>el.clientWidth+1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return;
  }
  backTouch={x,y,identifier,turn:epoch,tab:page,form:modal.open?modal.querySelector("form"):null};
},{passive:true});
document.addEventListener("touchmove",e=>{
  const s=backTouch;
  if (!s) return;
  const p=e.touches[0];
  if(e.touches.length!==1 || p.identifier!==s.identifier){backTouch=null;return;}
  const dx=p.clientX-s.x,dy=Math.abs(p.clientY-s.y);
  if(Math.max(Math.abs(dx),dy)<9)return;
  if(dx<dy*1.6 || dx<=0 || !e.cancelable){backTouch=null;return;}
  s.horizontal=true;
  e.preventDefault();
  endPull();
},{passive:false,capture:true});
document.addEventListener("touchcancel",()=>{backTouch=null});
document.addEventListener("touchend",e=>{
  const s=backTouch;
  backTouch=null;
  if(!s?.horizontal || e.touches.length || s.turn!==epoch || s.tab!==page ||
     s.form!==(modal.open?modal.querySelector("form"):null)) return;
  const p=e.changedTouches[0],dx=p.clientX-s.x;
  if(p.identifier!==s.identifier || dx<Math.min(104,Math.max(64,innerWidth*.2)) ||
     dx<2*Math.abs(p.clientY-s.y)) return;
  if(e.cancelable)e.preventDefault();
  endPull();
  houseBack();
},{passive:false,capture:true});

async function act(a, id) {
  if (a === "sendCode") return requestCode();
  if (a === "dismiss") return modal.close();
  if (a === "resetPassword") {
    const email = document.querySelector("#auth [name=account]")?.value || "";
    if (email.includes("@")) sessionStorage.setItem("draft", email);
    location.hash = "#reset-password";
    return authView();
  }
  if (a === "login" || a === "register") {
    if (["#migrate-email", "#reset-password"].includes(location.hash)) location.hash = "";
    return authView(a === "register");
  }
  if (!session) return;
  const db = state.db;
  switch (a) {
    case "privacy": {
      const key=privacyKey(id);
      if(localStorage.getItem(key)==="1")localStorage.removeItem(key);
      else localStorage.setItem(key,"1");
      query="";
      if(id&&modal.open&&modal.querySelector(".houseGrid")){
        modal.classList.toggle("concealed",masked(id));
        modal.querySelector(".privacy").outerHTML=privacyButton(id);
      }else if(modal.open){
        modal.close();
        if(id)await editHouse(id);
      }
      return render();
    }
    case "tab":
      window.scrollTo(0,0);
      const changed = page!==+id;
      page = +id;
      focusContract = "";
      render();
      if(changed) main.firstElementChild.classList.add("pageEnter");
      return;
    case "filter":
      filter = id;
      main.querySelectorAll(".occupancy button").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.id===id)));
      main.querySelector("#houses").innerHTML=houseList();
      return;
    case "reports":
      return reportDialog();
    case "depositManager":
      return depositManager();
    case "depositDetail":
      return depositDetail(id);
    case "depositReceive":
      return depositEntry(id,"receive");
    case "setBond": {
      const c=live(db,"contracts").find(r=>r.uuid===id);
      check(c&&allowed("import"),"请核对合同或权限");
      return dialog(c.deposit_cents?"修改押金":"设置押金",nameOf("houses",c.house_id)+" · "+nameOf("tenants",c.tenant_id)+
        input("amount","金额（元）",c.deposit_cents?c.deposit_cents/100:"","number"),v=>{
          const deposit_cents=cents(v.amount);
          check(deposit_cents>=depositSummary(state.db,id).received,"金额不能低于累计实收");
          if(deposit_cents===c.deposit_cents)return modal.close();
          return commit([["contracts",{...c,deposit_cents}]]);
        });
    }
    case "depositDeduct":return depositEntry(id,"deduct");
    case "depositRefund":
      return depositEntry(id,"refund");
    case "due":
      return dueDialog();
    case "focus":
      modal.close();
      window.scrollTo(0,0);
      focusContract = id;
      page = 1;
      return render();
    case "cloudUtilities": return chooseUtilities(id,true);
    case "localUtilities": return chooseUtilities(id,false);
    case "house":
      return edit("houses", id);
    case "repair":
      return edit("repairs", id);
    case "contract":
      return sign(id);
    case "editContract":
      return editContract(id);
    case "pay":
    case "close": {
      const c = active(db).find((r) => r.uuid === id),
        close = a === "close";
      return dialog(
        close ? "结清退租" : "是否确定收租？",
        nameOf("houses", c.house_id) +
          (close
            ? input("amount", "实收尾款（元）", "", "number", false)
            : ` · 本期 ${c.next_due_date} 起，实收 ¥ ${yuan(c.rent_cents * c.pay_cycle)}`),
        (v) =>
          commit(payment(c, uid(), localDay(), close ? cents(v.amount || "0") : null)),
        close ? "结清并释放房源" : "确定收租",
      );
    }
    case "delete": {
      const [kind,key]=id.split(":");
      return archiveDialog(kind,key);
    }
    case "restore": {
      const [kind,key]=id.split(":");
      return restoreTrash(kind,key);
    }
    case "purge": {
      const [kind,key]=id.split(":");
      return purgeDialog(kind,key);
    }
    case "trash":
      return dialog(
        "回收站",
        '<div class="trashList">' + types
          .flatMap((k) =>
            db[k]
              .filter((r) => inTrash(k,r))
              .map((r) =>
                row(
                  trashName(k,r),
                  (k === "contracts"
                    ? (r.status==="closed"?"已退租":"已删除合同") + " · " + esc(r.start_date) + " 至 " + esc(r.end_date)
                    : recordLabels[k]+" · "+(r.deleted_at ? new Date(r.deleted_at).toLocaleDateString() : "已移入回收站"))+
                    (linkedRecords(db,k,r.uuid).length>1?" · 关联："+esc(trashCounts(linkedRecords(db,k,r.uuid).slice(1))):""),
                  (button("restore", "恢复", k + ":" + r.uuid) || '<button type="button" disabled title="当前账号没有该记录的恢复权限">无恢复权限</button>') + (currentBook().role === "owner" ? button("purge", "删除", k + ":" + r.uuid, "danger") : ""),
                ),
              ),
          )
          .join("") + '</div>',
      );
    case "account":
      return accountPanel();
    case "rename":
      return renameProfile(id);
    case "renameBook":
      return renameBook(id);
    case "backBooks":
      return manageBooks();
    case "books":
      if (navigator.onLine)
        try {
          if (!(await refreshBooks())) return;
        } catch (e) {
          if (!(e instanceof TypeError)) throw e;
        }
      return manageBooks();
    case "switch":
      return switchTo(session, id);
    case "recovery":
      check(allowed("import"),"没有恢复权限");
      return dialog("备份恢复",button("import","导入备份文件"));
    case "sync":
      if(blocked&&!state.denied)return act("resolve");
      requestFullSync();
      return;
    case "dataTools":
      return dataTools();
    case "inbox":
      return showInvites();
    case "decline":
      return showInvites({ action: "decline", id });
    case "review": {
      const i = session.invitations.find((x) => x.id === id);
      check(i, "邀请已失效");
      return dialog(
        "确认房源共享邀请",
        "<b>" +
          esc(bookTitle(i)) +
          "</b><small>邀请人：" +
          esc(i.inviter) +
          "</small><small>" +
          roles[i.role] +
          " · " +
          permissionSummary(i) +
          '</small><label>邀请确认码<input name="inviteCode" required inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="邀请邮件中的 6 位数字"></label>',
        (v) => showInvites({ id, action: "accept", code: v.inviteCode }),
        "确认加入",
      );
    }
    case "cancelInvite":
      await post(scope.workspace_id + "/members", { cancelId: id });
      return members();
    case "members":
      return members();
    case "addMember":
      return memberEditor();
    case "editMember":
      return memberEditor(JSON.parse(id));
    case "toggle": {
      const m = JSON.parse(id);
      await post(scope.workspace_id + "/members", {
        account: m.account,
        role: m.role,
        rights: rightsFor(m),
        status: 1 - m.status,
      });
      return members();
    }
    case "resolve":
      return dialog(
        "同步已暂停",
        `<p>本机有 ${state.queue.length} 条操作未同步。${allowed("export") ? "请先导出本机副本。" : "可联系管理员调整权限。"}放弃后无法恢复。</p>` +
          conflictSummary() + button("json", "导出本机副本"),
        async () => {
          const { db, rev, membership } = await post(
            scope.workspace_id + "/sync",
            {
              ...scope,
              cursor: 0,
              clock: Date.now(),
            },
          );
          validate(db);
          await updateMembership(membership);
          await save({
            ...state,
            queue: [],
            verifyImport:false,
            denied: false,
            conflict: null,
            cursor: rev,
            db,
            last: Date.now(),
          });
          modal.close();
          blocked = false;
          warning = "";
          reminders();
          render();
        },
        "放弃本机修改并重新下载",
      );
    case "saveTable": return saveTable(id);
    case "pendingTable": return pendingTable(Number(id||0));
    case "legacyExcel":return dialog("旧版 Excel",button("oldBook","2.0.29–35 · 含押金","29")+button("oldBook","2.0.27–28 · 不含押金","27"));
    case "oldBook":return exportWorkbook(+id);
    case "secureBackup":return secureDialog();
    case "xlsx":return exportWorkbook();
    case "json":
    case "csv":
      return exportData(a === "csv");
    case "import": {
      const f = document.createElement("input");
      f.type = "file";
      f.accept = ".xlsx,.csv,.json";
      const turn = epoch;
      const form=modal.querySelector("form");
      f.onchange = async () => {
        try {
          if (f.files[0]) {
            // Resolve public IDs against the signed-in ledger before preview.
            if(navigator.onLine){
              const limit=Date.now()+12000;
              while(busy && turn===epoch && Date.now()<limit)await new Promise(r=>setTimeout(r,80));
              if(turn!==epoch||!modal.open||!form.isConnected)return;
              check(!busy&&!blocked,"请等待本次同步完成后再导入");
              await requestFullSync();
              if(turn!==epoch||!modal.open||!form.isConnected)return;
              check(!blocked&&!fullRequested&&!state.queue.length&&state.csvVerified,"云端编号未核对，请同步后再导入");
            }else check(state.csvVerified,"首次导入请先联网读取云端编号");
            if(/\.xlsx$/i.test(f.files[0].name)){
              const bytes=await f.files[0].arrayBuffer();
              if(turn===epoch)await importWorkbook(bytes);
              return;
            }
            const body = await f.files[0].text();
            if (turn === epoch) await importData(body,f.files[0].name);
          }
        } catch (e) {
          showError(e);
        }
      };
      return f.click();
    }
    case "alarmSettings":
      return editAlarm();
    case "permissions": {
      const result = modal.querySelector("#permissionResult");
      if (result && native) {
        result.textContent = await bridge("permissions");
        if (result.isConnected) await reminders();
      }
      return;
    }
    case "logout": {
      const token = session.access_token;
      sessionStorage.removeItem("draft");
      await switchTo(null);
      fetch(API + "/api/logout", {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
      }).catch(() => {});
    }
  }
}
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-a]");
  if (el) act(el.dataset.a, el.dataset.id || "").catch(showError);
});
document.addEventListener("input", (e) => {
  if (e.target.form?.id === "auth" && e.target.name === "account")
    updateTrust().catch(showError);
  if (e.target.name === "account" && e.target.form?.id === "auth") {
    e.target.form.elements.otp.value = "";
    updateSendButton();
  }
  if (e.target.id === "search") {
    query = e.target.value;
    document.querySelector("#houses").innerHTML = houseList();
  }
  if (e.target.name === "repairHouse") {
    repairHouse = e.target.value;
    render();
  }
});
document.addEventListener("submit", async (e) => {
  if (e.target.id !== "auth") return;
  e.preventDefault();
  const v = Object.fromEntries(new FormData(e.target)),
    register = e.target.dataset.register === "true";
  const btn = e.target.querySelector(".primary");
  btn.disabled = true;
  try {
    if (e.target.dataset.migrate === "true") {
      await post("migrate-email", v, false);
      sessionStorage.setItem("draft", v.account);
      location.hash = "";
      authView();
      notify("迁移成功，请使用邮箱登录");
      return;
    }
    if (e.target.dataset.reset === "true") {
      check(v.password === v.confirmPassword, "两次输入的新密码不一致");
      await post("reset-password", {account:v.account,password:v.password,otp:v.otp}, false);
      await storage.remove(await deviceKey(v.account));
      sessionStorage.setItem("draft", v.account);
      location.hash = "";
      authView();
      notify("密码已重置，其他设备已退出，请重新登录");
      return;
    }
    const key = await deviceKey(v.account);
    v.trust_device = true;
    if (!register && !v.otp) v.device_token = await storage.get(key);
    const result = await post(register ? "register" : "login", v, false);

    if (result.device_token) await storage.set(key, result.device_token);
    else await storage.remove(key);
    delete result.device_token;
    sessionStorage.removeItem("draft");
    await switchTo(result);
  } catch (err) {
    if (err.status === 428) {
      await storage.remove(await deviceKey(v.account));
      await updateTrust();
    }
    if (err instanceof TypeError) {
      if (register) sessionStorage.setItem("draft", v.account);
      notify(
        register
          ? "未连接服务器，仅暂存账号，请联网后重试"
          : "连接失败，请检查网络",
      );
    } else showError(err);
  } finally {
    btn.disabled = false;
  }
});
window.addEventListener("hashchange", () => {
  if (!session) authView();
});
storage
  .get("session")
  .then((s) => switchTo(s))
  .catch(showError);
