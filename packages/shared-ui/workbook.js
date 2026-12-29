// Store scope and volume boundaries in document properties, never in extra cells.
const cycleLabels={1:"月付",3:"季付",6:"半年付",12:"年付"};
const propertyColumns=["房号","管理处电话","面积","备注","房源月租"];
function makeWorkbook(snapshot,stamp,legacy=false){
  const {db,csvPending}=snapshot;
  const {ids}=tableIndex(db,snapshot.csvIds,csvPending);
  const tables=tableView(db,ids,csvPending,legacy!==27),book=XLSX.utils.book_new(),layout=[];
  const homes=new Map(db.houses.map(h=>[h.uuid,h]));
  const cycles=new Map(live(db,"contracts").map(c=>[ids["contracts/"+c.uuid],c.pay_cycle]));
  const bySlot=new Map(live(db,"contracts").map(c=>[ids["contracts/"+c.uuid],homes.get(c.house_id)]));
  tables.forEach((parts,k)=>{
    const [name,...header]=tableSpecs[k],rows=[header],volumes=[];
    if(k===0&&legacy!==27)header.push("押金",...(legacy?[]:[...propertyColumns,"付款方式"]));
    for(const [vol,lines] of [...parts].sort(([a],[b])=>a-b)){
      volumes.push([vol,lines.length]);
      for(const line of lines){
        const row=line.slice();
        if(k!==1)row[k===0?4:3]=Number(row[k===0?4:3]);
        if(k===0&&!legacy){
          const h=bySlot.get(tableKey(vol,row[0]));
          row[1]=h.name;
          row.push(h.room_no||"",h.management_phone||"",h.area,h.remark,h.base_rent_cents/100,cycleLabels[cycles.get(tableKey(vol,row[0]))]);
        }
        rows.push(row);
      }
    }
    check(rows.length<=1048576,"超出 Excel 单表行数，请改用完整 JSON 备份");
    layout.push(volumes);
    const sheet=XLSX.utils.aoa_to_sheet(rows);
    sheet["!cols"]=header.map((_,j)=>({wch:[11,26,k===2?36:18,k===2?16:23,16,18,18,16,13,23,12,32,16,14][j]}));
    sheet["!autofilter"]={ref:sheet["!ref"]};
    for(let i=2;i<=rows.length;i++){
      if(k!==1)sheet[(k===0?"E":"D")+i].z="#,##0.00";
      if(k===0&&legacy!==27)sheet["H"+i].z="#,##0.00";
      if(k===0&&!legacy){
        sheet["M"+i].z="#,##0.00";
        sheet["I"+i].z=sheet["J"+i].z="@";
      }
      if(k!==2)sheet["D"+i].z="@";
    }
    XLSX.utils.book_append_sheet(book,sheet,name);
  });
  book.Props={Title:"房管家",Subject:"HM27-"+stamp,Comments:JSON.stringify(layout)};
  return {book,ids};
}
async function exportWorkbook(legacy=false){
  const turn=epoch,stamp=await tableScope(scope);
  const file=await transact(async()=>{
    check(allowed("export"),"没有导出权限");
    const {book,ids}=makeWorkbook(state,stamp,legacy);
    const bytes=XLSX.write(book,{bookType:"xlsx",type:native?"base64":"array",compression:true});
    await save({...state,csvIds:ids});
    return bytes;
  },turn);
  if(turn===epoch&&file)return writeExport((legacy?"房管家-兼容"+legacy+"-":"房管家-")+stamp+"-"+Date.now()+".xlsx",file);
}
function workbookPlan(bytes,stamp,snapshot){
  const data=new Uint8Array(bytes);
  check(data[0]===80&&data[1]===75,"请选择有效 XLSX 工作簿");
  const book=XLSX.read(data,{type:"array",cellFormula:true,cellText:false});
  check(book.SheetNames.length===3&&tableSpecs.every(([name])=>book.SheetNames.includes(name)),"须包含在租、退租、维修三张工作表");
  check(book.Props?.Subject==="HM27-"+stamp,"工作簿账号或物业不匹配，或来源标记已丢失");
  const layout=JSON.parse(book.Props.Comments);
  check(Array.isArray(layout)&&layout.length===3,"工作簿索引不完整");
  let current=snapshot;
  const changes=[],diffs=[],counts=[],groups=[];
  for(const [k,[name,...header]] of tableSpecs.entries()){
    const sheet=book.Sheets[name],range=XLSX.utils.decode_range(sheet["!ref"]||"A1");
    const hasCycle=k===0&&range.e.c===header.length+propertyColumns.length+1;
    const extended=hasCycle||k===0&&range.e.c===header.length+propertyColumns.length;
    const hasDeposit=extended||(k===0&&range.e.c===header.length);
    if(hasDeposit)header.push("押金");
    if(extended)header.push(...propertyColumns);
    if(hasCycle)header.push("付款方式");
    check(!range.s.r&&!range.s.c&&range.e.c===header.length-1&&range.e.r<1048576,name+"表列数或范围错误");
    for(const [key,cell] of Object.entries(sheet)){
      if(key.startsWith("!"))continue;
      check(!cell.f&&!cell.F&&cell.t!=="e",name+" "+key+" 含公式或错误值，请粘贴为值");
    }
    const rows=XLSX.utils.sheet_to_json(sheet,{header:1,raw:true,defval:"",blankrows:false});
    check(JSON.stringify(rows.shift())===JSON.stringify(header),name+"表头有误");
    counts.push(rows.length);
    const volumes=layout[k];
    check(Array.isArray(volumes)&&volumes.length,"分卷信息丢失");
    let offset=0;
    for(const [volume,n] of volumes){
      check(Number.isInteger(volume)&&volume>0&&volume<=9999999&&Number.isInteger(n)&&n>=0,"分卷信息错误");
      const group=rows.slice(offset,volumes.length===1?rows.length:offset+n);
      offset+=group.length;
      if(!group.length)continue;
      const details=new Map(),cycles=new Map();
      const terms=hasCycle?group.map(row=>{
        const text=String(row.pop()).trim();
        const cycle=Object.keys(cycleLabels).find(n=>cycleLabels[n]===text||n===text);
        check(cycle,"付款方式请填写月付、季付、半年付或年付");
        return Number(cycle);
      }):null;
      const props=extended?group.map(row=>{
        const [room,phone,area,remark,base]=row.splice(8);
        for(const v of [room,phone])check(typeof v==="string"||Number.isSafeInteger(v)&&String(v).length<=15,"房号和管理处电话请使用文本格式");
        const h={name:String(row[1]),room_no:String(room).trim(),management_phone:String(phone).trim(),
          area:String(area),remark:String(remark),base_rent_cents:csvMoney(String(base===""?row[4]:base))};
        check(h.name.trim(),"小区名不能为空");
        row[1]=houseLabel(h);
        return h;
      }):null;
      const amounts=hasDeposit?group.map(row=>row.pop()):null;
      const lines=group.map(row=>row.map((v,col)=>{
        if(k===0&&col>=5&&typeof v==="number"){
          const date=XLSX.SSF.parse_date_code(v,{date1904:!!book.Workbook?.WBProps?.date1904});
          check(date&&Number.isInteger(v),"请填写完整日期");
          return [date.y,date.m,date.d].join("-");
        }
        if(k!==2&&col===3&&typeof v==="number")check(Number.isSafeInteger(v)&&String(v).length<=15,"电话精度丢失，请用文本格式");
        return String(v);
      }));
      const parsed=decodeTable(encodeTable(k,lines),true);
      if(props)parsed.lines.forEach((line,i)=>details.set(line,props[i]));
      if(terms)parsed.lines.forEach((line,i)=>cycles.set(line,terms[i]));
      groups.push({kind:k,volume,lines:parsed.lines,amounts,details,cycles});
    }
    check(offset===rows.length,"分卷行数不一致");
  }
  // Older files store only the community in column B. Resolve within the
  // stamped ledger using the original slot, category, tenant/item and name.
  if(!groups.some(g=>g.details.size)){
    const homes=new Map(live(snapshot.db,"houses").map(h=>[h.uuid,h]));
    const {ids}=tableIndex(snapshot.db,snapshot.csvIds,snapshot.csvPending);
    const refs=new Map(),tenants=new Map(snapshot.db.tenants.map(t=>[t.uuid,t.name]));
    for(const k of ["contracts","repairs"])for(const r of live(snapshot.db,k)){
      const h=homes.get(r.house_id);
      if(!h?.room_no)continue;
      const kind=k==="repairs"?2:r.status==="active"?0:1;
      refs.set(ids[k+"/"+r.uuid],{h,kind,person:kind===2?r.item:tenants.get(r.tenant_id)});
    }
    for(const {volume,lines,kind} of groups)for(const row of lines){
      const ref=refs.get(tableKey(volume,row[0]));
      if(ref&&ref.kind===kind&&ref.person===row[2]&&ref.h.name===row[1])row[1]=houseLabel(ref.h);
    }
  }
  const notes=[],assigned=fillImportIds(snapshot,groups,notes);
  for(const {kind:k,volume,lines,amounts,details,cycles} of groups){
    const deposits=amounts?new Map():null;
    if(amounts)amounts.forEach((v,i)=>{
      if(v!=="")deposits.set(lines[i][0],csvMoney(String(v)));
    });
    const plan=tablePlan(current,k,volume,lines,true,deposits,details,cycles);
    const db=plan.changes.length?planImport(current.db,plan.changes,Date.now()).db:current.db;
    current={db,csvIds:plan.ids,csvPending:plan.pending};
    for(const entry of plan.changes)changes.push(entry);
    for(const diff of plan.diffs)diffs.push(diff);
  }
  if(changes.length)planImport(snapshot.db,changes,Date.now());
  return {changes,counts,diffs,assigned,notes,patch:{csvIds:current.csvIds,csvPending:current.csvPending,csvVerified:false}};
}
async function importWorkbook(bytes){
  const turn=epoch,stamp=await tableScope(scope);
  if(turn!==epoch)return;
  check(allowed("import"),"没有导入权限");
  const source=state,{changes,counts,diffs,assigned,notes,patch}=workbookPlan(bytes,stamp,source);
  const added=(patch.csvPending?.length||0)-(source.csvPending?.length||0);
  const summary=(assigned?"自动分配 "+assigned+" 个五位 ID · ":"")+counts.map((n,k)=>tableSpecs[k][0]+" "+n+" 条").join(" · ");
  if(!added&&!changes.length)return dialog("核对完成",summary+importNotes(notes)+"<p>没有需要写入的记录。</p>");
  dialog("确认导入 Excel",esc(bookTitle(currentBook()))+"<p>"+summary+"</p><p>账本变更 "+changes.length+" 条 · 新增未关联记录 "+added+
    " 条。未列出的记录保持不变。旧表缺少付款方式时新合同按月付，押金为合同约定金额，实收需单独登记。</p>"+importNotes(notes)+diffs.map(d=>"<p>"+esc(d)+"</p>").join(""),
    ()=>transact(async()=>{
      check(allowed("import")&&sameRecords(source.db,state.db)&&source.csvPending===state.csvPending&&source.csvIds===state.csvIds,"数据已变化，请重新核对");
      if(changes.length)return importLocal(changes,patch);
      await save({...state,...patch});
      if(turn===epoch){clearTimeout(timer);timer=setTimeout(sync,250);pendingTable()}
    },turn),"确认导入");
}
