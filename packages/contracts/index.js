import {
  live,
  check,
  types,
  validate,
  allows,
  validDate,
  canCollectRent,
  payment,
  auditCommand,
  apply,
} from "../domain/index.js";
export const fields = {
  houses: "name address area base_rent_cents deposit_cents meter_info remark",
  tenants: "name phone id_card remark",
  contracts:
    "house_id tenant_id start_date end_date pay_cycle rent_cents deposit_cents next_due_date status",
  rent_records:
    "contract_id period_start period_end amount_cents paid_at remark",
  repairs: "house_id repair_date item cost_cents payer remark",
  deposit_records: "contract_id kind amount_cents paid_at remark",
};
export function clean(k, r, previous) {
  check(types.includes(k));
  const obj = { uuid: r.uuid, is_deleted: r.is_deleted ?? 0 };
  if (r.trash_group !== undefined && obj.is_deleted) {
    check(typeof r.trash_group === "string" && /^[a-f0-9-]{36}$/.test(r.trash_group), "回收分组标记无效");
    obj.trash_group = r.trash_group;
  }
  for (const f of fields[k].split(" ")) {
    const v = r[f];
    if (f.endsWith("_cents") || f === "pay_cycle")
      check(Number.isSafeInteger(v));
    else check(typeof v === "string");
    obj[f] = v;
  }
  // Older clients omit the room and phone. Only an explicit empty string clears them.
  if(k==="houses")for(const field of ["room_no","management_phone"]){
    const v=r[field]===undefined?previous?.[field]:r[field];
    if(v===undefined)continue;
    check(typeof v==="string"&&v.length<=150&&!/[\r\n\0]/.test(v),"房号或管理处电话格式错误");
    obj[field]=v.trim();
  }
  // A restored, closed lease stays historical and must not return to trash
  // on export/import or on a trip through a sync operation. Legacy rows
  // have no flag; omit false to preserve the previous canonical format.
  if (k === "contracts" && r.restored_from_trash !== undefined) {
    check(typeof r.restored_from_trash === "boolean", "合同恢复标记无效");
    if (r.restored_from_trash) {
      check(r.status === "closed", "仅已退租合同可恢复为历史合同");
      obj.restored_from_trash = true;
    }
  }
  return obj;
}
export function assertScope(s, o) {
  check(
    s.account_id === o.account_id && s.workspace_id === o.workspace_id,
    "账本不匹配，已暂停",
  );
}
// CSV is an editable projection. JSON remains the complete, private backup.
const csvSections = [
  ["当前租客信息", "姓名", "电话", "房源名称", "租金（元/月）", "合同期", "押金（元）"],
  ["退租租客信息", "姓名", "电话", "房源名称"],
  ["历史所有维修记录", "维修日期", "房源名称", "维修项目", "费用（元）", "承担方", "备注"],
];
const csvRef = "关联信息（导入用，请勿修改）";
function csvCell(value,asText=false) {
  const str=String(value);
  // Escape spreadsheet formula prefixes, as well as the escape character itself.
  const escape=(asText && str) || /^(?:'|[\t\r\n]|\s*[=+@\-＝＋＠－])/.test(str);
  const safe=escape ? "'"+str : str;
  return '"'+safe.replaceAll('"','""')+'"';
}
function csvRows(text) {
  const rows=[];
  let field="",row=[],quoted=false,ended=false;
  for(let i=0;i<=text.length;i++) {
    const c=i===text.length?"\n":text[i];
    if(quoted) {
      if(c!=='"') field+=c;
      else if(text[i+1]==='"'){ field+='"'; i++; }
      else { quoted=false; ended=true; }
    } else if(c==="," || c==="\n" || c==="\r") {
      row.push(field);
      field=""; ended=false;
      if(c!==",") {
        if(row.some(x=>x!=="")) rows.push(row);
        row=[];
        if(c==="\r" && text[i+1]==="\n") i++;
      }
    } else if(c==='"' && !field && !ended) quoted=true;
    else {
      check(!ended && c!=='"', "CSV 引号或分隔符错误");
      field+=c;
    }
  }
  check(!quoted,"CSV 内容不完整，缺少结束引号");
  return rows;
}
export function coreCounts(db) {
  const leases=live(db,"contracts");
  const linked=new Set(leases.map(c=>c.tenant_id));
  return {
    current:leases.filter(c=>c.status==="active").length,
    closed:leases.filter(c=>c.status==="closed").length,
    repairs:live(db,"repairs").length,
    unlinked:live(db,"tenants").filter(t=>!linked.has(t.uuid)).length
  };
}
function csvMoney(value) {
  const match=/^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(value);
  check(match,"金额应为非负数字，最多两位小数");
  const amount=Number(match[1])*100 + Number((match[2]||"").padEnd(2,"0"));
  check(amount<=12000000000000,"金额超出范围");
  return amount;
}
function csvDate(value) {
  // Accept an unambiguous year-first date after editing in a spreadsheet.
  const parts=/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(value.trim());
  check(parts,"日期请使用 YYYY-MM-DD");
  const date=parts[1]+"-"+parts[2].padStart(2,"0")+"-"+parts[3].padStart(2,"0");
  check(validDate(date),"日期无效");
  return date;
}
function coreCsv(s,db) {
  validate(db);
  const index=k=>new Map(db[k].map(r=>[r.uuid,r]));
  const houses=index("houses"),tenants=index("tenants");
  const groups=[[],[],[]];
  const money=n=>(n/100).toFixed(2);
  const ref=(h,r,...extra)=>["HM3",s.workspace_id,s.account_id,h.uuid,r.uuid,h.base_rent_cents,h.deposit_cents,...extra].join("|");
  for(const c of live(db,"contracts")) {
    const t=tenants.get(c.tenant_id),h=houses.get(c.house_id);
    const row=[t.name,t.phone,h.name];
    const open=c.status==="active";
    if(open)row.push(money(c.rent_cents),c.start_date+" 至 "+c.end_date,money(c.deposit_cents));
    const history=open?[]:[c.start_date,c.end_date,c.rent_cents,c.deposit_cents,
      c.restored_from_trash===undefined?"":Number(c.restored_from_trash)];
    row.push(ref(h,c,c.status,c.tenant_id,c.pay_cycle,c.next_due_date,...history));
    groups[open?0:1].push(row);
  }
  for(const r of live(db,"repairs").sort((a,b)=>b.repair_date.localeCompare(a.repair_date))) {
    const h=houses.get(r.house_id);
    groups[2].push([r.repair_date,h.name,r.item,money(r.cost_cents),r.payer,r.remark,ref(h,r,"repair")]);
  }
  const lines=[];
  const line=(cells,phone=false)=>cells.map((v,i)=>csvCell(v,phone && i===1)).join(",");
  csvSections.forEach(([title,...columns],i)=>{
    const rows=groups[i];
    const gap=Array(6-columns.length).fill("");
    lines.push(line([title,rows.length+" 条",...Array(5).fill("")]),line([...columns,...gap,csvRef]));
    for(const row of rows)lines.push(line([...row.slice(0,-1),...gap,row.at(-1)],i!==2));
  });
  return "\ufeff"+lines.join("\r\n")+"\r\n";
}
function readCoreCsv(s,text,db) {
  const rows=csvRows(text);
  const old=Object.fromEntries(types.map(k=>[k,new Map((db?.[k]||[]).map(r=>[r.uuid,r]))]));
  const maps=Object.fromEntries(types.map(k=>[k,new Map()]));
  const unescapeCell=x=>x.startsWith("'")?x.slice(1):x;
  const integer=x=>{
    check(/^\d+$/.test(x)&&Number.isSafeInteger(+x),"关联金额或周期无效");
    return +x;
  };
  function put(k,obj) {
    const value=clean(k,obj),prior=maps[k].get(obj.uuid);
    check(!prior || (["houses","tenants"].includes(k)&&JSON.stringify(prior)===JSON.stringify(value)),
      "重复记录或同一房源、租客的资料不一致");
    check(!old[k].get(obj.uuid)?.is_deleted,"原记录已删除，请先从回收站恢复");
    maps[k].set(obj.uuid,value);
  }
  let pos=0;
  for(const [section,[title,...columns]] of csvSections.entries()) {
    const heading=rows[pos++],labels=rows[pos++];
    check(heading?.[0]===title && /^\d+ 条$/.test(heading[1]) && heading.slice(2).every(x=>!x),
      "缺少栏目或条数错误："+title);
    const header=[...columns,...Array(6-columns.length).fill(""),csvRef];
    check(header.every((name,i)=>labels?.[i]===name)&&labels.slice(header.length).every(x=>!x),
      title+" 的列名或顺序已改变");
    const count=parseInt(heading[1],10);
    check(count<=rows.length-pos,title+" 不完整，请检查条数");
    for(let i=0;i<count;i++) {
      try {
        const row=rows[pos++].map(unescapeCell);
        check(row.length>=header.length && row.slice(header.length).every(x=>!x) && row.slice(columns.length,6).every(x=>!x),"列数或空白列错误");
        const ids=row[6].split("|");
        const [tag,workspace_id,account_id,house_id,uuid,base,deposit,status,tenant_id,cycle,next,start,end,rent,bond,restored]=ids;
        check(tag==="HM3" && ids.length===[11,16,8][section] && status===["active","closed","repair"][section],"关联信息缺失或已损坏");
        assertScope(s,{account_id,workspace_id});
        const h=old.houses.get(house_id);
        put("houses",{uuid:house_id,address:"",area:"",meter_info:"",remark:"",
          base_rent_cents:integer(base),deposit_cents:integer(deposit),...h,name:row[section===2?1:2]});
        if(section===2) {
          check(!old.repairs.has(uuid)||old.repairs.get(uuid).house_id===house_id,"维修记录所属房屋不一致");
          put("repairs",{uuid,house_id,repair_date:csvDate(row[0]),item:row[2],cost_cents:csvMoney(row[3]),payer:row[4],remark:row[5]});
          continue;
        }
        const existing=old.contracts.get(uuid);
        check(!existing || (existing.house_id===house_id && existing.tenant_id===tenant_id && existing.status===status),
          "合同归属或退租状态已经变化，请先核对");
        check(!/^[+\-]?\d+(\.\d+)?[Ee][+-]?\d+$/.test(row[1]),"电话被转换为科学计数，请按文本保存");
        put("tenants",{uuid:tenant_id,id_card:"",remark:"",...old.tenants.get(tenant_id),name:row[0],phone:row[1]});
        const dates=(section?[start,end]:row[4].split(/\s*至\s*/)).map(csvDate);
        check(dates.length===2 && dates.every(validDate),"合同期请使用 YYYY-MM-DD 至 YYYY-MM-DD");
        const c={uuid,house_id,tenant_id,status,start_date:dates[0],end_date:dates[1],
          rent_cents:section?integer(rent):csvMoney(row[3]),deposit_cents:section?integer(bond):csvMoney(row[5]),
          pay_cycle:integer(cycle),next_due_date:next};
        if(section && restored!==""){
          check(["0","1"].includes(restored),"退租标记无效");
          c.restored_from_trash=restored==="1";
        }
        if(existing) {
          // Never rewind a rent schedule or a closed lease from an older CSV.
          if(section) {
            put("contracts",existing);
            continue;
          }
          else {
            c.pay_cycle=existing.pay_cycle;
            c.next_due_date=existing.next_due_date;
            if(db.rent_records.some(r=>!r.is_deleted&&r.contract_id===uuid))
              check(["start_date","end_date","rent_cents","deposit_cents"].every(k=>c[k]===existing[k]),
                "已有租金流水，不能通过 CSV 改写合同金额或日期");
            else if(existing.next_due_date===existing.start_date) c.next_due_date=c.start_date;
          }
        }
        put("contracts",c);
      } catch(e) { throw Error(title+" 第 "+(i+1)+" 条："+e.message); }
    }
  }
  check(pos===rows.length,"CSV 有未识别的记录，请检查各栏条数");
  return Object.fromEntries(types.map(k=>[k,[...maps[k].values()]]));
}

export function encodeFile(s, db, csv, time) {
  if(csv)return coreCsv(s,db);
  return JSON.stringify({schema:1,account_id:s.account_id,workspace_id:s.workspace_id,time,db});
}
export function decodeFile(s, text, current) {
  text=text.trim();
  let data;
  if (/^"?当前租客信息"?,/.test(text)) {
    data=readCoreCsv(s,text,current);
  } else if (text.startsWith("workspace_id,account_id,time,entity,json")) {
    data = Object.fromEntries(types.map((k) => [k, []]));
    for (const [w,a,t,k,raw,...extra] of csvRows(text).slice(1)) {
      check(w===s.workspace_id&&a===s.account_id&&/^\d+$/.test(t)&&types.includes(k)&&!extra.length,"CSV 账本或格式错误");
      data[k].push(JSON.parse(raw));
    }
  } else {
    const file = JSON.parse(text);
    assertScope(s, file);
    check(file.schema === 1);
    data = file.db;
    // Version-1 snapshots created before deposits contain no deposit ledger.
    if (data && !Object.hasOwn(data,"deposit_records")) data.deposit_records=[];
  }
  validate(data);
  return types.flatMap((k) => data[k].map((r) => [k, clean(k, r)]));
}

// A JSON snapshot or CSV merge can exceed the API limit of 80 changes and
// a bounded request body. Preflight the final merge and every intermediate
// batch before persisting anything. Parents precede additions, and parent
// deletions follow the dependent deletions. Preserve the owner's merge
// semantics instead of silently replacing unrelated records.
export function planImport(db, input, now, withBases=false) {
  const existing = Object.fromEntries(types.map(k => [k, new Map(db[k].map(r => [r.uuid, r]))]));
  const changes = input.map(([k,r]) => [k, clean(k,r,existing[k]?.get(r.uuid))]).filter(([k,r]) => {
    const old = existing[k].get(r.uuid);
    if(k==="deposit_records"&&old)check(old.contract_id===r.contract_id&&old.kind===r.kind,"押金流水所属合同或类型冲突");
    return !old || JSON.stringify(clean(k,old)) !== JSON.stringify(r);
  });
  if (!changes.length) return { db, batches: [] };
  apply(db, changes, now); // full merged snapshot must be valid
  const phase = ([k,r]) => {
    const old = existing[k].get(r.uuid);
    if (k === "houses" || k === "tenants") return r.is_deleted && old ? 5 : 0;
    if (k === "contracts") {
      if (r.is_deleted && old) return 4;
      return r.status === "active" && !r.is_deleted ? 2 : 1;
    }
    // A full backup can list outflows before receipts across batch boundaries.
    if(k==="deposit_records" && !r.is_deleted && r.kind!=="receive")return 3.5;
    return 3;
  };
  const sorted = changes.slice().sort((a,b) => phase(a)-phase(b));
  const batches = [], bases = [], encoder = new TextEncoder();
  let batch = [], next = db, size=2;
  const flush = () => {
    if (!batch.length) return;
    if(withBases)bases.push(operationBase(next,batch));
    next = apply(next, batch, now);
    batches.push(batch);
    batch = [];
    size=2;
  };
  for (const row of sorted) {
    const bytes=encoder.encode(JSON.stringify(row)).length;
    check(bytes+2<=80000,"单条记录过大，无法导入");
    if(batch.length && (batch.length>=80 || size+1+bytes>80000))flush();
    size+=bytes+(batch.length?1:0);
    batch.push(row);
  }
  flush();
  return withBases?{db:next,batches,bases}:{db:next,batches};
}

// Capture only canonical business fields (not local utilities or server
// timestamps). Keep this base locally; it is never sent with an API operation.
export function operationBase(db, changes) {
  return changes.map(([kind,row]) => {
    const old = db[kind].find(r => r.uuid === row.uuid);
    return {kind, uuid:row.uuid, before:old ? clean(kind,old) : null};
  });
}
export function rebaseOperations(remote, queue, book, now) {
  validate(remote);
  let next = remote;
  for (const op of queue) {
    if (!Array.isArray(op.base) || op.base.length !== op.changes.length)
      return {ok:false,reason:"旧版本待同步操作没有原始记录，请核对后处理",details:[]};
    const actual = operationBase(next, op.changes);
    const differences = [];
    for (let i=0;i<actual.length;i++) {
      const b=op.base[i], a=actual[i], [kind,row]=op.changes[i];
      if (b.kind !== a.kind || b.uuid !== a.uuid)
        return {ok:false,reason:"待同步记录不匹配",details:[]};
      if (JSON.stringify(b.before) !== JSON.stringify(a.before))
        differences.push({kind,uuid:a.uuid,local:clean(kind,row),cloud:a.before,base:b.before});
    }
    if (differences.length)
      return {ok:false,reason:"同一记录在其他设备已有修改，请核对",details:differences};
    try {
      check(mayWrite(book,next,op.changes),"操作权限已变更");
      auditCommand(next,op.changes,op.command);
      next=apply(next,op.changes,now);
    } catch(e) {
      return {ok:false,reason:"无法安全合并："+e.message,details:[]};
    }
  }
  return {ok:true,db:next};
}

// Conflict review groups include old and new references. Transactions and their
// dependent operations are never split; unrelated groups remain in the outbox.
export function conflictRefs(op) {
  return new Set([...op.changes.map(([,r])=>r),...(op.base||[]).map(b=>b.before)]
    .filter(Boolean).flatMap(r=>[r.uuid,r.house_id,r.tenant_id,r.contract_id]).filter(Boolean));
}
export function conflictGroups(queue) {
  const groups=[];
  for(const op of queue){
    const refs=conflictRefs(op);
    const linked=groups.filter(g=>[...refs].some(id=>g.refs.has(id)));
    const ids=new Set([op.op_id,...linked.flatMap(g=>g.ops.map(x=>x.op_id))]);
    for(const g of linked)for(const ref of g.refs)refs.add(ref);
    for(const g of linked)groups.splice(groups.indexOf(g),1);
    const ops=queue.filter(x=>ids.has(x.op_id));
    groups.push({id:ops[0].op_id,ops,refs});
  }
  return groups.sort((a,b)=>queue.indexOf(a.ops[0])-queue.indexOf(b.ops[0]));
}
const conflictEqual=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function conflictRows(remote,group) {
  const rows=new Map();
  for(const op of group.ops)for(let i=0;i<op.changes.length;i++){
    const [kind,r]=op.changes[i], key=kind+"/"+r.uuid, original=op.base?.[i];
    const base=original?.kind===kind&&original.uuid===r.uuid?original.before:undefined;
    const cloud=remote[kind].find(x=>x.uuid===r.uuid);
    const prev=rows.get(key);
    rows.set(key,{kind,uuid:r.uuid,base:prev?prev.base:base,local:clean(kind,r),
      cloud:cloud?clean(kind,cloud):null});
  }
  return [...rows.values()].map((r,i)=>({...r,fields:[...new Set([...Object.keys(r.base||{}),
    ...Object.keys(r.local||{}),...Object.keys(r.cloud||{})])].filter(k=>k!=="uuid")
    .filter(k=>!conflictEqual(r.local?.[k],r.cloud?.[k])).map((key,j)=>({key,id:"field_"+i+"_"+j,
      local:r.local?.[key],cloud:r.cloud?.[key],base:r.base?.[key],
      localChanged:!conflictEqual(r.local?.[key],r.base?.[key]),
      cloudChanged:!conflictEqual(r.cloud?.[key],r.base?.[key])}))}));
}
export function canResolveEdits(group,rows,book) {
  return group.ops.every(op=>op.command==="edit"&&Array.isArray(op.base)&&op.base.length===op.changes.length)
    && rows.every(r=>["houses","tenants","contracts","repairs"].includes(r.kind)&&r.base&&r.cloud&&r.local
      && !r.base.is_deleted&&!r.cloud.is_deleted&&!r.local.is_deleted
      && (r.kind!=="contracts"||(r.base.status==="active"&&r.cloud.status==="active"&&r.local.status==="active")))
    && allows(book,"import");
}
export function resolutionChanges(remote,group,mode,choices,book,now) {
  check(["local","cloud","merge"].includes(mode),"请选择处理方式");
  if(mode==="cloud")return {changes:[],db:remote};
  const rows=conflictRows(remote,group);
  check(canResolveEdits(group,rows,book),"该组有账务、退租、删除、新签或权限变更，请先人工核对，不能强制覆盖");
  const changes=[];
  for(const r of rows){
    const next={...r.cloud};
    for(const f of r.fields){
      if(!f.localChanged)continue; // preserve independent cloud edits
      let pick="local";
      if(mode==="merge"&&f.cloudChanged){pick=choices[f.id];check(["local","cloud"].includes(pick),"请逐项选择冲突字段");}
      if(pick==="local"){
        if(f.local===undefined)delete next[f.key];else next[f.key]=f.local;
      }
    }
    if(conflictEqual(clean(r.kind,next),r.cloud))continue;
    if(r.kind==="contracts"){
      if(remote.rent_records.some(x=>x.contract_id===r.uuid&&!x.is_deleted)){
        check(["start_date","end_date","rent_cents","pay_cycle","next_due_date","house_id","tenant_id"].every(k=>conflictEqual(next[k],r.cloud[k])),
          "云端已有收租流水，不能覆盖合同金额、租期、付款周期或关联房源");
      }
      if(next.start_date!==r.cloud.start_date)check(next.next_due_date===next.start_date,"起租日和下次交租日必须一致");
    }
    changes.push([r.kind,clean(r.kind,next)]);
  }
  check(changes.length<=80&&new TextEncoder().encode(JSON.stringify(changes)).length<=80000,"关联操作组过大，请先导出副本并人工核对");
  check(!changes.length||mayWrite(book,remote,changes),"操作权限已变更");
  auditCommand(remote,changes,"edit");
  return {changes,db:changes.length?apply(remote,changes,now):remote};
}
// Keep local rows belonging to unresolved groups while applying the selected
// group's verified snapshot. Refuse an invalid hybrid instead of dropping data.
export function conflictProjection(remote,local,queue) {
  const linked=new Set(queue.flatMap(op=>[...conflictRefs(op)]));
  const related=r=>[r.uuid,r.contract_id,r.house_id,r.tenant_id].some(id=>id&&linked.has(id));
  const out=Object.fromEntries(types.map(k=>{
    const map=new Map(remote[k].filter(r=>!related(r)).map(r=>[r.uuid,r]));
    for(const r of local[k])if(related(r))map.set(r.uuid,r);
    return [k,[...map.values()]];
  }));
  validate(out);
  return out;
}

// Verify the actual rows, never a client-provided action or role.
export function mayWrite(book, db, changes) {
  if (allows(book, "import")) return true;
  const can = (k) => allows(book, k);
  const same = (k, a, b) =>
    JSON.stringify(clean(k, a)) === JSON.stringify(clean(k, b));
  if (changes.length === 1) {
    const [k, row] = changes[0];
    if (k==="deposit_records") {
      const c=db.contracts.find(c=>c.uuid===row.contract_id && !c.is_deleted);
      return !!c && !row.is_deleted && !db.deposit_records.some(r=>r.uuid===row.uuid) &&
        (row.kind==="receive" ? can("collect") :
          ["refund","deduct"].includes(row.kind) && can("checkout"));
    }
    if (!["houses", "repairs"].includes(k) || !can(k)) return false;
    const prev = db[k].find((r) => r.uuid === row.uuid);
    if ((prev?.is_deleted ?? 0) !== row.is_deleted)
      return (
        !!prev &&
        can("trash") &&
        same(k, row, { ...prev, is_deleted: row.is_deleted })
      );
    return !row.is_deleted;
  }
  if(changes.length===3&&can("checkout")&&can("bonds")){
    try{auditCommand(db,changes,"settle");return true}catch{return false}
  }
  if (changes.length !== 2) return false;
  const contract = changes.find(([k]) => k === "contracts")?.[1];
  if (!contract || contract.is_deleted) return false;
  const prev = db.contracts.find((c) => c.uuid === contract.uuid);
  const tenant = changes.find(([k]) => k === "tenants")?.[1];
  if (tenant) {
    return (
      can("lease") &&
      !prev &&
      !tenant.is_deleted &&
      contract.status === "active" &&
      contract.next_due_date === contract.start_date &&
      tenant.uuid === contract.tenant_id &&
      !db.tenants.some((t) => t.uuid === tenant.uuid)
    );
  }
  const receipt = changes.find(([k]) => k === "rent_records")?.[1];
  if (
    !receipt ||
    !prev ||
    prev.is_deleted ||
    prev.status !== "active" ||
    receipt.is_deleted ||
    db.rent_records.some((r) => r.uuid === receipt.uuid) ||
    !validDate(receipt.paid_at)
  )
    return false;
  const closing = contract.status === "closed";
  if (
    !can(closing ? "checkout" : "collect") ||
    (!closing && !canCollectRent(prev, receipt.paid_at))
  )
    return false;
  const expected = payment(
    prev,
    receipt.uuid,
    receipt.paid_at,
    closing ? receipt.amount_cents : null,
  );
  return (
    same("contracts", contract, expected[0][1]) &&
    same("rent_records", receipt, expected[1][1])
  );
}
