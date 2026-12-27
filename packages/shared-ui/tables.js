// User-facing CSV files have no hidden columns. Internal UUIDs stay in the ledger.
const tableSpecs=[
  ["在租","ID","房源","租客姓名","联系电话","租金","起租日","合同到期日"],
  ["退租","ID","房源","租客姓名","联系电话"],
  ["维修","ID","房源","累计维修项目","金额"]
];
const csvSlots=90000;
function csvNumber(seed){
  let n=0;
  for(const ch of seed)n=(Math.imul(31,n)+ch.charCodeAt(0))>>>0;
  return n%csvSlots;
}
function tableKey(volume,id){return volume+":"+id}
function tableIndex(db,prior={},pending=[]) {
  const ids={...prior},owners=new Map(),used=new Map();
  const reserve=(slot,key)=>{
    check(!owners.has(slot),"五位 ID 索引冲突，已停止导入");
    owners.set(slot,key);
    const vol=Number(slot.split(":")[0]);
    used.set(vol,(used.get(vol)||0)+1);
  };
  for(const [key,slot] of Object.entries(ids))reserve(slot,key);
  for(const p of pending)reserve(tableKey(p.volume,p.cells[0]),"pending");
  let volume=1;
  // Sort before allocating so the same cloud snapshot produces the same assignments.
  const keys=["contracts","repairs"].flatMap(k=>db[k].map(r=>k+"/"+r.uuid)).sort();
  // CSV-created leases carry their public number across devices in their UUID suffix.
  for(const key of keys){
    if(ids[key]||!key.startsWith("contracts/"))continue;
    const encoded=/-8ca5-a25b-(\d{7})([1-9]\d{4})$/.exec(key);
    if(!encoded||+encoded[1]===0)continue;
    const slot=tableKey(+encoded[1],encoded[2]);
    if(!owners.has(slot)){reserve(slot,key);ids[key]=slot}
  }
  for(const key of keys){
    if(ids[key])continue;
    while(used.get(volume)===csvSlots)volume++;
    let n=csvNumber(key);
    while(owners.has(tableKey(volume,n+10000)))n=(n+1)%csvSlots;
    const slot=tableKey(volume,n+10000);
    reserve(slot,key);
    ids[key]=slot;
  }
  return {ids,owners};
}
function tableView(db,ids,pending=[]){
  const houses=new Map(live(db,"houses").map(r=>[r.uuid,r.name]));
  const people=new Map(live(db,"tenants").map(r=>[r.uuid,r]));
  const tables=tableSpecs.map(()=>new Map([[1,[]]]));
  const add=(kind,volume,cells)=>{
    const parts=tables[kind];
    if(!parts.has(volume))parts.set(volume,[]);
    parts.get(volume).push(cells);
  };
  const money=n=>(n/100).toFixed(2);
  for(const c of live(db,"contracts")){
    const [volume,id]=ids["contracts/"+c.uuid].split(":");
    const t=people.get(c.tenant_id);
    check(t&&houses.has(c.house_id),"合同缺少房源或租客，无法导出");
    const cells=[id,houses.get(c.house_id),t.name,t.phone];
    if(c.status==="active")cells.push(money(c.rent_cents),c.start_date,c.end_date);
    add(c.status==="active"?0:1,+volume,cells);
  }
  for(const r of live(db,"repairs")){
    const [volume,id]=ids["repairs/"+r.uuid].split(":");
    check(houses.has(r.house_id),"维修缺少房源，无法导出");
    add(2,+volume,[id,houses.get(r.house_id),r.item,money(r.cost_cents)]);
  }
  for(const p of pending)add(p.kind,p.volume,p.cells);
  for(const parts of tables)for(const rows of parts.values())rows.sort((a,b)=>Number(a[0])-Number(b[0]));
  return tables;
}
function encodeTable(kind,rows){
  const lines=[tableSpecs[kind].slice(1).join(",")];
  for(const row of rows)lines.push(row.map((v,i)=>csvCell(v,kind!==2&&i===3)).join(","));
  return "\ufeff"+lines.join("\r\n")+"\r\n";
}
function decodeTable(body){
  const lines=csvRows(body.replace(/^\ufeff/,""));
  const head=lines.shift();
  const legacy=head?.join(",")==="ID,房源,租客姓名,联系电话,租金,合同到期日";
  const kind=legacy?0:tableSpecs.findIndex(s=>head?.length===s.length-1&&head.every((v,i)=>v===s[i+1]));
  check(kind>=0,"表头不符，请使用在租、退租或维修模板，不可增加列");
  const seen=new Set();
  for(const [i,cells] of lines.entries()){
    const label=tableSpecs[kind][0]+" 第 "+(i+2)+" 行";
    try{
      check(cells.length===head.length,"列数与表头不符");
      const id=cells[0];
      check(/^[1-9]\d{4}$/.test(id),"ID 必须是 10000 至 99999 的五位数");
      check(!seen.has(id),"重复 ID "+id);
      seen.add(id);
      for(let j=1;j<cells.length;j++){
        if(cells[j].startsWith("'"))cells[j]=cells[j].slice(1);
        check(!cells[j].includes("\ufffd")&&!cells[j].includes("\0"),"请使用 UTF-8 编码");
        check(cells[j].length<=500,"单元格超出业务字段长度");
      }
      check(cells[1].trim()&&cells[2].trim(),"房源和姓名或维修项目不能为空");
      if(kind!==2)check(!/^[+-]?\d+(\.\d+)?e[+-]?\d+$/i.test(cells[3]),"电话已变成科学计数，请按文本保存");
      if(kind!==1){
        const col=kind===0?4:3, amount=csvMoney(cells[col]);
        check(kind!==0||amount>0,"租金必须大于零");
        cells[col]=(amount/100).toFixed(2);
      }
      if(kind===0){
        if(legacy)cells.splice(5,0,"");
        else cells[5]=csvDate(cells[5]);
        cells[6]=csvDate(cells[6]);
        check(!cells[5]||cells[5]<=cells[6],"起租日不得晚于合同到期日");
      }
    }catch(e){throw Error(label+" · "+e.message)}
  }
  return {kind,lines,legacy};
}
async function tableScope(s){
  const raw=new TextEncoder().encode(partition(s));
  const digest=await crypto.subtle.digest("SHA-256",raw);
  return Array.from(new Uint8Array(digest).slice(0,8),n=>n.toString(16).padStart(2,"0")).join("");
}
function tablePlan(snapshot,kind,volume,lines,recognized){
  const {db,csvPending=[]}=snapshot;
  const {ids,owners}=tableIndex(db,snapshot.csvIds,csvPending);
  const tables=tableView(db,ids,csvPending);
  const rows=new Map((tables[kind].get(volume)||[]).map(r=>[r[0],r]));
  const maps=Object.fromEntries(types.map(k=>[k,new Map(db[k].map(r=>[r.uuid,r]))]));
  const payments=new Set(live(db,"rent_records").map(r=>r.contract_id));
  const edits=new Map(),pending=[...csvPending],diffs=[];
  const phones=new Map();
  const linked=new Map();
  for(const c of live(db,"contracts"))linked.set(c.tenant_id,(linked.get(c.tenant_id)||0)+1);
  const put=(k,r)=>edits.set(k+"/"+r.uuid,[k,r]);
  let equal=0,created=0;
  const originalNames=new Set(live(db,"houses").map(h=>h.name));
  const byName=new Set();
  for(const cells of lines){
    const [id,house,person,phone,rent,start,end]=cells;
    const slot=tableKey(volume,id),key=owners.get(slot),old=rows.get(id);
    const error=msg=>check(false,"ID "+id+" · "+msg);
    if(!key){
      if(kind===0){
        if(!start)error("旧表缺少起租日，无法创建新合同");
        if(originalNames.has(house))error("本机已有同名房源，请使用原表的 ID 核对，避免重复建房");
        const signature=JSON.stringify(cells.slice(1));
        if(byName.has(signature))error("存在编号不同但全部资料相同的在租记录");
        byName.add(signature);
        const house_id=uid(),tenant_id=uid(),price=csvMoney(rent);
        const uuid=uid().slice(0,14)+"8ca5-a25b-"+String(volume).padStart(7,"0")+id;
        check(volume<=9999999,"卷号无效");
        put("houses",{uuid:house_id,name:house,address:"",area:"",meter_info:"",remark:"",base_rent_cents:price,deposit_cents:0});
        put("tenants",{uuid:tenant_id,name:person,phone,id_card:"",remark:""});
        put("contracts",{uuid,house_id,tenant_id,rent_cents:price,start_date:start,end_date:end,
          next_due_date:start,pay_cycle:1,deposit_cents:0,status:"active"});
        ids["contracts/"+uuid]=slot;
        created++;
      }else pending.push({kind,volume,cells});
      continue;
    }
    if(!old)error("与其他类别、已退租或已删除记录冲突");
    if(old[1]!==house || old[2]!==person)error("房源、租客或维修项目不一致，禁止按名称覆盖");
    if(kind!==2 && key!=="pending"){
      const lease=maps.contracts.get(key.split("/")[1]);
      if(phones.has(lease.tenant_id)&&phones.get(lease.tenant_id)!==phone)error("同一租客电话不一致");
      phones.set(lease.tenant_id,phone);
    }
    if(kind===0&&!start)cells[5]=old[5];
    if(old.every((v,i)=>cells[i]===v)){equal++;continue}
    if(!recognized||key==="pending")error("编号相同但内容不同，需核对原始文件");
    const [k,uuid]=key.split("/"),r=maps[k].get(uuid);
    if(kind===2)put(k,{...r,cost_cents:csvMoney(cells[3])});
    else{
      const tenant=maps.tenants.get(r.tenant_id);
      if(phone!==tenant.phone){
        if(linked.get(tenant.uuid)>1)error("电话涉及多份合同，请在租客档案中核对");
        put("tenants",{...tenant,phone});
      }
      if(kind===0&&(old[4]!==rent||old[5]!==cells[5]||old[6]!==end)){
        if(payments.has(uuid))error("已有收租流水，不可覆盖租金、起租日或到期日");
        if(end<cells[5])error("到期日早于起租日");
        if(r.start_date!==cells[5]&&r.next_due_date!==r.start_date)error("已有交租进度，请先核对起租日");
        put(k,{...r,rent_cents:csvMoney(rent),start_date:cells[5],end_date:end,
          next_due_date:r.next_due_date===r.start_date?cells[5]:r.next_due_date});
      }
    }
    diffs.push(id+" · "+cells.map((v,i)=>v===old[i]?"":tableSpecs[kind][i+1]+" "+(old[i]||"空")+" → "+(v||"空")).filter(Boolean).join("，"));
  }
  return {ids,pending,changes:[...edits.values()],diffs,equal,created,added:pending.length-csvPending.length};
}
