const main = document.querySelector("main"),
  modal = document.querySelector("dialog"),
  toast = document.querySelector("output");
let page = 0,
  filter = "",
  query = "",
  focusContract = "",
  noticeTimer,
  repairHouse = "";
const labels = ["首页", "收租", "维修", "押金", "设置"];
const roles = { owner: "所有者", admin: "管理员", member: "成员" };
const paths = [
  "M3 10 12 3l9 7v11h-6v-7H9v7H3Z",
  "M3 7h17v13H3zM3 7V5l14-2v4M21 12h-6v4h6Z",
  "M14 5a6 6 0 0 0-7 7L2 17l5 5 5-6a6 6 0 0 0 7-8l-4 4-4-4Z",
  "M12 2 3 6v5c0 5 4 9 9 11 5-2 9-6 9-11V6ZM9 7l3 4 3-4m-6 4h6m-6 3h6m-3-3v6",
  "M5 6h14M5 12h14M5 18h14M9 4v4m6 2v4m-6 2v4",
  "M4 21V7l9-4v18M13 10h7v11M8 10h1m-1 4h1m-1 4h1M2 21h20",
];
const icon = (i) => `<svg viewBox="0 0 24 24"><path d="${paths[i]}"/></svg>`;
const esc = (x) =>
  String(x ?? "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const yuan = (n) =>
  (n / 100).toLocaleString("zh-CN", { maximumFractionDigits: 2 });
const sum = (rows, key) => rows.reduce((n, r) => n + r[key], 0);
function allowed(key) {
  return allows(currentBook(), key);
}
function button(a, label, id = "", cls = "") {
  const key = {
    contract: "lease",
    editContract: "import",
    pay: "collect",
    close: "checkout",
    delete: "trash",
    restore: "trash",
    import: "import",
    xlsx: "export",
    csv: "export",
    json: "export",
  }[a];
  if (key && !allowed(key)) return "";
  if (
    !id &&
    ((a === "house" && !allowed("houses")) ||
      (a === "repair" && !allowed("repairs")))
  )
    return "";
  if (a === "restore") {
    const kind = id.split(":")[0];
    // Restoring contracts and associated financial records requires the
    // full data-write permission recognised by mayWrite on the server.
    if (!allowed("import") && !allowed(kind)) return "";
  }
  return `<button type="button" data-a="${a}" data-id="${esc(id)}" class="${cls}">${label}</button>`;
}
const primary = (a, label, id) => button(a, label, id, "primary");
const blank = (t) => `<div class="blank">${t}</div>`;
function privacyKey(id=""){return "hide:"+scope?.account_id+":"+scope?.workspace_id+":"+id}
function masked(id=""){
  try{return localStorage.getItem(privacyKey())==="1" || (!!id&&localStorage.getItem(privacyKey(id))==="1")}catch{return false}
}
function eyeGlyph(hidden){
  return '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M2 12Q12 -4 22 12Q12 28 2 12Z"/><circle cx="12" cy="12" r="3"/>'+(hidden?'<path d="M3 3L21 21"/>':'')+'</svg>';
}
function privacyButton(id=""){
  return '<button type="button" class="privacy" data-a="privacy" data-id="'+esc(id)+'" aria-label="'+(masked(id)?"显示":"隐藏")+'房源信息">'+eyeGlyph(masked(id))+'</button>';
}
const nameOf = (k, id) => {
  const r=state.db[k].find(x=>x.uuid===id);
  return masked(id)?"••••":esc(k==="houses"&&r?houseLabel(r):r?.name);
};
const group = (title, action = "") =>
  `<div class="row"><h2>${title}</h2>${action}</div>`;
const row = (title, detail, action = "") =>
  `<article class="row"><div><b>${title}</b><small>${detail}</small></div><div>${action}</div></article>`;
function notify(s) {
  toast.hidden = false;
  toast.textContent = s;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => (toast.hidden = true), 3600);
}
function showError(e) {
  if (e.name !== "AbortError") {
    const error = modal.querySelector(".error");
    if (modal.open && error) error.textContent = e.message;
    else notify(e.message);
  }
}
function statusText() {
  const el=modal.querySelector("#syncInfo");
  if(el && state) el.textContent=(warning || (busy?"后台同步中":Object.keys(state.utilityDirty||{}).length?"水电煤待上传":state.verifyImport||(state.csvPending?.length&&!state.csvVerified)?"等待核对":(state.queue.length?"待上传 "+state.queue.length+" 条":state.last?"已同步":"等待同步")))+
    (state.last?" · "+new Date(state.last).toLocaleString("zh-CN",{month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false}):"");
}
function authView(register = false) {
  const migrate = !register && location.hash === "#migrate-email";
  const reset = !register && location.hash === "#reset-password";
  const draft = sessionStorage.getItem("draft") || "";
  if (!draft.includes("@")) sessionStorage.removeItem("draft");
  main.innerHTML = `<section class="login"><div class="brand">${icon(5)} 房管家</div>
 
 <form id="auth" data-register="${register}" data-migrate="${migrate}" data-reset="${reset}"><h2>${reset ? "重置密码" : migrate ? "旧账号迁移到邮箱" : register ? "邮箱注册" : "邮箱登录"}</h2>
 ${migrate ? input("legacy", "原账号") : ""}
 <label>邮箱地址<input name="account" type="email" autocomplete="username" required maxlength="150" placeholder="请输入邮箱地址" value="${esc(draft.includes("@") ? draft : "")}"></label>
 ${input("password", reset ? "新密码（至少 8 位）" : "密码（至少 8 位）", "", "password")}
 ${reset ? input("confirmPassword", "确认新密码", "", "password") : ""}
 ${register ? input("code", "注册邀请码", "", "text", false) : ""}
 <div id="otpFields"><label for="otp">邮箱验证码</label>
 <div class="otp"><input id="otp" name="otp" type="text" autocomplete="one-time-code" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" required placeholder="6 位验证码">
 ${button("sendCode", "发送验证码")}</div></div>
 ${migrate||reset?"":'<label class="rememberDevice"><input type="checkbox" name="trust">信任此设备，下次免邮箱验证</label>'}
 <button class="primary">${reset ? "确认重置密码" : migrate ? "确认迁移" : register ? "注册并登录" : "登录"}</button>
 <div class="authLinks">${button(register || migrate || reset ? "login" : "register", register || migrate || reset ? "返回登录" : "注册新账号")}
 ${!register && !migrate && !reset ? button("resetPassword", "忘记密码？") : ""}</div></form></section>`;
  updateSendButton();
  updateTrust().catch(showError);
}
function city() {
  // Decorative perspective drawing, independent of real property counts.
  const towers = [[4,42,28,12],[45,23,30,14],[90,12,31,15],[137,47,20,9]];
  return '<svg class="city" viewBox="0 0 168 88" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.15" stroke-linejoin="round">'+
    towers.map(([x,y,w,d])=>`<g transform="translate(${x} ${y})">
      <path d="M0 ${88-y}V0L${w} -9l${d} 5V${88-y}M${w} -9V${88-y}"/>
      ${Array.from({length:Math.floor((88-y)/11)},(_,j)=>
        `<path d="M4 ${5+11*j}l${w-8} -6v6L4 ${11+11*j}Z M${w+4} ${11*j}v6"/>`).join("")}
    </g>`).join("")+'</svg>';
}
// Keep the visual position between renders, including a second tap in flight.
let islandMotion;
function positionIslands(nav, target) {
  const orb = nav?.querySelector?.(".islandOrb");
  if (!orb?.style) return;
  const buttons = Array.from(nav.querySelectorAll("button"));
  const prev = islandMotion;
  const from = prev?.position ?? target;
  const distance = Math.abs(target - from);
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const duration = reduced || distance < .001 ? 0 : 340 + distance * 32;
  const start = performance.now();
  const motion = islandMotion = {position:from, face:prev?.face ?? target, lift:prev?.lift || 0};
  const initialLift = motion.lift;
  let shown;
  function draw(now) {
    if (islandMotion !== motion || !nav.isConnected) return;
    const t = duration ? Math.min(1, Math.max(0,(now-start)/duration)) : 1;
    const ease = t*t*(3-2*t);
    const x = motion.position = from + (target-from)*ease;
    const lift = motion.lift = initialLift*(1-t) + (1-initialLift/2)*Math.sin(Math.PI*t);
    const center = (x+.5)*100/buttons.length;
    nav.style.setProperty("--island-center",center+"%");
    orb.style.transform = "translate(-50%,"+(-3-12*lift)+"px) scale("+(1+.045*lift)+")";
    if (t >= .5) motion.face = target;
    if (shown !== motion.face) {
      shown = motion.face;
      orb.innerHTML = buttons[shown].innerHTML;
    }
    const flip = prev?.face === target ? 1 : Math.abs(Math.cos(Math.PI*t));
    orb.firstElementChild.style.opacity = Math.min(1, 3*flip);
    orb.querySelector("svg").style.transform = "scaleX("+flip+")";
    buttons.forEach((b,i)=>{
      b.firstElementChild.style.opacity = Math.max(0, Math.min(1,(Math.abs(i-x)-.55)*3));
    });
    if (t < 1) requestAnimationFrame(draw);
  }
  draw(start);
}

// Keep at most one entry per tab, scoped to the current login and workspace.
let tabTrail = [], trailEpoch = -1;
function renderPage(){
  try{return [home,rents,repairs,deposits,settings][page]()}
  catch(error){
    console.error("Page render failed",page,error?.name);
    return blank("页面暂时无法显示，其他功能仍可使用")+button("tab","重新加载",page);
  }
}
function render() {
  if (!session || trailEpoch!==epoch) { tabTrail=[]; trailEpoch=epoch; }
  if (session) {
    const seen=tabTrail.indexOf(page);
    if (seen<0) tabTrail.push(page);
    else tabTrail.length=seen+1;
  }
  if (!session) { islandMotion = undefined; return authView(); }
  main.innerHTML = `<div class="appPage ${["homePage","rentsPage","repairsPage","depositPage","settingsPage"][page]}">${page?headerBar():""}


 ${blocked ? button("resolve", "同步暂停 · " + esc(warning || "核对版本冲突"), "", "alert") : ""}
 ${masked()&&page>0&&page<4?blank("房源信息已隐藏"):renderPage()}
 <nav aria-label="主导航" class="islandNav">
   <div class="islandTrack" aria-hidden="true"><span class="islandOrb"></span></div>
   ${labels.map((l,i)=>button("tab", '<span class="islandLabel">'+icon(i)+l+'</span>', i, page===i?"selected":"")).join("")}
 </nav></div>`;
  main.querySelector("nav .selected")?.setAttribute("aria-current","page");
  positionIslands(main.querySelector(".islandNav"),page);
  statusText();
  refreshAlarmSummary();
}
async function refreshAlarmSummary(){
  const label=main.querySelector("#alarmSummary");
  if(!label||!window.HouseBridge?.supportsAlarmSound?.())return;
  const alarm=alarmSettings();
  label.textContent=alarm.time+" · 检查中";
  const status=await bridge("alarmStatus",alarm.alarmSound?"alarm":"notification").catch(()=>"");
  if(!label.isConnected)return;
  const issue=!status||status==="error"?"请检查权限":
    status.includes("通知未开启")?"通知未开启":status.includes("通道已关闭")?"通道已关闭":
    status.includes("静音")||status.includes("铃声未开启")?"请检查铃声":
    status.includes("可能延迟")?"提醒可能延迟":status.includes("后台可能受限")?"后台可能受限":"已开启";
  label.textContent=alarm.time+" · "+issue;
}
window.addEventListener("focus",()=>{if(session&&page===4)void refreshAlarmSummary()});
function dueGroups(contracts, today) {
  const alarm = alarmSettings(),
    rentLimit = day(today, alarm.rentDays),
    endLimit = day(today, alarm.endDays);
  return [
    {
      label: "应收租金",
      field: "next_due_date",
      items: contracts.filter(
        (c) => c.next_due_date <= rentLimit && c.next_due_date <= c.end_date && !handoverDay(c),
      ),
    },
    {
      label: "合同到期",
      field: "end_date",
      items: contracts.filter((c) => c.end_date <= endLimit),
    },
  ].filter((g) => g.items.length);
}
function dueDialog() {
  const today = localDay();
  const sections = dueGroups(active(visibleLedger()), today)
    .map(({ label, field, items }) => {
      const rent = field === "next_due_date";
      return (
        '<section class="dueGroup"><h3>' +
        label +
        "（" +
        items.length +
        "）</h3>" +
        items
          .sort((a, b) => a[field].localeCompare(b[field]))
          .map((c) => {
            const date = c[field],
              days = (Date.parse(date) - Date.parse(today)) / 86400000;
            const status =
              days < 0
                ? (rent ? "逾期" : "已到期") + -days + " 天"
                : days === 0
                  ? "今天"
                  : days + " 天后";
            return button(
              "focus",
              "<span><b>" +
                nameOf("houses", c.house_id) +
                " · " +
                nameOf("tenants", c.tenant_id) +
                "</b><small>" +
                date +
                (rent
                  ? " 应收 ¥ " + yuan(rentQuote(c).amount)
                  : " 到期") +
                '</small></span><em class="' +
                (days <= 0 ? "urgent" : "") +
                '">' +
                status +
                "</em>",
              c.uuid,
              "dueItem",
            );
          })
          .join("") +
        "</section>"
      );
    })
    .join("");
  dialog("到期通知", sections || blank("暂无到期或应收提醒"));
}
function dueSummary(alerts, today) {
  const items = alerts.flatMap(g => g.items.map(c => ({ c, field: g.field, label: g.label })));
  items.sort((a, b) => a.c[a.field].localeCompare(b.c[b.field]));
  const first = items[0];
  const days = Math.round((Date.parse(first.c[first.field]) - Date.parse(today)) / 86400000);
  const when = days < 0 ? "逾期 " + (-days) + " 天" : days === 0 ? "今天" : days + " 天后";
  return '<i aria-hidden="true"></i><span class="dueSummary"><b>' +
    nameOf("houses", first.c.house_id) + " · " + esc(first.label) +
    '</b><small>' + esc(when) + " · " + esc(first.c[first.field]) +
    (items.length > 1 ? " · 另有 " + (items.length - 1) + " 项提醒" : "") + '</small></span>';
}
function visibleLedger(){
  const db=readLedger();
  const hidden=new Set(live(db,"houses").filter(h=>masked(h.uuid)).map(h=>h.uuid));
  if(!hidden.size)return db;
  const contracts=db.contracts.filter(c=>!hidden.has(c.house_id));
  const visible=new Set(contracts.map(c=>c.uuid));
  return {...db,contracts,repairs:db.repairs.filter(r=>!hidden.has(r.house_id)),
    rent_records:db.rent_records.filter(r=>visible.has(r.contract_id)),
    deposit_records:db.deposit_records.filter(r=>visible.has(r.contract_id))};
}
function editAlarm() {
  const alarm = alarmSettings(),
    turn = epoch;
  const soundOption=!!window.HouseBridge?.supportsAlarmSound?.();
  const choices = [
    0, 1, 2, 3, 4, 5, 6, 7, 10, 14, 15, 20, 21, 30, 45, 60, 90, 120, 180, 365,
  ].map((n) => [n, n ? "提前 " + n + " 天" : "当天"]);
  function dayChoice(key, label, value) {
    const standard = choices.some(([n]) => n === value);
    return (
      '<div class="dayChoice">' +
      select(
        key,
        label,
        [...choices, ["custom", "自定义天数"]],
        standard ? value : "custom",
      ) +
      '<label class="customDays" hidden>提前天数（0–365）<input name="' +
      key +
      'Custom" aria-label="' +
      label +
      '提前天数" type="number" inputmode="numeric" required min="0" max="365" step="1" placeholder="请输入天数" value="' +
      (standard ? "" : value) +
      '"></label></div>'
    );
  }
  const times = ["07:00", "08:00", "09:00", "12:00", "18:00", "20:00"];
  dialog(
    "闹钟",
    '<label class="alarmChoice"><input type="checkbox" name="enabled" ' +
      (alarm.enabled ? "checked" : "") +
      ">开启定时提醒</label>" +
      '<div class="alarmFields"><div class="fullRow">' +
      input("alarmTime", "提醒时间", alarm.time, "time") +
      '<div class="alarmPresets" role="group" aria-label="常用提醒时间">' +
      times
        .map(
          (time) =>
            '<button type="button" data-time="' +
            time +
            '">' +
            time +
            "</button>",
        )
        .join("") +
      "</div></div>" +
      dayChoice("rentDays", "应收租金", alarm.rentDays) +
      dayChoice("endDays", "合同到期", alarm.endDays) +
      "</div>" +
      (soundOption?'<label class="alarmChoice"><input type="checkbox" name="alarmSound" '+(alarm.alarmSound?"checked":"")+'>使用手机闹钟铃声</label>'+
        '<small>关闭时使用普通通知音。铃声和音量由手机系统控制。</small>':"")+
      (native
        ? '<section class="alarmStatusCard" aria-label="系统通知状态">' +
          '<div class="alarmStatusHeader"><strong>系统通知状态</strong>' +
          (soundOption?button("alarmPreview","试听","","alarmRefresh"):"")+
          button("permissions", "检查权限", "", "alarmRefresh") + "</div>" +
          '<small id="permissionResult" role="status" aria-live="polite"></small>' +
          (soundOption?'<div class="alarmLinks">'+
            button("alarmSettingsSystem","通知与铃声","","alarmRefresh")+
            button("alarmBackground","后台活动","","alarmRefresh")+
            button("alarmStartup","系统设置","","alarmRefresh")+"</div>"+
            "<small>在应用信息 → 耗电管理中允许后台活动。自启动需手动核对，OPPO 请在系统设置 → 应用 → 自启动中允许本应用。</small>"+
            "<small>强行停止会取消提醒。请重新打开房管家恢复后续排程，错过的时间不会补响。</small>":"")+
          "</section>"
        : ""),
    async (v) => {

      const next = {
        enabled: !!v.enabled,
        alarmSound: soundOption?!!v.alarmSound:!!alarm.alarmSound,
        time: v.alarmTime || alarm.time,
        rentDays: +(v.rentDays === "custom" ? v.rentDaysCustom : v.rentDays),
        endDays: +(v.endDays === "custom" ? v.endDaysCustom : v.endDays),
      };
      check(
        /^([01]\d|2[0-3]):[0-5]\d$/.test(next.time) &&
          [next.rentDays, next.endDays].every(
            (n) => Number.isInteger(n) && n >= 0 && n <= 365,
          ),
        "请检查时间和提醒天数",
      );
      await transact(()=>save({ ...state, alarm: next }),turn);
      if (turn !== epoch) return;
      await reminders(true);
      if (turn !== epoch) return;
      modal.close();
      render();
      notify("提醒设置已保存");
    },
    "保存设置",
  );
  const fields = modal.querySelector("form").elements;
  const { enabled, alarmTime } = fields;
  if(soundOption){
    const result=modal.querySelector("#permissionResult");
    let revision=0;
    const refresh=async()=>{
      const current=++revision;
      const text=await bridge("alarmStatus",fields.alarmSound.checked?"alarm":"notification");
      if(current===revision&&result.isConnected)result.textContent=text;
    };
    fields.alarmSound.onchange=refresh;
    const resume=()=>{if(!document.hidden&&result.isConnected)void refresh()};
    document.addEventListener("visibilitychange",resume);
    window.addEventListener("focus",resume);
    modal.addEventListener("close",()=>{
      document.removeEventListener("visibilitychange",resume);
      window.removeEventListener("focus",resume);
    },{once:true});
    void refresh();
  }
  const presets = modal.querySelectorAll("[data-time]");
  function updateTime() {
    alarmTime.disabled = !enabled.checked;
    for (const btn of presets) {
      btn.disabled = alarmTime.disabled;
      btn.setAttribute(
        "aria-pressed",
        String(btn.dataset.time === alarmTime.value),
      );
    }
  }
  for (const btn of presets)
    btn.onclick = () => {
      alarmTime.value = btn.dataset.time;
      updateTime();
    };
  enabled.onchange = alarmTime.oninput = updateTime;
  updateTime();
  for (const key of ["rentDays", "endDays"]) {
    const choice = fields[key],
      custom = fields[key + "Custom"];
    choice.onchange = () => {
      custom.disabled = custom.parentElement.hidden = choice.value !== "custom";
    };
    choice.onchange();
  }
}
function dataTools() {
  dialog("数据与备份",
    row("云数据同步",'<span id="syncInfo" aria-live="polite"></span>',button("sync","立即同步"))+
    (allowed("export")?'<article class="row"><b>数据导出</b><div class="exportButtons">'+
      button("xlsx","Excel")+button("json","JSON")+'</div></article>':"")+
    (currentBook().role==="owner"?row("加密完整备份","",button("secureBackup","创建备份")):"")+
    (state.csvPending?.length?row("未关联记录",state.csvPending.length+" 条",button("pendingTable","查看记录")):"")+
    (allowed("import")?row("备份恢复","",button("recovery","选择备份")):""));
}
function input(name, label, value = "", type = "text", required = true) {
  const cleanLabel = label.replace("（选填）", "");
  const placeholders = { name: cleanLabel==="小区名"?"小区名":cleanLabel.includes("房源")?"请输入房源名称":"请输入姓名", phone: "请输入手机号码", id_card: "请输入证件号码", address: "请输入详细地址", item: "请输入维修项目", remark: "请输入备注", area: "请输入面积", amount: "请输入金额", cost: "请输入金额" };
  const placeholder = ["date", "number"].includes(type) ? "" : (placeholders[name] || "");
  return `<label class="fieldLabel field-${name}"><span class="fieldTitle">${esc(cleanLabel)}</span><input name="${name}" type="${type}" placeholder="${esc(placeholder)}" value="${esc(value)}" maxlength="150" ${type === "number" ? 'min="0" step="0.01"' : ""} ${required ? "required" : ""}></label>`;
}
function select(name, label, options, value) {
  return `<label>${label}<select name="${name}">${options.map(([k, l]) => `<option value="${esc(k)}" ${k == value ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>`;
}
const houseOptions = () =>
  live(state.db, "houses").filter(h=>!masked(h.uuid)).map((h) => [h.uuid, houseLabel(h)]);
// Android encrypts each row with its full key as authenticated data.
// Force-stop does not guarantee pause events, so persist edits on input.
function bindAndroidDraft(form,target){
  if(!target||!window.HouseBridge||!scope)return;
  const turn=epoch,key=scope.account_id+"_draft:"+scope.workspace_id+":"+target;
  const fields=Object.create(null);
  // An edit on an unrelated page must not invalidate this record's draft.
  const id=target.split(":").at(-1);
  const lease=state.db.contracts.find(row=>row.uuid===id);
  const revision=JSON.stringify([
    lease?.version,
    lease && state.db.tenants.find(row=>row.uuid===lease.tenant_id)?.version,
    state.db.houses.find(row=>row.uuid===id)?.version,
    state.utilities?.[id]?.iv,
    ...(target.startsWith("deposit:")||target.startsWith("checkout:")?
      state.db.deposit_records.filter(row=>row.contract_id===id).map(row=>[row.uuid,row.version]):[])
  ]);
  let restoring=false,discarded=false;
  const call=(action,text="")=>HouseBridge.call(action,key,text);
  const activeForm=()=>epoch===turn&&modal.open&&form.isConnected&&!discarded;
  const nameOfField=el=>el.name||el.id;
  const removeDraft=()=>{
    if(call("remove")!=="ok")notify("清除草稿失败");
  };
  form.discardDraft=()=>{
    if(discarded)return;
    discarded=true;
    removeDraft();
  };
  function capture({target:el}){
    if(restoring||!activeForm()||el.disabled||!el.matches("input,select,textarea")||!nameOfField(el))return;
    fields[nameOfField(el)]=el.type==="checkbox"?el.checked:el.value;
    for(const name of ["house_id","start_date","end_date","rent","paid_at"]){
      const control=form.elements.namedItem(name);
      if(control&&!control.disabled)fields[name]=control.value;
    }
    const data=JSON.stringify({revision,fields});
    if(data.length>48000||call("set",data)!=="ok")notify("草稿未保存，请勿关闭页面");
  }
  form.addEventListener("input",capture);
  form.addEventListener("change",capture);
  // Wait for the form to populate utility fields and lock paid lease terms.
  queueMicrotask(()=>{
    if(!activeForm()||form.dataset.edited)return;
    try{
      const raw=call("get");
      if(!raw)return;
      const saved=JSON.parse(raw);
      if(saved.revision!==revision){removeDraft();notify("原记录已更新，未套用旧草稿");return}
      const controls=Array.from(form.elements).filter(el=>!el.disabled&&el.matches("input,select,textarea"));
      const edits=Object.entries(saved.fields).map(([name,v])=>[
        controls.find(el=>nameOfField(el)===name&&(el.type!=="radio"||el.value===v)),v
      ]);
      if(edits.some(([el,v])=>!el||(el.tagName==="SELECT"&&!Array.from(el.options).some(o=>o.value===v))))return;
      restoring=true;
      for(const [el,v] of edits){
        if(el.type==="radio")el.checked=true;
        else if(el.type==="checkbox")el.checked=v;
        else el.value=v;
        fields[nameOfField(el)]=v;
        el.dispatchEvent(new Event("input",{bubbles:true}));
      }
      const note=document.createElement("small");
      note.textContent="已恢复本机草稿，尚未提交。请核对后保存。";
      form.prepend(note);
    }catch{notify("草稿读取失败，请核对已保存资料")}
    finally{restoring=false}
  });
}
function dialog(title, body, submit, label = "保存", cancelAction = "", draftTarget = "") {
  const openedDb = state.db;
  modal.recordSource = openedDb;
  modal.classList.remove("concealed");
  modal.classList.toggle("houseDialog", body.includes('class="fullRow houseContact"')); 
  modal.classList.toggle("contractDialog",body.includes('class="fullRow leaseTitle"'));
  modal.classList.toggle("entryDialog", /^(新增房源|房源详情|新签合同|添加维修|维修记录)/.test(title));
  const confirmation = title==="永久删除" || title==="删除房屋";
  modal.innerHTML =
    group(title, confirmation || cancelAction ? "" : button("dismiss", label === "确定收租" ? "取消" : "关闭")) +
    `<form id="dialogBody">${body}<div class="error"></div></form>` +
    (submit ? '<footer>'+(confirmation||cancelAction?button(cancelAction || (title==="永久删除"?"trash":"dismiss"),"取消"):"")+'<button type="submit" form="dialogBody" class="primary">'+esc(label)+'</button></footer>' : "");
  modal.classList.toggle("destructive", ["放弃草稿并退出","删除物业","退出物业","移除成员","永久删除","删除房屋","移入回收站","同步已暂停"].includes(title));
  const formNode = modal.querySelector("form");
  if (submit) {
    const markEdited = () => { formNode.dataset.edited="1"; };
    formNode.addEventListener("input",markEdited);
    formNode.addEventListener("change",markEdited);
  }
  if(submit)bindAndroidDraft(formNode,draftTarget);
  // Native HTML validation can reject an amount before onsubmit runs.
  const snapshotAmount=()=>{
    if(!draftTarget.startsWith("deposit:")||formTurn!==epoch)return;
    const [,kind,contract_id]=draftTarget.split(":");
    let amount_cents=null;
    try{amount_cents=cents(formNode.elements.amount.value)}catch{}
    return transact(()=>recordFailure("deposit",[["deposit_records",{kind,contract_id,amount_cents}]]),formTurn);
  };
  if(draftTarget.startsWith("deposit:"))formNode.addEventListener("invalid",e=>{
    if(e.target.name==="amount")void snapshotAmount();
  },true);
  const errorNode = formNode.querySelector(".error");
  errorNode.setAttribute("role", "alert");
  errorNode.setAttribute("aria-live", "assertive");
  formNode.addEventListener("input", () => { if (errorNode.textContent) errorNode.textContent = ""; });
  const formTurn=epoch;
  let submitting=false;
  formNode.onsubmit = async (e) => {
    e.preventDefault();
    if (!submit||submitting||formTurn!==epoch||!formNode.isConnected) return;
    submitting=true;
    const btn = modal.querySelector("footer button[type=submit]");
    if (btn) btn.disabled = true;
    try {
      if (confirmation || title==="整体恢复资料" || title==="移入回收站")
        check(sameRecords(openedDb,state.db), "云端资料已变更，请重新核对删除或恢复范围");
      await submit(Object.fromEntries(new FormData(e.target)));
      if(formTurn===epoch&&!modal.open)formNode.discardDraft?.();
    } catch (err) {
      if(formTurn!==epoch)return;
      await snapshotAmount();
      if(formTurn!==epoch)return;
      showError(err);
      if(errorNode.isConnected) errorNode.scrollIntoView({block:"nearest"});
      if (!confirmation && btn && modal.open) { btn.disabled = true; btn.dataset.blocked = "true"; }
    } finally {
      submitting=false;
      if (btn && btn.dataset.blocked !== "true") btn.disabled = false;
    }
  };
  formNode.addEventListener("input", () => { const btn = modal.querySelector("footer button[type=submit]"); if (btn?.dataset.blocked === "true") { btn.disabled = false; delete btn.dataset.blocked; } });
  modal.showModal();
  statusText();
  formNode.scrollTop = 0;
}
const utilityTypes = [
  ["water", "水费"],
  ["power", "电费"],
  ["gas", "燃气"],
];
function edit(kind,id){
  check(kind==="houses"||kind==="repairs","类型错误");
  return kind==="houses"?editHouse(id):editRepair(id);
}
function headerBar(homePage=false){
  const switcherLabel = esc((session.username || "我").trim().slice(0, 1).toUpperCase());
  const count = pendingInvites().length;
  const switchBook=homePage ? `<button class="switchBook" type="button" data-a="books" aria-label="切换物业" title="切换物业" aria-haspopup="dialog"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h17l-4-4M21 17H4l4 4"/></svg></button>` : "";
  const title=homePage?"资产总览":["","合同与收租","维修支出","押金管理","设置"][page];
  return `<header class="${homePage?"balanceHead":"pageHead"}"><h1>${title}</h1>
    <div class="headerTools">${switchBook}${privacyButton()}${button("account", switcherLabel, "", "avatarButton")}
 <button class="bell" type="button" data-a="inbox" aria-label="消息中心" title="消息中心"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 10a7 7 0 0 1 14 0c0 4 2 5 2 7H3c0-2 2-3 2-7ZM10 20a2.5 2.5 0 0 0 4 0M12 2v1"/></svg>${count ? '<span aria-hidden="true">' + (count > 99 ? "99+" : count) + "</span>" : ""}</button></div></header>`;
}
