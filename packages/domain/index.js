export const types = [
  "houses",
  "tenants",
  "contracts",
  "rent_records",
  "repairs",
  "deposit_records",
];
export const empty = () => Object.fromEntries(types.map((k) => [k, []]));
export function check(ok, msg = "数据无效") {
  if (!ok) throw new Error(msg);
}
export function cents(value) {
  const s = String(value);
  check(/^\d{1,10}(\.\d{1,2})?$/.test(s), "金额最多两位小数");
  const [a, b = ""] = s.split(".");
  return +a * 100 + Number(b.padEnd(2, "0"));
}
export function validDate(s) {
  return (
    /^\d{4}-\d\d-\d\d$/.test(s) &&
    Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s
  );
}
export const day = (s, n) =>
  new Date(Date.parse(s) + 86400000 * n).toISOString().slice(0, 10);
export function nextDue(start, from, cycle) {
  check(validDate(start) && validDate(from) && [1, 3, 6, 12].includes(cycle));
  const d = new Date(from);
  d.setUTCMonth(d.getUTCMonth() + cycle + 1, 0);
  d.setUTCDate(Math.min(d.getUTCDate(), new Date(start).getUTCDate()));
  return d.toISOString().slice(0, 10);
}
export const live = (db, k) => (db[k] || []).filter((r) => !r.is_deleted);
export const active = (db) =>
  live(db, "contracts").filter((c) => c.status === "active");
// An open lease reserves its room even before move-in and after expiry.
export function leasePhase(c,today){
  if(c.status!=="active"||c.is_deleted)return "已退租";
  if(c.start_date>today)return "待起租";
  return c.end_date<today?"到期未退":"在租";
}
export function rentQuote(c){
  const start=c.next_due_date;
  check(validDate(c.end_date)&&start<=c.end_date&&Number.isSafeInteger(c.rent_cents)&&c.rent_cents>0,"请核对租期和租金");
  const next=nextDue(c.start_date,start,c.pay_cycle);
  let month=start,amount=0,partial=false;
  for(let i=0;i<c.pay_cycle&&month<=c.end_date;i++){
    const until=nextDue(c.start_date,month,1);
    if(until<=c.end_date)amount+=c.rent_cents;
    else{
      const days=(Date.parse(c.end_date)-Date.parse(month))/86400000+1;
      const length=(Date.parse(until)-Date.parse(month))/86400000;
      check(Number.isSafeInteger(c.rent_cents*days),"租金超出范围");
      amount+=Math.round(c.rent_cents*days/length);
      partial=days<length;
    }
    month=until;
  }
  check(Number.isSafeInteger(amount),"租金超出范围");
  return {amount,next,end:next>c.end_date?c.end_date:day(next,-1),partial};
}
export function depositSummary(db, contractId, today = "9999-12-31") {
  let received=0, refunded=0, deducted=0;
  for(const row of live(db,"deposit_records")) {
    if ((contractId && row.contract_id!==contractId) || row.paid_at>today) continue;
    if(row.kind==="receive")received+=row.amount_cents;
    else if(row.kind==="refund")refunded+=row.amount_cents;
    else if(row.kind==="deduct")deducted+=row.amount_cents;
  }
  return {received,refunded,deducted,balance:received-refunded-deducted};
}
// Enumerate only descendants; tenants shared with other properties are never
// included when removing a house or its lease.
export const recordLabels = {
  houses:"房源", tenants:"租客", contracts:"合同", rent_records:"租金流水",
  repairs:"维修记录", deposit_records:"押金流水"
};
export function linkedRecords(db, kind, uuid) {
  const root = (db[kind] || []).find(r => r.uuid === uuid);
  check(root, "记录不存在");
  const rows = [[kind, root]];
  const leases = kind === "houses" || kind === "tenants"
    ? db.contracts.filter(c => c[kind === "houses" ? "house_id" : "tenant_id"] === uuid)
    : kind === "contracts" ? [root] : [];
  if (kind !== "contracts") for (const c of leases) rows.push(["contracts", c]);
  const leaseIds = new Set(leases.map(c => c.uuid));
  for (const k of ["rent_records", "deposit_records"])
    for (const r of db[k] || []) if (leaseIds.has(r.contract_id)) rows.push([k,r]);
  if (kind === "houses") for (const r of db.repairs) if (r.house_id === uuid) rows.push(["repairs",r]);
  return rows;
}
export function inTrash(kind,r) {
  return !!r.is_deleted || (kind === "contracts" && r.status === "closed" && !r.restored_from_trash);
}
export function archiveBlock(db, rows) {
  const leases = rows.filter(([k,r]) => k === "contracts" && !r.is_deleted).map(([,r])=>r);
  if (leases.some(c=>c.status === "active")) return "尚有在租合同，请先结清退租，再移入回收站。";
  if (leases.some(c=>depositSummary(db,c.uuid).balance !== 0))
    return "尚有未结清押金，请先核对押金管理中的实收、退还和扣除记录。";
  return "";
}
export function restoreRows(db, kind, uuid) {
  const rows = linkedRecords(db,kind,uuid), root=rows[0][1];
  check(inTrash(kind,root), "仅可恢复回收站记录");
  return rows.filter(([,r],i)=>i===0 || (root.trash_group && r.is_deleted && r.trash_group===root.trash_group));
}
export function trashChanges(db,kind,uuid,mode,group) {
  const rows=linkedRecords(db,kind,uuid), root=rows[0][1];
  if (mode==="archive") {
    check(!root.is_deleted,"该记录已在回收站");
    check(!archiveBlock(db,rows),archiveBlock(db,rows));
    return rows.filter(([,r])=>!r.is_deleted).map(([k,r])=>[k,{...r,is_deleted:1,trash_group:group}]);
  }
  check(mode==="restore","无效操作");
  return restoreRows(db,kind,uuid).map(([k,r])=>{
    const {trash_group,...rest}=r;
    return [k,{...rest,is_deleted:0,...(k==="contracts"&&r.status==="closed"?{restored_from_trash:true}:{})}];
  });
}
export function propertyStats(db, today, houseId = "") {
  check(validDate(today));
  const houses = live(db, "houses").filter(
    (h) => !houseId || h.uuid === houseId,
  );
  const ids = new Set(houses.map((h) => h.uuid));
  const contracts = live(db, "contracts").filter((c) => ids.has(c.house_id));
  const occupied = new Set(
    contracts.filter((c) => c.status === "active" && c.start_date<=today).map((c) => c.house_id),
  );
  const vacant = houses.filter((h) => !occupied.has(h.uuid));
  const leases = new Set(contracts.map((c) => c.uuid));
  const months = Array.from({ length: 6 }, (_, i) => {
    const first = new Date(today.slice(0, 7) + "-01");
    first.setUTCMonth(first.getUTCMonth() + i - 5);
    return first.toISOString().slice(0, 7);
  });
  function totals(rows, dateField, amountField) {
    const values = months.map(() => 0);
    let all = 0,
      year = 0,
      landlord = 0;
    for (const row of rows) {
      const date = row[dateField],
        amount = row[amountField];
      if (date > today) continue;
      all += amount;
      if (row.payer === "房东") landlord += amount;
      if (date.slice(0, 4) === today.slice(0, 4)) year += amount;
      const index = months.indexOf(date.slice(0, 7));
      if (index >= 0) values[index] += amount;
    }
    return { all, year, month: values[5], values, landlord };
  }
  return {
    months,
    total: houses.length,
    vacant,
    occupied: occupied.size,
    rent: totals(
      live(db, "rent_records").filter((r) => leases.has(r.contract_id)),
      "paid_at",
      "amount_cents",
    ),
    deposit: {
      deduct: totals(live(db,"deposit_records").filter(r=>leases.has(r.contract_id)&&r.kind==="deduct"),"paid_at","amount_cents"),
      receive: totals(live(db,"deposit_records").filter(r=>leases.has(r.contract_id)&&r.kind==="receive"),"paid_at","amount_cents"),
      refund: totals(live(db,"deposit_records").filter(r=>leases.has(r.contract_id)&&r.kind==="refund"),"paid_at","amount_cents"),
    },
    repair: totals(
      live(db, "repairs").filter((r) => ids.has(r.house_id)),
      "repair_date",
      "cost_cents",
    ),
  };
}
export const canManage = (actor, target) =>
  ["admin", "owner"].includes(actor) && ["member", "admin"].includes(target);
export function validate(db) {
  const ids = {};
  for (const k of types) {
    ids[k] = new Set();
    for (const r of db[k]) {
      check(
        /^[a-f0-9-]{36}$/.test(r.uuid) &&
          !ids[k].has(r.uuid) &&
          [0, 1].includes(r.is_deleted),
      );
      ids[k].add(r.uuid);
      if (r.trash_group !== undefined)
        check(r.is_deleted === 1 && /^[a-f0-9-]{36}$/.test(r.trash_group), "回收分组标记无效");
      for (const [field, v] of Object.entries(r)) {
        if (field.endsWith("_cents"))
          check(
            Number.isSafeInteger(v) && v >= 0 && v <= 12000000000000,
            "金额不正确",
          );
        if (typeof v === "string") check(v.length <= 500);
      }
      if (k === "houses" || k === "tenants")
        check(typeof r.name === "string" && r.name.trim(), "请填写名称");
      if (k === "repairs")
        check(
          validDate(r.repair_date) &&
            r.item &&
            ["房东", "租客"].includes(r.payer),
        );
      if (k === "contracts")
        check(
          [r.start_date, r.end_date, r.next_due_date].every(validDate) &&
            r.start_date <= r.end_date &&
            r.next_due_date >= r.start_date &&
            [1, 3, 6, 12].includes(r.pay_cycle) &&
            ["active", "closed"].includes(r.status) &&
            r.rent_cents > 0,
          "合同日期或租金错误",
        );
      if (k === "deposit_records")
        check(["receive","refund","deduct"].includes(r.kind) && validDate(r.paid_at) &&
          Number.isSafeInteger(r.amount_cents) && r.amount_cents>0,"押金流水金额或类型无效");
      if (k === "rent_records")
        check(
          validDate(r.period_start) &&
            validDate(r.period_end) &&
            r.period_start <= r.period_end &&
            validDate(r.paid_at),
        );
    }
  }
  const occupied = new Set();
  for (const c of active(db)) {
    check(!occupied.has(c.house_id), "该房已出租");
    occupied.add(c.house_id);
  }
  for (const [k, f, target] of [
    ["contracts", "house_id", "houses"],
    ["contracts", "tenant_id", "tenants"],
    ["rent_records", "contract_id", "contracts"],
    ["deposit_records", "contract_id", "contracts"],
    ["repairs", "house_id", "houses"],
  ]) {
    const available = new Set(live(db, target).map((r) => r.uuid));
    for (const r of db[k])
      check(
        (r.is_deleted ? ids[target] : available).has(r[f]),
        "存在关联记录，请先处理关联单据",
      );
  }
  reconcile(db);
  const byLease=new Map();
  for(const row of live(db,"deposit_records")){
    if(!byLease.has(row.contract_id))byLease.set(row.contract_id,[]);
    byLease.get(row.contract_id).push(row);
  }
  for (const c of live(db,"contracts")) {
    const movements=(byLease.get(c.uuid)||[])
      .sort((a,b)=>a.paid_at.localeCompare(b.paid_at)||Number(b.kind==="receive")-Number(a.kind==="receive"));
    let received=0, balance=0;
    for(const m of movements) {
      if(m.kind==="receive"){received+=m.amount_cents;balance+=m.amount_cents;}
      else balance-=m.amount_cents;
      check(received<=c.deposit_cents,"实收押金不能超过合同约定押金");
      check(balance>=0,"累计退还和扣除不能超过截至该日实收押金");
    }
  }

}
// A repeat anniversary can denote the handover date. Never assume another
// charge for this ambiguous day. Explicit checkout still supports settlement.
export function handoverDay(c) {
  if(c.next_due_date!==c.end_date || c.start_date>=c.end_date ||
     !validDate(c.start_date)||!validDate(c.end_date)||![1,3,6,12].includes(c.pay_cycle))return false;
  const start=new Date(c.start_date),end=new Date(c.end_date);
  const months=(end.getUTCFullYear()-start.getUTCFullYear())*12+end.getUTCMonth()-start.getUTCMonth();
  const monthEnd=new Date(c.end_date);
  monthEnd.setUTCMonth(monthEnd.getUTCMonth()+1,0);
  return months>0 && months%c.pay_cycle===0 &&
    end.getUTCDate()===Math.min(start.getUTCDate(),monthEnd.getUTCDate());
}
export function canCollectRent(c, today) {
  return (
    c.status === "active" &&
    !c.is_deleted &&
    c.next_due_date <= c.end_date && !handoverDay(c) &&
    (c.next_due_date === c.start_date || c.next_due_date <= day(today, 7))
  );
}
export function payment(c, uuid, today, settle = null) {
  check(c.status === "active" && !c.is_deleted);
  const start = c.next_due_date;

  const close = settle !== null;
  check(close || start <= c.end_date, "租金已收齐");
  check(close || !handoverDay(c),"到期交接日请在退租时核对结清金额");
  check(close || canCollectRent(c, today), "交租日前 7 天才可收租");
  const {end,next,amount}=close?{end:today,next:start,amount:settle}:rentQuote(c);
  check(close||amount>0,"本期金额不足一分，请人工核对");
  const row = {
    uuid,
    contract_id: c.uuid,
    period_start: close ? today : start,
    period_end: close ? today : end,
    amount_cents: amount,
    paid_at: today,
    remark: close ? "退租结清" : "周期收租",
  };
  return [
    [
      "contracts",
      { ...c, ...(close ? { status: "closed" } : { next_due_date: next }) },
    ],
    ["rent_records", row],
  ];
}
function roomIdentity(h){
  if(!h||h.is_deleted||!h.room_no?.trim())return "";
  return JSON.stringify([h.name,h.room_no].map(x=>x.normalize("NFKC").trim().replace(/\s+/g," ").toLowerCase()));
}
// Preserve legacy duplicates on read. Reject new collisions and new leases on ambiguous rooms.
function guardRooms(db,out,changes){
  if(!changes.some(([k])=>k==="houses"||k==="contracts"))return;
  const counts=new Map(),rooms=new Map();
  for(const h of out.houses){
    const key=roomIdentity(h);
    if(key){rooms.set(h.uuid,key);counts.set(key,(counts.get(key)||0)+1)}
  }
  for(const [kind,r] of changes){
    if(r.is_deleted)continue;
    const room=rooms.get(kind==="houses"?r.uuid:r.house_id);
    if(!room||counts.get(room)<2)continue;
    if(kind==="houses"&&roomIdentity(db.houses.find(h=>h.uuid===r.uuid))!==room)
      check(false,"小区名和房号重复，请核对楼栋及房号");
    if(kind==="contracts"&&r.status==="active"&&!db.contracts.some(c=>c.uuid===r.uuid&&!c.is_deleted&&c.status==="active"&&c.house_id===r.house_id))
      check(false,"该小区房号重复，请先核对房源再签约");
  }
}
export function apply(db, changes, now) {
  const out = Object.fromEntries(types.map((k) => [k, db[k].slice()]));
  for (const [k, input] of changes) {
    check(types.includes(k));
    const i = out[k].findIndex((r) => r.uuid === input.uuid),
      old = out[k][i];
    const row = {
      ...input,
      is_deleted: input.is_deleted ?? 0,
      deleted_at: input.is_deleted ? old?.deleted_at || now : null,
      updated_at: now,
      version: (old?.version || 0) + 1,
    };
    if (i < 0) out[k].push(row);
    else out[k][i] = row;
  }
  for(const [kind,row] of changes){
    if(kind!=="contracts")continue;
    const old=db.contracts.find(c=>c.uuid===row.uuid);
    if(!old||old.house_id===row.house_id)continue;
    check(![...db.rent_records,...db.deposit_records,...out.rent_records,...out.deposit_records]
      .some(r=>r.contract_id===row.uuid),"已有收租或押金流水，不能更换房源");
  }
  validate(out);
  guardRooms(db,out,changes);
  return out;
}

// Basic membership does not grant access to tenant contact details or deposit history.
export const permissionLabels = {
  houses: "房源维护",
  lease: "签约",
  collect: "收租",
  checkout: "退租",
  repairs: "维修登记",
  trash: "删除与恢复",
  export: "导出数据",
  contacts: "查看租客电话与证件",
  bonds: "查看押金流水",
};
export const permissionKeys = Object.keys(permissionLabels);
export const writeKeys = permissionKeys.filter((k) => !["export","contacts","bonds"].includes(k));
export function rightsFor(book) {
  if (!book) return [];
  if (book.role === "owner" || book.role === "admin") return permissionKeys;
  if (book.role !== "member") return [];
  const list =
    typeof book.rights === "string" ? JSON.parse(book.rights) : book.rights;
  return Array.isArray(list)
    ? permissionKeys.filter((k) => list.includes(k))
    : [];
}
export function allows(book, key) {
  const rights = rightsFor(book);
  return key === "import"
    ? writeKeys.every((k) => rights.includes(k)) && rights.includes("contacts") && rights.includes("bonds")
    : rights.includes(key);
}
export function permissionSummary(book) {
  if (book.role === "owner") return "全部业务权限 · 管理成员 · 物业所有者";
  if (book.role === "admin") return "全部业务权限 · 管理成员";
  const items = rightsFor(book).map((k) => permissionLabels[k]);
  if (allows(book, "import")) items.push("导入与恢复备份");
  return items.length ? "查看 · " + items.join(" · ") : "仅查看";
}

// V3 business commands are replayable. Import and legacy snapshots use full ledger validation.
export function reconcile(db) {
  const totals=new Map();
  const periods=new Set();
  for(const r of live(db,"rent_records")){
    const n=(totals.get(r.contract_id)||0)+r.amount_cents;
    check(Number.isSafeInteger(n),"租金合计超出范围");
    totals.set(r.contract_id,n);
    if(r.remark==="周期收租"){
      const key=r.contract_id+"/"+r.period_start;
      check(!periods.has(key),"同一合同同一期租金不能重复入账");
      periods.add(key);
    }
  }
  const movements=new Map();
  for(const r of live(db,"deposit_records")){
    const m=movements.get(r.contract_id)||{receive:0,refund:0,deduct:0,balance:0};
    m[r.kind]+=r.amount_cents;
    m.balance+=r.kind==="receive"?r.amount_cents:-r.amount_cents;
    movements.set(r.contract_id,m);
  }
  for(const m of movements.values()){
    check(Number.isSafeInteger(m.balance)&&m.balance>=0&&m.balance===m.receive-m.refund-m.deduct,"押金流水对账失败");
  }
}
export function auditCommand(db,changes,command) {
  // Recognize older two-row payments even if sent as general edits.
  if((!command||command==="edit")&&changes.length===2){
    const pair=changes.find(([k])=>k==="contracts");
    const receipt=changes.find(([k,r])=>k==="rent_records"&&!r.is_deleted&&r.remark==="周期收租");
    if(pair&&receipt&&active(db).some(c=>c.uuid===pair[1].uuid)){
      changes=[pair,receipt];
      command="collect";
    }
  }
  if(!command)return;
  check(["collect","checkout","settle","deposit","edit","restore"].includes(command),"不支持的操作版本");
  if(command==="edit"||command==="restore")return;
  const isDeposit=command==="deposit",settle=command==="settle";
  check(changes.length===(isDeposit?1:settle?3:2),"交易不完整");
  const [kind,r]=changes[0],id=isDeposit?r.contract_id:r.uuid;
  const c=live(db,"contracts").find(x=>x.uuid===id);
  check(c,"合同不存在");
  if(!isDeposit){
    const [type,receipt]=changes[1];
    check(kind==="contracts"&&type==="rent_records"&&!receipt.is_deleted&&!db.rent_records.some(x=>x.uuid===receipt.uuid),"租金流水重复或缺失");
    const expected=payment(c,receipt.uuid,receipt.paid_at,command==="collect"?null:receipt.amount_cents);
    const fields=[
      ["uuid","house_id","tenant_id","start_date","end_date","rent_cents","deposit_cents","next_due_date","pay_cycle","status","is_deleted"],
      ["contract_id","period_start","period_end","amount_cents","remark"]
    ];
    fields.forEach((keys,i)=>{
      for(const key of keys)check(changes[i][1][key]===expected[i][1][key],"收租金额、期间或合同状态不一致");
    });
  }
  if(isDeposit||settle){
    const [type,d]=changes[changes.length-1];
    check(type==="deposit_records"&&d.contract_id===id&&!d.is_deleted&&!db.deposit_records.some(x=>x.uuid===d.uuid),"押金流水重复或合同不符");
    const before=depositSummary(db,id,d.paid_at);
    if(settle)check(d.kind==="refund"&&d.paid_at===changes[1][1].paid_at&&d.amount_cents===before.balance&&d.amount_cents===depositSummary(db,id).balance,"押金余额已变化，请重新核对");
    const closing=before.balance+(d.kind==="receive"?d.amount_cents:-d.amount_cents);
    check(Number.isSafeInteger(closing)&&closing>=0&&closing<=c.deposit_cents,"押金金额与余额不符");
  }
}
