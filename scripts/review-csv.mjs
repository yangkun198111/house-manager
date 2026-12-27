// Run node scripts/build.js first. All worker calls use an isolated SQLite database.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { database } from "./database.js";
import worker from "../apps/workers/index.js";
import { empty,apply,live } from "../packages/domain/index.js";
import { encodeFile,decodeFile,planImport,clean } from "../packages/contracts/index.js";
const id=()=>crypto.randomUUID();
let otp;
const env={DB:database(),OTP_SECRET:id(),deliver:async(a,p,c)=>{otp=c}};
const account="qa@example.test";
let session;
async function call(path,body) {
  const request=new Request("https://test.invalid/api/"+path,{
    method:"POST",headers:{"content-type":"application/json",...(session?{Authorization:"Bearer "+session.access_token}:{})},
    body:JSON.stringify(body)
  });
  const res=await worker.fetch(request,env);
  const value=await res.json();
  assert.equal(res.status,200,value.error);
  return value;
}
await call("send-code",{account,purpose:"register"});
session=await call("register",{account,password:id(),otp});
const scope={account_id:session.account_id,workspace_id:session.books[0].id};
const house={uuid:id(),name:'江畔,"一号"',address:"本机地址",area:"85",base_rent_cents:325010,deposit_cents:2200000,meter_info:"",remark:""};
const second={...house,uuid:id()};
const other={...house,uuid:id(),name:"另一个房源"};
const tenant={uuid:id(),name:"陈李",phone:"0013800012345",id_card:"not-in-csv",remark:"private"};
const former={...tenant,uuid:id(),phone:"+86 13600000000"};
const lease={uuid:id(),tenant_id:tenant.uuid,house_id:house.uuid,start_date:"2026-03-01",end_date:"2027-02-28",next_due_date:"2026-04-01",rent_cents:321012,deposit_cents:2200000,pay_cycle:1,status:"active"};
const closed={...lease,uuid:id(),tenant_id:former.uuid,start_date:"2025-03-01",end_date:"2026-02-28",next_due_date:"2026-03-01",status:"closed"};
const history={...closed,uuid:id(),house_id:second.uuid,restored_from_trash:true};
const fixes=Array.from({length:163},(_,i)=>({uuid:id(),house_id:[house,second,other][i%3].uuid,repair_date:i%2?"2013-12-31":"2025-01-01",item:i?"=1+1":"水管,维修",cost_cents:12345+i,payer:i%2?"房东":"租客",remark:'\'换阀门,"配件"\r\n第二行'}));
const rent={uuid:id(),contract_id:lease.uuid,period_start:lease.start_date,period_end:"2026-03-31",amount_cents:321012,paid_at:"2026-03-01",remark:""};
const deposit={uuid:id(),contract_id:lease.uuid,kind:"receive",amount_cents:200000,paid_at:"2026-03-01",remark:""};
const db=apply(empty(),[
  ...[house,second,other].map(r=>["houses",r]),
  ...[tenant,former].map(r=>["tenants",r]),
  ...[lease,closed,history].map(r=>["contracts",r]),
  ...fixes.map(r=>["repairs",r]),["repairs",{...fixes[0],uuid:id(),item:"deleted-only",is_deleted:1}],
  ["rent_records",rent],["deposit_records",deposit]
],Date.now());
const csv=encodeFile(scope,db,true,Date.now());
const withOrphan=apply(db,[["tenants",{...tenant,uuid:id(),name:"no-lease-tenant"}]],Date.now());
assert.equal(encodeFile(scope,withOrphan,true,1),csv);
assert(encodeFile(scope,withOrphan,false,1).includes("no-lease-tenant"));
assert.equal(csv.charCodeAt(0),0xfeff);
assert(!/deleted-only|not-in-csv|private|本机地址/.test(csv));
assert.match(csv,/"'=1\+1"/);
assert.match(csv,/3210\.12/);assert.match(csv,/22000\.00/);
assert.equal(planImport(db,decodeFile(scope,csv,db),1).batches.length,0);
assert.deepEqual(decodeFile(scope,csv.replaceAll("2025-01-01","2025/1/1")),decodeFile(scope,csv));
assert.throws(()=>decodeFile(scope,csv.replace("2025-01-01","2025-02-29")));
const changes=decodeFile(scope,csv,empty());
const plan=planImport(empty(),changes,Date.now());
assert.equal(plan.batches.length,3);
assert.equal(plan.db.repairs.length,163);
assert.equal(plan.db.contracts.length,3);
assert.equal(plan.db.tenants.length,2);
assert.equal(plan.db.houses.length,3);
for(const [k,r] of changes) {
  const orig=db[k].find(x=>x.uuid===r.uuid);
  if(k==="houses")assert.equal(r.name,orig.name);
  else if(k==="tenants")assert.equal(r.phone,orig.phone);
  else assert.deepEqual(r,clean(k,orig));
}
assert.equal(encodeFile(scope,plan.db,true,100),csv);
const updated=planImport(db,decodeFile(scope,csv.replace("0013800012345","0013800012346"),db),1);
assert.equal(updated.db.tenants[0].phone,"0013800012346");
assert.equal(updated.db.tenants[0].id_card,tenant.id_card);
assert.deepEqual(updated.db.deposit_records,db.deposit_records);
assert.deepEqual(updated.db.rent_records,db.rent_records);
assert.deepEqual(updated.db.houses,db.houses);
assert.throws(()=>decodeFile({...scope,workspace_id:id()},csv));
assert.throws(()=>decodeFile({...scope,account_id:id()},csv));
assert.throws(()=>decodeFile(scope,csv.slice(0,-120)));
assert.throws(()=>decodeFile(scope,csv.replace("3210.12","3.555")));
assert.throws(()=>decodeFile(scope,csv.replace("3210.12","3200.00"),db));
assert.throws(()=>decodeFile(scope,csv.replace("2026-03-01 至","2026-02-30 至")));
assert.throws(()=>decodeFile(scope,csv.replace("163 条","162 条")));
assert.throws(()=>decodeFile(scope,csv.replace("退租租客信息","其他")));
assert.throws(()=>decodeFile(scope,csv.replace("0013800012345","1.3E+10")));
assert.throws(()=>decodeFile(scope,csv.replace('江畔','不同房源')));
const json=encodeFile(scope,db,false,1);
const oldCsv="workspace_id,account_id,time,entity,json\r\n"+Object.entries(db).flatMap(([k,rows])=>rows.map(r=>[scope.workspace_id,scope.account_id,1,k,'"'+JSON.stringify(r).replaceAll('"','""')+'"'].join(","))).join("\r\n");
assert.deepEqual(decodeFile(scope,json),decodeFile(scope,oldCsv));
assert.equal(decodeFile(scope,encodeFile(scope,empty(),true,0)).length,0);
console.log("PASS three sections, quoting, phone text, formulas, duplicate names, 163 repairs, historical leases, private fields, prior formats and invalid input");
const bundle=readFileSync("dist/app.js","utf8").split("const main = document")[0];
const cache=new Map();
const localStorage={getItem:k=>cache.get(k)||null,setItem:(k,v)=>cache.set(k,v)};
const window={addEventListener(){},scrollTo(){}},document={querySelector(){},addEventListener(){}};
const source=`
let modal={open:false,close(){}},page=0,filter="",query="",focusContract="",repairHouse="";
function notify(){} function statusText(){} function render(){} function showError(){}
session=login;scope=owner;post=call;state={db:empty(),queue:[],cursor:0};
await commitImport(decodeFile(scope,csv,state.db));
assert.equal(state.queue.length,3);
state=await storage.get(partition(scope));
assert.equal(state.db.repairs.length,163);
await sync();
assert(!warning,warning);
assert(!state.verifyImport);assert.equal(state.queue.length,0);
state=await storage.get(partition(scope));
assert.equal(state.cursor,3);
await commitImport(decodeFile(scope,csv,state.db));
assert.equal(state.queue.length,0);
const local=state.db;
state={db:empty(),queue:[],cursor:0};
await sync();
assert(!warning,warning);
assert(ledgerDiff(local,state.db).every(d=>!d.localOnly&&!d.cloudOnly&&!d.changed));
assert.equal(state.db.repairs.length,163);
assert.equal(state.db.contracts.length,3);
assert.equal(state.db.deposit_records.length,0);
assert.equal(state.db.rent_records.length,0);
assert.equal(state.db.tenants.find(t=>t.phone.startsWith('00')).phone,'0013800012345');
clearTimeout(timer);
return state.db;
`;
const copy=await Function("login","owner","call","localStorage","window","document","csv","assert","return (async()=>{"+bundle+"\n"+source+"})()")(session,scope,call,localStorage,window,document,csv,assert);
assert.equal(live(copy,"repairs").reduce((s,r)=>s+r.cost_cents,0),fixes.reduce((s,r)=>s+r.cost_cents,0));
console.log("PASS persisted queue, local restart, three worker batches, full read-back, repeated import, fresh client pull, exact cents and no fabricated receipts");
// Exercise the bundled Android-facing JS against a synchronous bridge double.
const full=readFileSync("dist/app.js","utf8").split("\nstorage\n  .get(\"session\")")[0];
const files=new Map();
const bridge={
  call(action,k,v){
    if(action==="get")return files.get(k)??"";
    if(action==="set"||action==="export")files.set(k,v);
    return "ok";
  }
};
const element={addEventListener(){},querySelector(){return null}};
const testDocument={...element,querySelector(){return element}};
const mobile=`
session=login;scope=owner;state={db:initial,queue:[],cursor:0};
let panel;
dialog=(title,body,submit,label,cancel)=>{panel={title,body,submit,label,cancel}};
const dashboard=home();
assert(dashboard.includes('class="city"') && dashboard.includes('¥ 3,210.12'));
assert(dashboard.includes("已租 · 陈李") && dashboard.includes("空置 · 待出租"));
assert.equal((dashboard.match(/class="unitLink"/g)||[]).length,3);
assert(dashboard.includes("房源 <b>3</b>") && dashboard.includes("已租 <b>1</b>") && dashboard.includes("空置 <b>2</b>"));
filter="空置";
assert.equal((houseList().match(/class="unitLink"/g)||[]).length,2);
filter="";
await editHouse(initial.houses[0].uuid);
assert(panel.body.includes('data-a="focus"')&&panel.body.includes("查看合同"));
await editHouse(initial.houses[1].uuid);
assert(panel.body.includes('data-a="contract"')&&panel.body.includes("签约"));
manageBooks();
assert.match(panel.body,/class="bookActions".*data-a="renameBook".*class="currentBook"/);
renameBook(scope.workspace_id);
assert.equal(panel.cancel,"backBooks");
await act("backBooks","");
assert.equal(panel.title,"我的物业");
await exportData(true);
const name=[...files.keys()].find(k=>k.endsWith(".csv"));
assert(name && files.get(name)===csv);
state={db:empty(),queue:[],cursor:0};
await importData(files.get(name));
assert.match(panel.body,/当前租客 1 条 · 退租租客 2 条 · 维修 163 条/);
assert.equal(panel.label,"确认导入");
assert.equal(state.db.houses.length,0);
showImported=()=>{};
notify=()=>{};
await panel.submit();
clearTimeout(timer);
const restored=await storage.get(partition(scope));
assert.equal(restored.queue.length,3);
assert.equal(restored.db.repairs.length,163);
assert.equal(encodeFile(scope,restored.db,true,1),csv);
`;
await Function("login","owner","initial","window","document","HouseBridge","files","csv","assert",
 "return (async()=>{"+full+"\n"+mobile+"})()")(session,scope,db,{...window,HouseBridge:bridge},testDocument,bridge,files,csv,assert);
console.log("PASS Android JS bridge double, property actions, export, import preview, local read-back, byte-identical re-export");
env.DB.db.close();
process.exit(0);
