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
    editContract: "lease",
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
 ${masked()&&page>0&&page<4?blank("房源信息已隐藏"):[home, rents, repairs, deposits, settings][page]()}
 <nav aria-label="主导航" class="islandNav">
   <div class="islandTrack" aria-hidden="true"><span class="islandOrb"></span></div>
   ${labels.map((l,i)=>button("tab", '<span class="islandLabel">'+icon(i)+l+'</span>', i, page===i?"selected":"")).join("")}
 </nav></div>`;
  main.querySelector("nav .selected")?.setAttribute("aria-current","page");
  positionIslands(main.querySelector(".islandNav"),page);
  statusText();
}
function dueGroups(contracts, today) {
  const alarm = alarmSettings(),
    rentLimit = day(today, alarm.rentDays),
    endLimit = day(today, alarm.endDays);
  return [
    {
      label: "应收租金",
      field: "next_due_date",
      items: contracts.filter(
        (c) => c.next_due_date <= rentLimit && c.next_due_date <= c.end_date,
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
  const sections = dueGroups(active(state.db), today)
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
                  ? " 应收 ¥ " + yuan(c.rent_cents * c.pay_cycle)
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
function home() {
  const db = state.db,
    cs = active(db),
    hs = live(db, "houses"),
    today = localDay();
  const privateHome=masked()||hs.some(h=>masked(h.uuid));
  const alerts = dueGroups(cs, today);
  const counts=[hs.length,cs.length,hs.length-cs.length];
  const filters=["","已租","空置"].map((key,i)=>
    `<button type="button" data-a="filter" data-id="${key}" aria-label="${key||"全部"}" aria-pressed="${filter===key}">${key||"全部"}<b>${counts[i]}</b></button>`).join("");
  const picker=session.books?.length>1?button("books",esc(bookTitle(currentBook()))+" · 切换物业","","homeBooks"):"";
  if(firstLoad && !hs.length && !state.last)return picker+headerBar(true)+blank(warning||"正在加载房源…");
  return picker+`<section class="overview">
    <div class="balance">${headerBar(true)}
      ${city()}<div class="balanceValue"><strong>¥ ${privateHome?"••••":yuan(sum(cs,"rent_cents"))}<small> / 月</small></strong>${privateHome?"":button("reports","数据统计","","reportLink")}</div></div>
    <div class="stock">${["房源","已租","空置"].map((name,i)=>`<span>${name} <b>${counts[i]}</b></span>`).join("")}</div>
    </section>
    ${alerts.length && !privateHome ? button("due",dueSummary(alerts,today),"",alerts.some(g=>g.items.some(c=>c[g.field]<today))?"alert dueLink overdue":"alert dueLink") : ""}
    <div class="propertySearch"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg><input id="search" type="search" aria-label="搜索房源、地址或租客" placeholder="搜索房源或租客" value="${esc(query)}">${primary("house","＋ 新增房源")}</div>
    <div class="houseCards"><div class="occupancy" role="group" aria-label="房源筛选">${filters}</div><div id="houses">${houseList()}</div></div>`;
}
function vacancyRate(count, total) {
  return total
    ? ((count * 100) / total).toLocaleString("zh-CN", {
        maximumFractionDigits: 1,
      }) + "%"
    : "—";
}
function reportDialog() {
  dialog(
    "数据统计",
    '<div class="reportTabs">' +
      [
        ["rent", "租金"],
        ["vacancy", "空置率"],
        ["repair", "维修"],
        ["deposit", "押金"],
      ]
        .map(
          ([key, label]) =>
            `<button type="button" data-report="${key}">${label}</button>`,
        )
        .join("") +
      "</div>" +
      select(
        "reportHouse",
        "统计范围",
        [["", "全部房源"], ...houseOptions()],
        "",
      ) +
      '<div class="reportBody" aria-live="polite"></div>',
  );
  const picker = modal.querySelector("[name=reportHouse]"),
    body = modal.querySelector(".reportBody"),
    tabs = modal.querySelectorAll("[data-report]");
  let mode = "rent";
  function draw() {
    for (const tab of tabs)
      tab.setAttribute("aria-pressed", String(tab.dataset.report === mode));
    const stats = propertyStats(state.db, localDay(), picker.value);
    if (!stats.total) {
      body.innerHTML = blank("暂无房源");
      return;
    }
    if (mode === "vacancy") {
      const { total, vacant, occupied } = stats;
      const percent = (vacant.length * 100) / total;
      body.innerHTML =
        `<section class="vacancyPanel"><div class="vacancyRing"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="43" stroke="#efe4cf"/><circle cx="50" cy="50" r="43" stroke="#e9b43b" pathLength="100" stroke-dasharray="${percent} 100" transform="rotate(-90 50 50)"/></svg><b>${vacancyRate(vacant.length, total)}</b></div><div>当前空置率<small>空置 ${vacant.length} 套 / 共 ${total} 套</small><small>已租 ${occupied} 套</small></div></section><h3>空置房源</h3>` +
        (vacant
          .map((h) =>
            row(
              esc(houseLabel(h)),
              esc(h.management_phone||""),
              button("house", "详情", h.uuid),
            ),
          )
          .join("") || blank("房源已全部出租"));
      return;
    }
    if(mode==="deposit") {
      if(!allowed("bonds")){body.innerHTML=blank("没有查看押金流水的权限");return;}
      const {receive,refund,deduct}=stats.deposit;
      const leases=active(state.db).filter(c=>!picker.value||c.house_id===picker.value);
      const agreed=leases.reduce((n,c)=>n+c.deposit_cents,0);
      const missing=leases.reduce((n,c)=>n+Math.max(0,c.deposit_cents-depositSummary(state.db,c.uuid,localDay()).received),0);
      body.innerHTML='<section class="reportSummary"><span>在租合同约定押金</span><b>¥ '+yuan(agreed)+'</b><small>尚未登记实收 ¥ '+yuan(missing)+'</small></section>'+
        '<section class="reportSummary"><span>当前未退押金</span><b>¥ '+yuan(receive.all-refund.all-deduct.all)+'</b><div><span>累计实收<br>¥ '+yuan(receive.all)+'</span><span>累计退还<br>¥ '+yuan(refund.all)+'</span><span>累计扣除<br>¥ '+yuan(deduct.all)+'</span></div></section>'+
        '<h3>本月实收 ¥ '+yuan(receive.month)+' · 退还 ¥ '+yuan(refund.month)+' · 扣除 ¥ '+yuan(deduct.month)+'</h3>'+
        '<h3>今年实收 ¥ '+yuan(receive.year)+' · 退还 ¥ '+yuan(refund.year)+' · 扣除 ¥ '+yuan(deduct.year)+'</h3>'+button('depositManager','打开押金管理');
      return;
    }
    const rent = mode === "rent",
      series = stats[mode],
      max = Math.max(...series.values, 1);
    body.innerHTML =
      `<section class="reportSummary"><span>本月${rent ? "实收租金" : "维修支出"}</span><b>¥ ${yuan(series.month)}</b><div><span>今年累计<br>¥ ${yuan(series.year)}</span><span>全部累计<br>¥ ${yuan(series.all)}</span></div></section>
 <small>${rent ? "" : "累计房东承担 ¥ " + yuan(series.landlord) + " · 租客承担 ¥ " + yuan(series.all - series.landlord)}</small>
 <h3>近 6 个月（元）</h3>` +
      stats.months
        .map(
          (month, index) =>
            `<div class="reportBar"><span>${month}</span><svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true"><rect width="${(series.values[index] * 100) / max}" height="10" fill="${rent ? "#edb431" : "#98856b"}"/></svg><b>${yuan(series.values[index])}</b></div>`,
        )
        .join("");
  }
  picker.onchange = draw;
  for (const tab of tabs)
    tab.onclick = () => {
      mode = tab.dataset.report;
      draw();
    };
  draw();
}
function houseList() {
  const leases=new Map(active(state.db).map(c=>[c.house_id,c]));
  const tenants=new Map(live(state.db,"tenants").map(t=>[t.uuid,t.name]));
  const term=query.trim().toLowerCase();
  return (
    live(state.db, "houses")
      .map((h) => {
        const c = leases.get(h.uuid),
          status = c ? "已租" : "空置";
        if (
          (filter && filter !== status) ||
          (term&&masked(h.uuid)) || ![h.name,h.room_no,h.management_phone,h.address,tenants.get(c?.tenant_id)].some(v=>v?.toLowerCase().includes(term))
        )
          return "";
        const tenant=masked(h.uuid)?"••••":c ? tenants.get(c.tenant_id) || "未登记" : "待出租";
        const amount=masked(h.uuid)?"••••":yuan(c?.rent_cents ?? h.base_rent_cents);
        return `<article class="unitRow"><button type="button" data-a="house" data-id="${esc(h.uuid)}" class="unitLink">
          <span class="unitName"><b>${masked(h.uuid)?"••••":esc(houseLabel(h))}</b><small>${status} · ${esc(tenant)}</small></span>
          <span class="unitPrice">¥ ${amount}<small>/月</small></span><span class="chevron" aria-hidden="true"></span>
        </button></article>`;
      })
      .join("") || blank(query||filter?"暂无匹配房源":"暂无房源")
  );
}
// A view-only projection. Never use it for exports, validation or writes.
function visibleLedger(){
  const db=state.db;
  const hidden=new Set(live(db,"houses").filter(h=>masked(h.uuid)).map(h=>h.uuid));
  if(!hidden.size)return db;
  const contracts=db.contracts.filter(c=>!hidden.has(c.house_id));
  const visible=new Set(contracts.map(c=>c.uuid));
  return {...db,contracts,repairs:db.repairs.filter(r=>!hidden.has(r.house_id)),
    rent_records:db.rent_records.filter(r=>visible.has(r.contract_id)),
    deposit_records:db.deposit_records.filter(r=>visible.has(r.contract_id))};
}
function rents() {
  const db = visibleLedger();
  const cs = live(db, "contracts").filter(
    (c) => c.status === "active" && (!focusContract || c.uuid === focusContract),
  );
  const payments = live(db, "rent_records")
    .filter((r) => !focusContract || r.contract_id === focusContract)
    .reverse();
  return (
    group(
      focusContract ? "合同详情" : "租赁合同",
      focusContract
        ? '<div class="leaseTools">'+button("focus", "全部合同")+'</div>'
        : '<div class="leaseTools">'+primary("contract", "＋ 新签合同")+'</div>',
    ) +

    (cs.map((c) =>
      '<div class="leaseCard">' +
      row(
        nameOf("houses", c.house_id) + " · " + nameOf("tenants", c.tenant_id),
        `<span class="leaseDates">${esc(c.start_date)} 至 ${esc(c.end_date)}</span><span class="leaseFacts"><span>月租 <b>¥ ${yuan(c.rent_cents)}</b></span></span><span class="leaseMeta">${c.pay_cycle} 个月一付 · ${c.next_due_date > c.end_date ? "已收齐" : "下次应收 " + esc(c.next_due_date)}</span>`,
        button("editContract", "编辑", c.uuid) + button("close", "退租", c.uuid) +
          (canCollectRent(c, localDay()) ? primary("pay", "收租", c.uuid) : ""),
      ) + "</div>"
    ).join("") || blank("暂无在租合同")) +
    (live(db, "contracts").filter((c) => c.status === "closed" && (!focusContract || c.uuid === focusContract)).length
      ? group("已退租历史") +
        live(db, "contracts").filter((c) => c.status === "closed" && (!focusContract || c.uuid === focusContract))
          .map((c) => '<details class="archivedLease"><summary><b>' +
            nameOf("houses", c.house_id) + " · " + nameOf("tenants", c.tenant_id) +
            '</b></summary><div>' +
            esc(c.start_date) + " 至 " + esc(c.end_date) +
            "<br>月租 ¥ " + yuan(c.rent_cents) +
            '</div></details>').join("")
      : "") +

    group("历史记录") +
    (payments.length ? (() => {
      const recordCard = (r) => {
        const c = db.contracts.find((item) => item.uuid === r.contract_id);
        const house = c ? nameOf("houses", c.house_id) : "原合同";
        return '<details class="ledgerItem"><summary><span><b>¥ ' +
          yuan(r.amount_cents) + ' · ' + esc(r.remark || "收租") +
          '</b><small>' + esc(r.paid_at) + ' · ' + esc(house) +
          '</small></span><span class="expandLabel">详情</span></summary>' +
          '<div class="ledgerDetail">所属房源：' + esc(house) +
          '<br>租客：' + esc(c ? nameOf("tenants", c.tenant_id) : "原合同") +
          '<br>入账日期：' + esc(r.paid_at) +
          '<br>收租期间：' + esc(r.period_start) + ' 至 ' + esc(r.period_end) +
          '<br>金额：¥ ' + yuan(r.amount_cents) +
          '<br>备注：' + esc(r.remark || "无") + '</div></details>';
      };
      return '<section class="historyStack">' + recordCard(payments[0]) +
        (payments.length > 1
          ? '<details class="historyArchive"><summary>查看更早的 ' +
            (payments.length - 1) + ' 笔记录<span class="archiveChevron">⌄</span></summary>' +
            '<div class="historyArchiveItems">' + payments.slice(1).map(recordCard).join("") +
            '</div></details>'
          : '') + '</section>';
    })() : blank("暂无历史记录"))
  );
}
function repairs() {
  const db=visibleLedger();
  const list = live(db, "repairs")
    .filter((r) => !repairHouse || r.house_id === repairHouse)
    .sort((a, b) => b.repair_date.localeCompare(a.repair_date));
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date();
    d.setMonth(d.getMonth() + i - 5, 1);
    return localDay(d).slice(0, 7);
  });
  const total = months.map((m) =>
    sum(
      list.filter((r) => r.repair_date.startsWith(m)),
      "cost_cents",
    ),
  );
  return (
    (db===state.db?"":blank("仅统计可见房源"))+select(
      "repairHouse",
      "",
      [["", "全部房源"], ...houseOptions()],
      repairHouse,
    ) +
    `<section class="card"><div class="repairTotals"><span>累计维修<b>¥ ${yuan(sum(list, "cost_cents"))}</b></span><span>房东承担<b>¥ ${yuan(
      sum(
        list.filter((r) => r.payer === "房东"),
        "cost_cents",
      ),
    )}</b></span></div><h3>近 6 个月</h3><div class="chart">${months.map((m, i) => `<div>${yuan(total[i])}<meter min="0" max="${Math.max(1, ...total)}" value="${total[i]}"></meter>${m.slice(5)} 月</div>`).join("")}</div></section>` +
    group("维修明细", primary("repair", "添加维修")) +
    (list
      .map((r) =>
        row(
          esc(r.item) + " · " + nameOf("houses", r.house_id),
          r.repair_date + " · " + r.payer + "承担",
          button("repair", "¥ " + yuan(r.cost_cents) + " ›", r.uuid),
        ),
      )
      .join("") || blank("暂无维修记录"))
  );
}
function settings() {
  const book = currentBook();
  return (
    profileCard("settings") +
    '<section class="settingList">' +
    row("我的物业", esc(bookTitle(book)), button("books", "管理物业")) +
    (book.role === "member"
      ? ""
      : row("成员管理", "", button("members", "管理"))) +
    row("回收站", "", button("trash", "查看")) +
    row("数据与备份", "", button("dataTools", "打开")) +
    row(
      "闹钟",
      alarmSettings().enabled
        ? "已开启 · " + esc(alarmSettings().time)
        : "已关闭",
      button("alarmSettings", "设置"),
    ) +
    "</section>" +
    button("account", "切换账号", "", "switchAccount")
  );
}
function editAlarm() {
  const alarm = alarmSettings(),
    turn = epoch;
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
    '<label class="grant"><input type="checkbox" name="enabled" ' +
      (alarm.enabled ? "checked" : "") +
      ">开启定时提醒</label>" +
      '<div class="houseGrid"><div class="fullRow">' +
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
      (native
        ? '<section class="alarmStatusCard" aria-label="系统通知状态">' +
          '<div class="alarmStatusHeader"><strong>系统通知状态</strong>' +
          button("permissions", "检查权限", "", "alarmRefresh") + "</div>" +
          '<small id="permissionResult" role="status" aria-live="polite"></small>' +
          "</section>"
        : ""),
    async (v) => {

      const next = {
        enabled: !!v.enabled,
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
    (allowed("export")?row("旧版兼容","",button("legacyExcel","旧版 Excel")):"")+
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
function dialog(title, body, submit, label = "保存", cancelAction = "") {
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
  modal.classList.toggle("destructive", ["永久删除","删除房屋","移入回收站","同步已暂停"].includes(title));
  const formNode = modal.querySelector("form");
  if (submit) {
    const markEdited = () => { formNode.dataset.edited="1"; };
    formNode.addEventListener("input",markEdited);
    formNode.addEventListener("change",markEdited);
  }
  const errorNode = formNode.querySelector(".error");
  errorNode.setAttribute("role", "alert");
  errorNode.setAttribute("aria-live", "assertive");
  formNode.addEventListener("input", () => { if (errorNode.textContent) errorNode.textContent = ""; });
  formNode.onsubmit = async (e) => {
    e.preventDefault();
    if (!submit) return;
    const btn = modal.querySelector("footer button[type=submit]");
    if (btn) btn.disabled = true;
    try {
      if (confirmation || title==="整体恢复资料" || title==="移入回收站")
        check(sameRecords(openedDb,state.db), "云端资料已变更，请重新核对删除或恢复范围");
      await submit(Object.fromEntries(new FormData(e.target)));
    } catch (err) {
      showError(err);
      if(errorNode.isConnected) errorNode.scrollIntoView({block:"nearest"});
      if (!confirmation && btn && modal.open) { btn.disabled = true; btn.dataset.blocked = "true"; }
    } finally {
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
function utilityPanel() {
  return `<section class="utilities" data-mode="full">
 ${utilityTypes
   .map(
     ([id, label]) => `<div class="utilityLine">
 <b>${label}</b>
 <input autocomplete="off" aria-label="${label}账号" id="${id}Account" maxlength="128" placeholder="账号 / 户号" autocapitalize="none" spellcheck="false">
 <button class="addSecret" type="button" aria-expanded="false" aria-label="展开${label}密码">＋</button>
 <div class="secretBox" hidden><input autocomplete="new-password" type="password" aria-label="${label}密码" id="${id}Secret" maxlength="128" placeholder="密码" spellcheck="false" autocapitalize="none">
 <button type="button" aria-label="显示${label}密码">${eyeGlyph(true)}</button></div></div>`,
   )
   .join("")}
 </section>`;
}
function bindUtilities(panel, values) {
  if(!panel.querySelector(".addSecret")?.setAttribute)return;
  const hide = () => {
    for (const [id, label] of utilityTypes) {
      const input = panel.querySelector("#" + id + "Secret");
      input.type = "password";
      const btn = input.nextElementSibling;
      btn.innerHTML = eyeGlyph(true);
      btn.setAttribute("aria-label", "显示" + label + "密码");
    }
  };
  for (const [id, label] of utilityTypes) {
    const input = panel.querySelector("#" + id + "Secret"),
      btn = input.nextElementSibling;
    const box=input.parentElement,toggle=box.previousElementSibling;
    toggle.onclick=()=>{
      hide();
      box.hidden=!box.hidden;
      toggle.textContent=box.hidden?"＋":"−";
      toggle.setAttribute("aria-expanded",String(!box.hidden));
      toggle.setAttribute("aria-label",(box.hidden?"展开":"收起")+label+"密码");
    };
    input.value = values[id]?.password || "";
    panel.querySelector("#" + id + "Account").value = values[id]?.account || "";
    btn.onclick = () => {
      const reveal = input.type === "password";
      hide();
      if (reveal) {
        input.type = "text";
        btn.innerHTML = eyeGlyph(false);
        btn.setAttribute("aria-label", "隐藏" + label + "密码");
      }
    };
  }
  const reset = () => {
    hide();
    if (!modal.open || !panel.isConnected) {
      panel.querySelectorAll("input").forEach((el) => (el.value = ""));
      document.removeEventListener("visibilitychange", hide);
      modal.removeEventListener("close", reset);
    }
  };
  document.addEventListener("visibilitychange", hide);
  modal.addEventListener("close", reset);
}
async function editHouse(id) {
  const owner = scope,
    turn = epoch,
    r = state.db.houses.find((h) => h.uuid === id),
    house = id || uid(),
    canEdit = allowed("houses");
  if(id&&masked(id))return dialog("房源详情"+privacyButton(masked()?"":id),blank("房源信息已隐藏"));
  const saved = state.utilities?.[house];
  if(canEdit && state.utilityConflicts?.[house]){
    return dialog("水电煤资料冲突",esc(r.name)+" · 两台设备的资料不同，请选择保留的版本。"+
      button("cloudUtilities","使用云端版本",house)+button("localUtilities","保留本机并上传",house));
  }
  let values = {},
    failed = false;
  if (saved && canEdit) {
    try {
      values = await utilityCipher(owner, house, saved, false);
    } catch {
      failed = true;
    }
  }
  if (turn !== epoch || canEdit !== allowed("houses")) return;
  const lease=r && active(state.db).find(c=>c.house_id===r.uuid);
  const action=!r ? "" : lease ? button("focus","查看合同",lease.uuid) : button("contract","签约",r.uuid);
  const body =
    '<div class="houseGrid">' +
    input("name","小区名",r?.name)+
    input("room_no","房号",r?.room_no,"text",false)+
    input("base","月租（元）",r?r.base_rent_cents/100:"","number")+
    '<div class="fullRow houseContact">'+
    input("area","面积（㎡）",r?.area,"number",false)+
    input("management_phone","管理处电话",r?.management_phone,"tel",false)+"</div>"+
    input("remark","备注",r?.remark,"text",false)+"</div>";
  if (!canEdit) {
    dialog("房源详情 · 只读", action + body);
    modal.querySelectorAll("input").forEach((el) => (el.disabled = true));
    return;
  }
  dialog(
    r ? "房源详情"+privacyButton(id) : "新增房源",
    action + body +
      (failed
        ? "<small>本机账号密码暂时无法解密，保存房源将保留原加密记录。</small>"
        : utilityPanel()) +
      (r ? button("delete", "删除", "houses:" + id, "danger") : ""),
    async (v) => {
      const form = modal.querySelector("form"),
        panel = form.querySelector(".utilities");
      let local;
      if (panel) {
        check(saved===state.utilities?.[house] && !state.utilityConflicts?.[house],"水电煤资料已更新，请重新打开房源");
        const data = { mode: panel.dataset.mode };
        let filled = false;
        for (const [key] of utilityTypes) {
          const account = panel
              .querySelector("#" + key + "Account")
              .value.trim(),
            password = panel.querySelector("#" + key + "Secret").value;
          data[key] = { account, password };
          if (account || password) filled = true;
        }
        try {
          local = JSON.stringify(values)===JSON.stringify(data) || (!saved&&!filled&&data.mode==="full") ? undefined :
            filled || data.mode !== "full"
              ? await utilityCipher(owner, house, data, true)
              : null;
        } catch {
          throw Error("无法加密保存，请检查本机存储权限");
        }
      }
      if (turn !== epoch || !modal.open || !form.isConnected) return;
      if(panel)check(saved===state.utilities?.[house]&&!state.utilityConflicts?.[house],"水电煤资料已更新，请重新打开房源");
      await commit(
        [
          [
            "houses",
            {
              address:r?.address??"",meter_info:r?.meter_info??"",
              ...v,
              uuid: house,
              base_rent_cents: cents(v.base),
              deposit_cents: r?.deposit_cents ?? 0, // Preserve legacy data on edits only.
            },
          ],
        ],
        local,
      );
    },
  );
  const link=modal.querySelector('[data-a="contract"],[data-a="focus"]');
  if(link&&modal.querySelector("footer")?.prepend)modal.querySelector("footer").prepend(link);
  if(link) modal.querySelector("form").addEventListener("input",()=>{
    link.disabled=true;
    link.textContent="请先保存房源修改";
  },{once:true});
  const panel = modal.querySelector(".utilities");
  if (panel) bindUtilities(panel, values);
}
function edit(kind, id) {
  if (kind === "houses") return editHouse(id);
  const r = state.db.repairs.find((v) => v.uuid === id);
  check(houseOptions().length, "请先新增房源");
  const body =
    select("house_id", "房屋", houseOptions(), r?.house_id || repairHouse) +
    input("item", "维修项目", r?.item) +
    input("repair_date", "维修日期", r?.repair_date || localDay(), "date") +
    '<div class="moneyField">' + input("cost", "金额（元）", r ? r.cost_cents / 100 : "", "number") + "</div>" +
    select(
      "payer",
      "承担方",
      [
        ["房东", "房东"],
        ["租客", "租客"],
      ],
      r?.payer,
    );
  if (!allowed(kind)) {
    dialog(
      "维修记录 · 只读",
      body + input("remark", "备注", r?.remark, "text", false),
    );
    modal
      .querySelectorAll("input, select")
      .forEach((el) => (el.disabled = true));
    return;
  }
  dialog(
    r ? "维修记录" : "添加维修",
    body +
      input("remark", "备注", r?.remark, "text", false) +
      (r ? button("delete", "移入回收站", kind + ":" + id, "danger") : ""),
    (v) =>
      commit([
        [
          kind,
          {
            ...v,
            uuid: id || uid(),
            cost_cents: cents(v.cost),
          },
        ],
      ]),
  );
}

function editContract(id) {
  check(allowed("lease"), "没有合同编辑权限");
  const c = state.db.contracts.find((item) => item.uuid === id && !item.is_deleted);
  check(c && c.status === "active", "只能编辑有效合同");
  const tenant = state.db.tenants.find((item) => item.uuid === c.tenant_id);
  check(tenant, "未找到合同对应的租客资料");
  const hasPayments = live(state.db, "rent_records").some((item) => item.contract_id === id);
  const fields =
    '<div class="houseGrid">' +
    '<div class="fullRow">' + select("house_id", "签约房源", houseOptions(), c.house_id) + "</div>" +
    '<strong class="fullRow leaseTitle">租客信息</strong>' +
    input("name", "租客姓名", tenant.name) +
    input("phone", "手机（选填）", tenant.phone, "tel", false) +
    '<div class="fullRow">' + input("id_card", "证件号码（选填）", tenant.id_card, "text", false) + "</div>" +
    '<strong class="fullRow leaseTitle">租期与租金</strong>' +
    input("start_date", "起租日", c.start_date, "date") +
    input("end_date", "到期日", c.end_date, "date") +
    '<div class="moneyField fullRow">' + input("rent", "月租金（元）", c.rent_cents / 100, "number") + "</div>" +
    '<fieldset class="fullRow leaseCycle"><legend>付款周期</legend><div>' +
    [[1, "月付"], [3, "季付"], [6, "半年付"], [12, "年付"]]
      .map(([n, label]) => `<label><input type="radio" name="cycle" value="${n}" ${c.pay_cycle === n ? "checked" : ""}><span>${label}</span></label>`)
      .join("") +
    '</div></fieldset></div>';
  dialog("编辑合同", fields, (v) => {
    check(allowed("lease"), "没有合同编辑权限");
    check(v.name.trim(), "请填写租客姓名");
    const tenantUpdate = ["tenants", { ...tenant, name: v.name.trim(), phone: v.phone, id_card: v.id_card }];
    if (hasPayments) return commit([tenantUpdate]);
    check(validDate(v.start_date) && validDate(v.end_date) && v.end_date >= v.start_date, "请检查合同日期");
    check(!active(state.db).some((item) => item.uuid !== id && item.house_id === v.house_id), "该房源已有有效合同");
    const rent_cents = cents(v.rent);
    const pay_cycle = Number(v.cycle);
    check([1, 3, 6, 12].includes(pay_cycle), "付款周期无效");
    return commit([
      tenantUpdate,
      ["contracts", {
        ...c, house_id: v.house_id, start_date: v.start_date, end_date: v.end_date,
        rent_cents, pay_cycle, next_due_date: v.start_date,
      }],
    ]);
  }, "保存修改");
  modal.classList.add("entryDialog");
  if (hasPayments) {
    const form = modal.querySelector("form");
    for (const key of ["house_id", "start_date", "end_date", "rent"]) form.elements[key].disabled = true;
    for (const radio of form.querySelectorAll('input[name="cycle"]')) radio.disabled = true;
  }
}

function sign(id) {
  const options = houseOptions().filter(
    ([h]) => !active(state.db).some((c) => c.house_id === h),
  );
  check(options.length, "请先新增空置房源");
  const h = state.db.houses.find((h) => h.uuid === (id || options[0][0]));
  dialog(
    "新签合同",
    '<div class="houseGrid">' +
      '<div class="fullRow">' +
      select("house_id", "签约房源", options, id) +
      "</div>" +
      '<strong class="fullRow leaseTitle">租客信息</strong>' +
      input("name", "租客姓名") +
      input("phone", "手机（选填）", "", "tel", false) +
      '<div class="fullRow">' +
      input("id_card", "证件号码（选填）", "", "text", false) +
      "</div>" +
      '<strong class="fullRow leaseTitle">租期与租金</strong>' +
      input("start_date", "起租日", localDay(), "date") +
      input(
        "end_date",
        "到期日",
        day(nextDue(localDay(), localDay(), 12), -1),
        "date",
      ) +
      '<div class="moneyField fullRow">' + input("rent", "月租金（元）", h.base_rent_cents ? h.base_rent_cents / 100 : "", "number") + "</div>" +
      '<fieldset class="fullRow leaseCycle"><legend>付款周期</legend><div>' +
      [
        [1, "月付"],
        [3, "季付"],
        [6, "半年付"],
        [12, "年付"],
      ]
        .map(
          ([value, label]) =>
            `<label><input type="radio" name="cycle" value="${value}" ${value === 1 ? "checked" : ""}><span>${label}</span></label>`,
        )
        .join("") +
      '</div></fieldset><div class="fullRow rentPreview" aria-live="polite"><span>每期租金</span><b></b></div></div>',
    (v) => {
      const tenant_id = uid();
      return commit([
        ["tenants", { ...v, uuid: tenant_id, remark: "" }],
        [
          "contracts",
          {
            ...v,
            tenant_id,
            uuid: uid(),
            pay_cycle: +v.cycle,
            rent_cents: cents(v.rent),
            deposit_cents: 0,
            next_due_date: v.start_date,
            status: "active",
          },
        ],
      ]);
    },
  );
  const form = modal.querySelector("form"),
    { house_id, start_date, end_date, rent, cycle } = form.elements;
  let autoEnd = true;
  const updateRent = () => {
    const preview = form.querySelector(".rentPreview b");
    try {
      preview.textContent =
        "¥ " + yuan(cents(rent.value) * Number(cycle.value));
    } catch {
      preview.textContent = "—";
    }
  };
  house_id.onchange = () => {
    const house = state.db.houses.find((x) => x.uuid === house_id.value);
    rent.value = house.base_rent_cents ? house.base_rent_cents / 100 : "";
    updateRent();
  };
  rent.min = "0";
  rent.inputMode = "decimal";
  rent.oninput = updateRent;
  cycle.forEach((el) => (el.onchange = updateRent));
  end_date.oninput = () => {
    autoEnd = false;
  };
  start_date.onchange = () => {
    const start = start_date.value;
    end_date.min = start;
    if (autoEnd && validDate(start) && start < "9999-01-01")
      end_date.value = day(nextDue(start, start, 12), -1);
  };
  end_date.min = start_date.value;
  updateRent();
}

function headerBar(homePage=false){
  const switcherLabel = esc((session.username || "我").trim().slice(0, 1).toUpperCase());
  const count = pendingInvites().length;
  const title=homePage?"资产总览":["","合同与收租","维修支出","押金管理","设置"][page];
  return `<header class="${homePage?"balanceHead":"pageHead"}"><h1>${title}</h1>
    <div class="headerTools">${privacyButton()}${button("account", switcherLabel, "", "avatarButton")}
 <button class="bell" type="button" data-a="inbox" aria-label="消息中心" title="消息中心"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 10a7 7 0 0 1 14 0c0 4 2 5 2 7H3c0-2 2-3 2-7ZM10 20a2.5 2.5 0 0 0 4 0M12 2v1"/></svg>${count ? '<span aria-hidden="true">' + (count > 99 ? "99+" : count) + "</span>" : ""}</button></div></header>`;
}
