// User-facing CSV files have no hidden columns. Internal UUIDs stay in the ledger.
const tableSpecs=[
  ["在租","ID","房源","租客姓名","联系电话","租金","起租日","合同到期日"],
  ["退租","ID","房源","租客姓名","联系电话"],
  ["维修","ID","房源","累计维修项目","金额"]
];
function houseLabel(h){
  return h.room_no ? h.name+" · "+h.room_no : h.name;
}
function tableView(db,ids,pending=[],includeDeposit=false){
  const houses=new Map(live(db,"houses").map(r=>[r.uuid,houseLabel(r)]));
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
    if(includeDeposit&&c.status==="active")cells.push(c.deposit_cents/100);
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
// Reserve explicit IDs across every sheet before assigning any missing ones.
function fillImportIds(snapshot,groups,notes=[]){
  const replacements=new Map();
  const {ids,owners}=tableIndex(snapshot.db,snapshot.csvIds,snapshot.csvPending);
  const reserved=new Set(),matches=new Map(),signature=(k,v,row)=>JSON.stringify([k,v,...row.slice(1)]);
  for(const {volume,lines} of groups)for(const [id] of lines){
    if(!id)continue;
    const slot=tableKey(volume,id);
    check(!reserved.has(slot),"跨表重复 ID "+id);
    reserved.add(slot);
  }
  const view=tableView(snapshot.db,ids,snapshot.csvPending);
  // Public numbers are unique across all sheets of a volume, including retired slots.
  // Never redirect a write based on a name. Exact matches only suppress duplicates.
  const occupied=new Map(), houses=new Map(snapshot.db.houses.map(h=>[h.uuid,houseLabel(h)]));
  const knownNames=new Set(houses.values());
  const retired=new Map();
  for(const kind of ["contracts","repairs"])for(const r of snapshot.db[kind]){
    if(r.is_deleted)retired.set(ids[kind+"/"+r.uuid],houses.get(r.house_id));
  }
  view.forEach((parts,k)=>{
    for(const [v,rows] of parts)for(const row of rows){
      const key=signature(k,v,row);
      matches.set(key,matches.has(key)?null:row[0]);
      occupied.set(tableKey(v,row[0]),{kind:k,row});
    }
  });
  for(const group of groups){
    const {kind,volume,lines,amounts}=group;
    let keep=0;
    for(let i=0;i<lines.length;i++){
      const row=lines[i],id=row[0],slot=tableKey(volume,id),old=occupied.get(slot);
      const label=tableSpecs[kind][0]+" · ID "+id;
      if(id && owners.has(slot) && (!old || old.kind!==kind || old.row[1]!==row[1] || old.row[2]!==row[2])){
        const same=matches.get(signature(kind,volume,row));
        const source=old?tableSpecs[old.kind][0]:"历史保留";
        const reason=label+"（原编号属于"+source+"记录）";
        const sameHouse=(old?.row[1]??retired.get(slot))===row[1];
        if(same!==undefined || (sameHouse&&(!old || (old.kind!==2&&kind!==2))) ||
           (kind===0 && knownNames.has(row[1])) || (old?.kind===kind && old.row[2]===row[2])){
          const why=same?"已有相同资料 ID "+same+"，保留原金额和流水":
            same===null?"多条资料相同，请核对原编号":"请核对房源和原记录状态，未覆盖或恢复";
          notes.push(reason+"，跳过。"+why);
          continue;
        }
        // Allocate only after reserving every explicit number. Keep deposits aligned
        // with their source row even if an earlier row was skipped.
        row[0]="";
        replacements.set(row,reason);
      }
      lines[keep]=row;
      if(amounts)amounts[keep]=amounts[i];
      keep++;
    }
    lines.length=keep;
    if(amounts)amounts.length=keep;
  }
  let assigned=0;
  for(const {kind,volume,lines} of groups)for(const row of lines){
    if(row[0])continue;
    const key=signature(kind,volume,row);
    let id=matches.get(key);
    check(id!==null,"有多条相同记录，请填写原五位 ID");
    if(!id){
      let n=csvNumber(key),tries=0;
      while(owners.has(tableKey(volume,n+10000))||reserved.has(tableKey(volume,n+10000))){
        check(++tries<csvSlots,"本卷编号已满，请使用下一卷");
        n=(n+1)%csvSlots;
      }
      id=String(n+10000);matches.set(key,id);assigned++;
    }
    const slot=tableKey(volume,id);
    check(!reserved.has(slot),"有相同资料，请核对记录或指定五位 ID");
    reserved.add(slot);row[0]=id;
    if(replacements.has(row))notes.push(replacements.get(row)+"，改用 "+id);
  }
  return assigned;
}
function importNotes(notes){
  return notes.length?"<h3>编号核对 · "+notes.length+" 条</h3>"+notes.map(note=>"<p>"+esc(note)+"</p>").join(""):"";
}
function decodeTable(body,allowAuto=false){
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
      let id=cells[0].normalize("NFKC").replace(/[\u200b-\u200d\ufeff]/g,"").trim()
        .replace(/^['’]{1,2}\s*/,"").replace(/^(\d{2}),(\d{3})(?=\.0+$|$)/,"$1$2").replace(/\.0+$/,"");
      if(allowAuto&&/^(?:\d{0,4}|0\d{4})$/.test(id))id="";
      check((allowAuto&&!id)||/^[1-9]\d{4}$/.test(id),"ID 应为五位数字，新增可留空");
      check(!id||!seen.has(id),"重复 ID "+id);
      cells[0]=id;
      if(id)seen.add(id);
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
function tablePlan(snapshot,kind,volume,lines,recognized,deposits=null,details=null,cycles=null){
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
  const originalNames=new Set(live(db,"houses").map(h=>houseLabel(h)));
  const byName=new Set();
  for(const cells of lines){
    const [id,house,person,phone,rent,start,end]=cells;
    const detail=details?.get(cells);
    const slot=tableKey(volume,id),key=owners.get(slot),old=rows.get(id);
    const error=msg=>check(false,"ID "+id+" · "+msg);
    if(!key){
      if(kind===0){
        if(!start)error("旧表缺少起租日，无法创建新合同");
        if(detail?.room_no&&byName.has(house))error("同一小区房号有多份在租合同，请核对");
        if(detail?.room_no)byName.add(house);
        if(originalNames.has(house))error("本机已有同名房源，请使用原表的 ID 核对，避免重复建房");
        const signature=JSON.stringify(cells.slice(1));
        if(byName.has(signature))error("存在编号不同但全部资料相同的在租记录");
        byName.add(signature);
        const house_id=uid(),tenant_id=uid(),price=csvMoney(rent);
        const uuid=uid().slice(0,14)+"8ca5-a25b-"+String(volume).padStart(7,"0")+id;
        check(volume<=9999999,"卷号无效");
        put("houses",{uuid:house_id,name:house,address:"",area:"",meter_info:"",remark:"",base_rent_cents:price,deposit_cents:0,...detail});
        put("tenants",{uuid:tenant_id,name:person,phone,id_card:"",remark:""});
        put("contracts",{uuid,house_id,tenant_id,rent_cents:price,start_date:start,end_date:end,
          next_due_date:start,pay_cycle:cycles?.get(cells)??1,deposit_cents:deposits?.get(id)??0,status:"active"});
        ids["contracts/"+uuid]=slot;
        created++;
      }else pending.push({kind,volume,cells});
      continue;
    }
    if(!old)error("与其他类别、已退租或已删除记录冲突");
    if(old[1]!==house || old[2]!==person)error("房源、租客或维修项目不一致，禁止按名称覆盖");
    if(kind!==2 && key!=="pending"){
      const lease=maps.contracts.get(key.split("/")[1]);
      if(cycles?.has(cells)&&cycles.get(cells)!==lease.pay_cycle)error("付款方式与已签合同不一致，请核对原合同");
      if(detail){
        const existing=maps.houses.get(lease.house_id);
        if(Object.keys(detail).some(f=>(existing[f]??"")!==detail[f]))
          error("房源资料与现有记录不同，请在房源详情核对后重新导出");
      }
      if(deposits?.has(id)&&deposits.get(id)!==lease.deposit_cents)
        error("押金与原合同不符，请在押金管理中核对");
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

// Compare exported cells and volume/ID pairs independently of DB row order.
function compareTables(local,remote){
  function rows(db,ids,pending=[]){
    return tableView(db,tableIndex(db,ids,pending).ids,pending).map(parts=>{
      const map=new Map();
      for(const [volume,lines] of parts)for(const line of lines)
        map.set(tableKey(volume,line[0]),JSON.stringify(line));
      return map;
    });
  }
  check(remote.csv,"云端编号服务未就绪，请稍后重试");
  const a=rows(local.db,local.csvIds,local.csvPending);
  const b=rows(remote.db,remote.csv.ids,remote.csv.pending);
  return a.map((part,k)=>{
    let different=0;
    for(const key of new Set([...part.keys(),...b[k].keys()]))
      if(part.get(key)!==b[k].get(key))different++;
    return {label:tableSpecs[k][0],local:part.size,cloud:b[k].size,different};
  });
}

function fullBackup(owner,db,time,extras){
  const {ids}=tableIndex(db,extras.csvIds,extras.csvPending);
  return JSON.stringify({schema:1,...owner,time,db,csvIds:ids,csvPending:extras.csvPending||[]});
}
function backupExtras(file,source,merged){
  const ids={...source.csvIds},pending=[...(source.csvPending||[])];
  const saved=new Map(pending.map(p=>[tableKey(p.volume,p.cells[0]),p]));
  for(const [key,slot] of Object.entries(file.csvIds||{})){
    check(/^(contracts|repairs)\/[a-f0-9-]{36}$/.test(key)&&typeof slot==="string"&&/^[1-9]\d{0,6}:[1-9]\d{4}$/.test(slot),"备份编号无效");
    check(!ids[key]||ids[key]===slot,"备份编号与本机不一致");
    ids[key]=slot;
  }
  for(const {kind,volume,cells} of file.csvPending||[]){
    check([1,2].includes(kind)&&Number.isInteger(volume)&&volume>0&&volume<=9999999&&Array.isArray(cells)&&cells.every(x=>typeof x==="string"),"历史记录格式错误");
    const row=decodeTable(encodeTable(kind,[cells])).lines[0];
    check(row&&JSON.stringify(row)===JSON.stringify(cells),"历史记录内容错误");
    const slot=tableKey(volume,row[0]),old=saved.get(slot);
    if(old)check(old.kind===kind&&JSON.stringify(old.cells)===JSON.stringify(row),"备份历史记录冲突 "+slot);
    else{const record={kind,volume,cells:row};saved.set(slot,record);pending.push(record)}
  }
  return {csvIds:tableIndex(merged,ids,pending).ids,csvPending:pending,csvVerified:false};
}
