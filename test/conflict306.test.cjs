const fs = require('fs'), vm = require('vm');
// Compile the same business/store/review sources as the offline WebView, without
// browser or network access. The fake transport enforces a revision guard.
const src=['domain/index','contracts/index','contracts/slots','shared-ui/store','shared-ui/actions'].map(name=>
  fs.readFileSync('packages/'+name+'.js','utf8').replace(/^import [^;]+;/gm,'').replace(/^export /gm,'')).join('\n');
function extract(a,b){const i=src.indexOf(a),j=src.indexOf(b,i+a.length); if(i<0||j<0)throw Error(a); return src.slice(i,j);}
const code=[
extract('const types = [','// CSV is an editable projection.'),
extract('function operationBase(db, changes)','const csvSlots='),
extract('const partition = (s)','// Android\'s encrypted TEXT'),
extract('function assertPartition(owner,cache)','async function switchTo'),
extract('function ensureUnchanged(source,changes)','function commitImport('),
extract('function wireOperation(op)','function ledgerDiff('),
extract('function pendingAfterSnapshot(remote,queue)','// Keep a contract left open overnight'),
extract('function conflictSummary(rows)','function trashName(')
].join('\n');
const sandbox={console,structuredClone, DOMException, TextEncoder, Blob, crypto};
vm.createContext(sandbox,{codeGeneration:{strings:false,wasm:false}});
vm.runInContext(code,sandbox,{timeout:1000});
const suite=`
const results=[];
function expect(x,msg){if(!x)throw Error(msg)}
async function test(name,fn){try{const detail=await fn();results.push({name,result:"PASS",detail})}catch(e){results.push({name,result:"FAIL",detail:e.message})}}
const book={role:"owner"};
const aScope={account_id:"A",workspace_id:"W"},bScope={account_id:"B",workspace_id:"W"};
let scope, session,state,server,epoch=1,blocked,busy,warning,firstLoad,fullRequested,trashPending,timer;
let dialogCapture, transportFailures=0, writeCount=0, failureMode=null;
let writes=Promise.resolve();
const uid=()=>crypto.randomUUID();
const modal={open:false,close(){},addEventListener(){},querySelector(){return {elements:{mode:{addEventListener(){}}},querySelectorAll(){return []}}}}, document={querySelector(){return null}};
const currentBook=()=>book, allowed=k=>allows(book,k), statusText=()=>{}, reminders=()=>{}, render=()=>{}, notify=()=>{}, clearTimeout=()=>{}, setTimeout=(fn,ms)=>{if(ms<=1100&&ms!==250&&ms!==350)fn();return 1};
const storage={set:async()=>{}};
const nameOf=(k,id)=>state.db[k].find(x=>x.uuid===id)?.name||id||"记录"; const esc=x=>String(x), yuan=x=>(x/100).toFixed(2), button=(k,label)=>label;
function dialog(title,markup,callback,label){dialogCapture={title,markup,callback,label};return dialogCapture;}
async function updateMembership(){}
async function transact(fn,turn=epoch){if(turn===epoch&&state)return fn()}
async function save(next){assertPartition(scope,next);state=structuredClone(next); /* preserve identity per actual save */ state=next}
function unsentHistory(){return []}
async function pullTables(){return {db:structuredClone(server.db),rev:server.rev,reset:true,membership:book}}
async function post(url,payload){
 expect(url===scope.workspace_id+"/sync","wrong URL");
 assertScope(scope,payload);
 if(payload.op){
   assertScope(scope,payload.op);
   if(payload.cursor!==server.rev)throw Object.assign(Error("版本冲突"),{status:409});
   if(failureMode==="reject"){throw Object.assign(Error("业务校验拒绝"),{status:400})}
   auditCommand(server.db,payload.op.changes,payload.op.command);
   server.db=apply(server.db,payload.op.changes,10); server.rev++;writeCount++;
   if(failureMode==="lost"){failureMode=null;throw new TypeError("response lost")}
   return {rev:server.rev};
 }
 return {db:structuredClone(server.db),rev:server.rev,membership:book};
}
const U=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const H=U(1),T=U(2),C=U(3),H2=U(4),T2=U(5),C2=U(6),H3=U(7),T3=U(8),D=U(9);
const house=(id,name)=>({uuid:id,is_deleted:0,name,address:"",area:"",base_rent_cents:200000,deposit_cents:0,meter_info:"",remark:"",room_no:"101"});
const tenant=(id,name)=>({uuid:id,is_deleted:0,name,phone:"",id_card:"",remark:""});
const lease=(id,h,t)=>({uuid:id,is_deleted:0,house_id:h,tenant_id:t,start_date:"2026-12-01",end_date:"2027-11-30",pay_cycle:1,rent_cents:200000,deposit_cents:200000,next_due_date:"2026-12-01",status:"active"});
const row=(db,k,id)=>db[k].find(x=>x.uuid===id);
const edit=(db,id,patch)=>[["contracts",{...row(db,"contracts",id),...patch}]];
const pay=(db,id,n,settle=null)=>payment(row(db,"contracts",id),U(n),"2026-12-01",settle).map(([k,r])=>[k,clean(k,r)]);
const deposit=(id,n,kind,amount)=>["deposit_records",{uuid:U(n),is_deleted:0,contract_id:id,kind,amount_cents:amount,paid_at:"2026-12-01",remark:"test"}];
function baseDb(){return apply(empty(),[["houses",house(H,"A房")],["tenants",tenant(T,"A客")],["contracts",lease(C,H,T)],["houses",house(H2,"B房")],["tenants",tenant(T2,"B客")],["contracts",lease(C2,H2,T2)],["houses",house(H3,"C房")],["tenants",tenant(T3,"C客")]],1)}
function op(db,changes,command="edit",n=100,owner=aScope){changes=changes.map(([k,r])=>[k,clean(k,r)]);return {...owner,op_id:U(n),changes,base:operationBase(db,changes),command,attempt_count:0}}
function reset(base=baseDb()){scope={...aScope};session={account_id:"A",books:[book]};state={owner:scope,db:base,queue:[],cursor:1,depositV2:true};server={db:structuredClone(base),rev:1};epoch++;busy=blocked=firstLoad=fullRequested=trashPending=false;warning="";writeCount=0;failureMode=null;}
function offline(changes,command="edit",n=100){const x=op(state.db,changes,command,n);state={...state,db:apply(state.db,x.changes,2),queue:[...state.queue,x]};return x;}
function other(changes,command="edit"){auditCommand(server.db,changes,command);server={db:apply(server.db,changes,3),rev:server.rev+1};}
const money=(db,id=C)=>row(db,"contracts",id).rent_cents;
(async()=>{
await test("同一合同不同月租：不静默覆盖",async()=>{reset();offline(edit(state.db,C,{rent_cents:230000}));other(edit(server.db,C,{rent_cents:220000}));await sync();expect(blocked&&state.queue.length===1,"冲突未保留");expect(money(server.db)===220000&&money(state.db)===230000,"版本被覆盖");expect(state.conflict.details[0].cloud.rent_cents===220000,"缺少差异");return "云端2200、本机2300，队列保留";});
await test("同合同不同字段：不静默覆盖",async()=>{reset();offline(edit(state.db,C,{end_date:"2027-10-31"}));other(edit(server.db,C,{rent_cents:220000}));await sync();expect(blocked&&state.queue.length===1,"未拦截");return "整行冲突；无自动字段合并";});
await test("同合同相同修改：无重复提交",async()=>{reset();offline(edit(state.db,C,{rent_cents:220000}));other(edit(server.db,C,{rent_cents:220000}));await sync();expect(!blocked&&state.queue.length===0&&writeCount===0,"未消重");return "相同内容自动收敛";});
await test("不同合同离线修改：自动重放",async()=>{reset();offline(edit(state.db,C,{rent_cents:230000}));other(edit(server.db,C2,{rent_cents:220000}));await sync();expect(!blocked&&state.queue.length===0&&money(server.db)===230000&&money(server.db,C2)===220000,"未收敛");return "两个合同均保留";});
await test("合同冲突时独立合同继续同步",async()=>{reset();offline(edit(state.db,C,{rent_cents:230000}));offline(edit(state.db,C2,{rent_cents:240000}),"edit",101);other(edit(server.db,C,{rent_cents:220000}));await sync();expect(blocked&&state.queue.length===1&&money(server.db,C2)===240000,"独立合同未同步");return "独立操作上传，冲突操作保留";});
await test("冲突合同关联收款不越过冲突",async()=>{reset();offline(edit(state.db,C,{rent_cents:230000}));offline(pay(state.db,C,201),"collect",101);other(edit(server.db,C,{rent_cents:220000}));await sync();expect(blocked&&state.queue.length===2&&server.db.rent_records.length===0,"关联收款误提交");return "租金流水随冲突隔离";});
await test("双机同一期收租不重复入账",async()=>{reset();offline(pay(state.db,C,201),"collect");other(pay(server.db,C,202),"collect");await sync();expect(blocked&&state.queue.length===1&&server.db.rent_records.length===1,"重复收租");return "云端一笔，另一笔暂停待核对";});
await test("收租与退租并发",async()=>{reset();offline(pay(state.db,C,201),"collect");other(pay(server.db,C,202,180000),"checkout");await sync();expect(blocked&&row(server.db,"contracts",C).status==="closed"&&server.db.rent_records.length===1,"退租被覆盖");return "退租状态保留，不追加冲突收款";});
await test("双机超额退押金",async()=>{reset(apply(baseDb(),[deposit(C,9,"receive",200000)],1));offline([deposit(C,201,"refund",150000)],"deposit");other([deposit(C,202,"refund",150000)],"deposit");await sync();expect(blocked&&depositSummary(server.db,C).balance===50000&&state.queue.length===1,"押金超退");return "云端余额500元，第二次退款暂停";});
await test("退租结清遇另一设备扣押金",async()=>{reset(apply(baseDb(),[deposit(C,9,"receive",200000)],1));offline([...pay(state.db,C,201,180000),deposit(C,203,"refund",200000)],"settle");other([deposit(C,202,"deduct",50000)],"deposit");await sync();expect(blocked&&state.queue.length===1&&row(server.db,"contracts",C).status==="active"&&server.db.rent_records.length===0,"退租部分提交");return "旧退款额导致整笔结清暂停";});
await test("同房源并发新签",async()=>{reset();offline([["contracts",lease(U(10),H3,T3)]]);other([["contracts",lease(U(11),H3,T3)]]);await sync();expect(blocked&&active(server.db).filter(c=>c.house_id===H3).length===1,"重复入住");return "一房一有效合同";});
await test("异账号、异物业操作被拒",()=>{reset();for(const owner of [bScope,{account_id:"A",workspace_id:"OTHER"}]){let rejected=false;try{assertPartition(scope,{owner:scope,queue:[op(state.db,edit(state.db,C,{rent_cents:210000}),"edit",100,owner)]})}catch{rejected=true}expect(rejected,"跨账号或物业队列未拒绝")}expect(partition(aScope)!==partition(bScope),"缓存未隔离");return "本地分区与同步队列守卫通过";});
await test("响应丢失后重试不重复入账",async()=>{reset();offline(pay(state.db,C,201),"collect");failureMode="lost";await sync();expect(state.queue.length===1&&server.db.rent_records.length===1,"丢包状态异常");await sync();expect(!blocked&&state.queue.length===0&&server.db.rent_records.length===1&&writeCount===1,"重复提交");return "只写入一次";});
await test("冲突界面显示合同本机和云端金额",async()=>{reset();offline(edit(state.db,C,{rent_cents:230000}));other(edit(server.db,C,{rent_cents:220000}));await sync();let html=conflictSummary(conflictRows(server.db,conflictGroups(state.queue)[0]));expect(html.includes("2300.00")&&html.includes("2200.00"),"缺失版本金额");return "本机与云端数值可对比";});
await test("保留本机版本并保留云端独立字段",async()=>{reset();offline(edit(state.db,C,{rent_cents:230000}));other(edit(server.db,C,{rent_cents:220000,end_date:"2027-10-31"}));await sync();let review=await reviewSyncConflict();await openSyncConflicts(review.groups[0].id);expect(dialogCapture.markup.includes("保留本机修改"),"无本机选项");await resolveSyncConflict(review,review.groups[0].id,"local",{});await sync();expect(!blocked&&money(server.db)===230000&&row(server.db,"contracts",C).end_date==="2027-10-31","覆盖云端独立字段");});
await test("手动字段合并两端不同修改",async()=>{reset();offline(edit(state.db,C,{rent_cents:230000,end_date:"2027-09-30"}));other(edit(server.db,C,{rent_cents:220000,end_date:"2027-10-31"}));await sync();let review=await reviewSyncConflict(),rows=conflictRows(review.remote.db,review.groups[0]);await openSyncConflicts(review.groups[0].id);expect(dialogCapture.markup.includes("手动合并字段"),"无合并选项");let choices={};for(const r of rows)for(const f of r.fields)if(f.cloudChanged&&f.localChanged)choices[f.id]=f.key==="rent_cents"?"local":"cloud";await resolveSyncConflict(review,review.groups[0].id,"merge",choices);await sync();expect(money(server.db)===230000&&row(server.db,"contracts",C).end_date==="2027-10-31"&&!blocked,"合并失败");});
await test("仅放弃所选冲突合同、保留其它未同步修改",async()=>{reset();offline(edit(state.db,C,{rent_cents:230000}));offline(edit(state.db,C2,{rent_cents:240000}),"edit",101);other(edit(server.db,C,{rent_cents:220000}));other(edit(server.db,C2,{rent_cents:250000}));await sync();let review=await reviewSyncConflict();expect(review.groups.length===2,"未分组");await resolveSyncConflict(review,review.groups[0].id,"cloud",{});expect(state.queue.length===1&&state.queue[0].changes[0][1].uuid===C2&&money(state.db,C2)===240000,"其他修改丢失");await sync();expect(blocked&&state.queue.length===1&&money(server.db,C)===220000,"其他合同被覆盖");});
await test("B机再次修改后冲突界面刷新云端版本",async()=>{reset();offline(edit(state.db,C,{rent_cents:230000}));other(edit(server.db,C,{rent_cents:220000}));await sync();other(edit(server.db,C,{rent_cents:260000}));await sync();expect(state.conflict.details[0].cloud.rent_cents===260000,"云端版本显示过期");});
await test("选择云端后双端一致（单合同场景）",async()=>{reset();offline(edit(state.db,C,{rent_cents:230000}));other(edit(server.db,C,{rent_cents:220000}));await sync();let review=await reviewSyncConflict();await resolveSyncConflict(review,review.groups[0].id,"cloud",{});await sync();expect(!blocked&&state.queue.length===0&&money(state.db)===220000&&money(server.db)===220000,"未收敛");});
await test("确认期间云端再次修改，拒绝旧版本",async()=>{reset();offline(edit(state.db,C,{rent_cents:230000}));other(edit(server.db,C,{rent_cents:220000}));await sync();let review=await reviewSyncConflict();other(edit(server.db,C,{rent_cents:260000}));let rejected=false;try{await resolveSyncConflict(review,review.groups[0].id,"local",{})}catch(e){rejected=e.message.includes("云端版本已变化")}expect(rejected&&state.queue.length===1&&money(state.db)===230000&&money(server.db)===260000,"过期覆盖");});
await test("确认后提交前云端再次修改，重新冲突",async()=>{reset();offline(edit(state.db,C,{rent_cents:230000}));other(edit(server.db,C,{rent_cents:220000}));await sync();let review=await reviewSyncConflict();await resolveSyncConflict(review,review.groups[0].id,"local",{});other(edit(server.db,C,{rent_cents:260000}));await sync();expect(blocked&&state.queue.length===1&&money(server.db)===260000&&money(state.db)===230000,"新冲突被覆盖");});
await test("收款冲突禁止强制覆盖",async()=>{reset();offline(pay(state.db,C,201),"collect");other(pay(server.db,C,202),"collect");await sync();let review=await reviewSyncConflict();let rejected=false;try{await resolveSyncConflict(review,review.groups[0].id,"local",{})}catch(e){rejected=true}expect(rejected&&state.queue.length===1&&server.db.rent_records.length===1,"强制重复收款");});
await test("切号后旧冲突确认不生效",async()=>{reset();offline(edit(state.db,C,{rent_cents:230000}));other(edit(server.db,C,{rent_cents:220000}));await sync();let review=await reviewSyncConflict();epoch++;scope=bScope;let rejected=false;try{await resolveSyncConflict(review,review.groups[0].id,"cloud",{})}catch(e){rejected=true}expect(rejected&&state.queue.length===1,"旧确认跨账号生效");});
await test("手动合并缺少选择时保留队列",async()=>{reset();offline(edit(state.db,C,{rent_cents:230000}));other(edit(server.db,C,{rent_cents:220000}));await sync();let review=await reviewSyncConflict();let rejected=false;try{await resolveSyncConflict(review,review.groups[0].id,"merge",{})}catch(e){rejected=true}expect(rejected&&state.queue.length===1&&money(server.db)===220000,"无选择却写入");});
await test("云端有实际收款，禁止覆盖租金合同",async()=>{reset();offline(edit(state.db,C,{rent_cents:230000}));other(pay(server.db,C,202),"collect");await sync();let review=await reviewSyncConflict();let rejected=false;try{await resolveSyncConflict(review,review.groups[0].id,"local",{})}catch(e){rejected=e.message.includes("已有收租")}expect(rejected&&state.queue.length===1&&money(server.db)===200000&&server.db.rent_records.length===1,"已收租合同被覆盖");});
await test("真实编辑合同的租客与合同双记录原子合并",async()=>{reset();let tenantRow=row(state.db,"tenants",T);offline([["tenants",{...tenantRow,phone:"12345"}],...edit(state.db,C,{rent_cents:230000})]);other(edit(server.db,C,{rent_cents:220000}));await sync();let review=await reviewSyncConflict();await resolveSyncConflict(review,review.groups[0].id,"local",{});await sync();expect(!blocked&&money(server.db)===230000&&row(server.db,"tenants",T).phone==="12345","租客和合同未同时提交");});
await test("关联操作组不拆分，独立合同不受影响",async()=>{reset();offline(edit(state.db,C,{rent_cents:230000}));offline(pay(state.db,C,201),"collect",101);offline(edit(state.db,C2,{rent_cents:240000}),"edit",102);other(edit(server.db,C,{rent_cents:220000}));await sync();let review=await reviewSyncConflict();expect(review.groups.length===1&&review.groups[0].ops.length===2&&money(server.db,C2)===240000,"关联操作被拆分");let rejected=false;try{await resolveSyncConflict(review,review.groups[0].id,"local",{})}catch(e){rejected=true}expect(rejected&&server.db.rent_records.length===0&&state.queue.length===2,"关联账款被覆盖");});
await test("同一租客关联操作与转房旧引用合并成同一组",()=>{reset();let one=op(state.db,edit(state.db,C,{house_id:H3}),"edit",100);let two=op(state.db,[["houses",{...row(state.db,"houses",H),remark:"old"}]],"edit",101);let three=op(state.db,edit(state.db,C2,{rent_cents:240000}),"edit",102);let groups=conflictGroups([one,two,three]);expect(groups.length===2&&groups[0].ops.length===2&&groups[1].ops.length===1,"旧引用隔离失效");});
console.log(JSON.stringify(results,null,2));
if(results.some(r=>r.result==="FAIL"))throw Error("Conflict regression failed");
})()
`;
vm.runInContext(suite,sandbox,{timeout:1000}).catch(e=>{console.error(e);process.exitCode=1});
