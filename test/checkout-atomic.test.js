import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {payment,depositSummary,active} from "../packages/domain/index.js";
import {database} from "../scripts/database.js";
import worker from "../apps/workers/index.js";

const uid=()=>crypto.randomUUID();
const source=["domain/index","contracts/index","contracts/slots","shared-ui/tables","shared-ui/store"]
  .map(name=>readFileSync("packages/"+name+".js","utf8").replace(/^import [^;]+;/gm,"").replace(/^export /gm,"")).join("\n");
const client=Function("fetch","login","owner","base",`
 const window={addEventListener(){}},document={addEventListener(){},querySelector(){return null}},API="https://test.invalid";
 const setInterval=()=>{},setTimeout=()=>{},modal={open:false,close(){}},render=()=>{},statusText=()=>{};
 ${source}
 session=login;scope=owner;state={db:base,queue:[],cursor:1,depositV2:true};
 let disk=structuredClone(state);
 storage.set=async(k,v)=>{if(k===partition(owner))disk=structuredClone(v)};
 return {commit,sync,view:()=>state,disk:()=>disk};
`);
async function fixture(){
 let otp;
 const env={DB:database(),OTP_SECRET:uid(),observe(){},deliver:async(a,p,c)=>otp=c};
 const send=(url,init)=>worker.fetch(new Request(url,init),env);
 async function api(path,body,token=""){
   const res=await send("https://test.invalid/api/"+path,{method:"POST",headers:{Authorization:"Bearer "+token},body:JSON.stringify(body)});
   assert.equal(res.status,200);return res.json();
 }
 const credentials={account:"rollback@example.test",password:uid(),purpose:"register"};
 await api("send-code",credentials);
 const login=await api("register",{...credentials,otp});
 const owner={workspace_id:login.books[0].id,account_id:login.account_id};
 const sync=op=>api(owner.workspace_id+"/sync",{...owner,clock:Date.now(),cursor:0,depositVersion:2,op},login.access_token);
 const house={uuid:uid(),name:"QA",base_rent_cents:1000,deposit_cents:0,address:"",meter_info:"",area:"",remark:""};
 const tenant={uuid:uid(),name:"Test",id_card:"",phone:"",remark:""};
 const day="2026-01-01";
 const lease={uuid:uid(),house_id:house.uuid,tenant_id:tenant.uuid,status:"active",pay_cycle:1,start_date:day,end_date:"2026-12-31",next_due_date:day,rent_cents:1000,deposit_cents:2000};
 const deposit={uuid:uid(),contract_id:lease.uuid,kind:"receive",amount_cents:2000,paid_at:day,remark:""};
 await sync({...owner,op_id:uid(),protocol:3,command:"restore",changes:[["houses",house],["tenants",tenant],["contracts",lease],["deposit_records",deposit]]});
 const base=(await sync()).db;
 const rows=[...payment(base.contracts[0],uid(),day,101),["deposit_records",{...deposit,uuid:uid(),kind:"refund"}]];
 return {env,base,rows,send,sync,owner,login,make:fetch=>client(fetch,login,owner,base)};
}
test("checkout failures leave occupancy, contract, rent, deposit and outbox unchanged",async()=>{
 const {env,base,rows,send,sync,make}=await fixture();
 for(const mode of ["disconnect","500","contracts","rent_records","deposit_records"]){
   let status;
   const db=env.DB.db;
   const trigger=!["disconnect","500"].includes(mode);
   if(trigger)db.exec("CREATE TRIGGER fail_checkout BEFORE INSERT ON "+mode+" BEGIN SELECT RAISE(ABORT,'D1_ERROR interrupted'); END;");
   const app=make(async(...args)=>{
     if(mode==="disconnect")throw TypeError("offline");
     const res=mode==="500"?Response.json({error:"test"},{status:500}):await send(...args);
     status=res.status;return res;
   });
   const before=structuredClone(app.disk());
   await assert.rejects(app.commit(rows,undefined,"settle"),/未收到退租确认/);
   if(mode!=="disconnect")assert.equal(status,500,mode);
   assert.deepEqual(app.view(),before);assert.deepEqual(app.disk(),before);
   if(trigger)db.exec("DROP TRIGGER fail_checkout");
   const remote=await sync();
   assert.deepEqual(remote.db,base);
   assert.equal(remote.rev,1);
   assert.equal(active(remote.db).length,1);
   assert.equal(db.prepare("SELECT count(*) n FROM operations").get().n,1);
 }
 const app=make(send);
 await app.commit(rows,undefined,"settle");
 for(const db of [app.view().db,app.disk().db,(await sync()).db]){
   assert.equal(active(db).length,0);assert.equal(db.contracts[0].status,"closed");
   assert.equal(db.rent_records.length,1);assert.equal(depositSummary(db).balance,0);
 }
 assert.equal(app.disk().queue.length,0);
});
test("lost reply after commit cannot duplicate the settlement",async()=>{
 const {rows,send,sync,make,base}=await fixture();
 let calls=0;
 const app=make(async(...args)=>{
   const res=await send(...args);
   if(!JSON.parse(args[1].body).op)return res;
   if(!calls++){assert.equal(res.status,200);throw TypeError("reply dropped")}
   assert.equal(res.status,409);return res;
 });
 await assert.rejects(app.commit(rows,undefined,"settle"),/未收到/);
 assert.deepEqual(app.disk().db,base);
 await assert.rejects(app.commit(rows,undefined,"settle"),/未收到/);
 const remote=await sync();
 await app.sync();
 assert.deepEqual(app.disk().db,remote.db);
 assert.equal(app.view().queue.length,0);
 assert.equal(remote.rev,2);assert.equal(remote.db.contracts[0].status,"closed");
 assert.equal(remote.db.rent_records.length,1);
 assert.equal(remote.db.deposit_records.length,2);
 assert.equal(depositSummary(remote.db).balance,0);
});
test("checkout without refund leaves prior deposit intact on disconnect and on success",async()=>{
 const {base,rows,send,make,sync}=await fixture();
 const app=make(async()=>{throw TypeError("offline")});
 await assert.rejects(app.commit(rows.slice(0,2),undefined,"checkout"),/未收到/);
 assert.deepEqual(app.disk().db,base);
 assert.deepEqual((await sync()).db,base);
 const online=make(send);
 await online.commit(rows.slice(0,2),undefined,"checkout");
 const remote=await sync();
 for(const db of [online.disk().db,remote.db]){
   assert.equal(db.contracts[0].status,"closed");assert.equal(db.rent_records.length,1);
   assert.equal(depositSummary(db).balance,2000);
 }
});

for(const command of ["collect","checkout","settle"])test("2.2 "+command+" same id after timeout and 20 replays",async()=>{
 const {base,owner,login,send,rows,env,sync}=await fixture();
 const changes=command==="collect"?payment(base.contracts[0],uid(),"2026-01-01"):rows.slice(0,command==="checkout"?2:3);
 const op={...owner,op_id:uid(),protocol:3,command,changes};
 const transmit=async()=>send("https://test.invalid/api/"+owner.workspace_id+"/sync",{method:"POST",headers:{Authorization:"Bearer "+login.access_token},body:JSON.stringify({...owner,clock:Date.now(),cursor:1,depositVersion:2,op})});
 assert.equal((await transmit()).status,200); // ignore first acknowledgement
 for(let n=0;n<20;n++){
   const response=await transmit();assert.equal(response.status,200);assert.equal((await response.json()).rev,2);
 }
 const after=await sync();
 assert.equal(after.rev,2);assert.equal(after.db.rent_records.length,1);
 assert.equal(after.db.rent_records[0].amount_cents,command==="collect"?1000:101);
 assert.equal(after.db.contracts[0].status,command==="collect"?"active":"closed");
 assert.equal(depositSummary(after.db).balance,command==="settle"?0:2000);
 assert.equal(env.DB.db.prepare("select count(*) n from operations where op_id=?").get(op.op_id).n,1);
});
test("2.3 deposit balance conserved and rejected operation snapshot retained",async()=>{
 const {make,base}=await fixture();
 const app=make(()=>{throw Error("unexpected call")});
 const move=(kind,amount_cents)=>app.commit([["deposit_records",{...base.deposit_records[0],uuid:uid(),kind,amount_cents}]],undefined,"deposit");
 await move("deduct",351);await move("deduct",149);await move("refund",1200);
 const before=structuredClone(app.disk());
 assert.deepEqual(depositSummary(before.db),{received:2000,deducted:500,refunded:1200,balance:300});
 await assert.rejects(move("deduct",301));
 assert.deepEqual(app.disk().db,before.db);assert.deepEqual(app.disk().queue,before.queue);
 assert.equal(app.disk().diagnostic.attempt[0].before.balance,300);
 assert.equal(app.disk().diagnostic.attempt[0].amount,301);
 await move("refund",300);assert.equal(depositSummary(app.disk().db).balance,0);
});
test("3.3 expired test session cannot read or mutate ledger or utility vault",async()=>{
 const {login,env,owner,send,rows}=await fixture();
 env.DB.db.exec("UPDATE sessions SET expires=0,renew_until=0");
 for(const [path,body] of [["sync",{}],["sync",{op:{...owner,protocol:3,command:"settle",op_id:uid(),changes:rows}}],["vault",{}]]){
   const r=await send("https://test.invalid/api/"+owner.workspace_id+"/"+path,{method:"POST",headers:{Authorization:"Bearer "+login.access_token},body:JSON.stringify({...owner,cursor:1,clock:Date.now(),...body})});
   assert.equal(r.status,401);
 }
 assert.equal(env.DB.db.prepare("select count(*) n from operations").get().n,1);
});
