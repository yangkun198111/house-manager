import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {compileModules,auditModule} from "../scripts/architecture.mjs";
import {apply,empty,payment,depositSummary} from "../packages/domain/index.js";
import {database} from "../scripts/database.js";
import worker from "../apps/workers/index.js";
const read=path=>readFileSync(path,"utf8");
test("isolated modules deny foreign storage, imports, undeclared capabilities and raw writes",()=>{
  compileModules();
  const source=read("packages/modules/contracts/internal/module.js");
  const {ports}=JSON.parse(read("packages/modules/registry.json")).contracts;
  for(const statement of ['import("../../deposits/internal/module.js")','commit([])','state.db.houses=[]','localStorage.clear()','createDeposits({})','fetch("/api")']){
    assert.throws(()=>auditModule("contracts",source.replace("function sign(id) {","function sign(id) {"+statement+";"),ports));
  }
  const check=(v,msg)=>{if(!v)throw Error(msg)};
  const harness=Function("check","types","state","scope","epoch","commit",read("packages/shared-ui/ports.js")+
    ";return {readLedger,issue:repositories.contracts,switchUser:()=>epoch++}");
  const h=harness(check,["houses"],{db:{houses:[{name:"A"}]}},{},1,()=>true);
  const write=h.issue();
  assert.throws(()=>write([["deposit_records",{}]]),/UnauthorizedModuleWriteError/);
  assert.throws(()=>{h.readLedger().houses[0].name="foreign"},TypeError);
  h.switchUser();
  assert.throws(()=>write([["contracts",{}]]),/切换/);
});
test("cache owner and pending writes are validated before publication",()=>{
  const src=read("packages/shared-ui/store.js");
  const guard=Function("assertScope","check",src.slice(src.indexOf("function assertPartition"),src.indexOf("async function switchTo"))+";return assertPartition")(assert.deepEqual,assert.ok);
  const a={account_id:"A",workspace_id:"1"},b={...a,account_id:"B"};
  guard(a,{queue:[a]});
  assert.throws(()=>guard(b,{owner:a,queue:[]}));
  assert.throws(()=>guard(a,{queue:[b]}));
  assert.throws(()=>guard({...a,workspace_id:"2"},{owner:a}));
});
test("settlement rollback, duplicate delivery, miscalculation and concurrent checkout",async()=>{
  const uid=()=>crypto.randomUUID();
  let otp;
  const env={DB:database(),OTP_SECRET:uid(),observe(){},deliver:async(a,p,c)=>otp=c};
  const request=async(path,body,token="",status=200)=>{
    const r=await worker.fetch(new Request("https://test.invalid/api/"+path,{method:"POST",headers:{Authorization:"Bearer "+token},body:JSON.stringify(body)}),env);
    const v=await r.json();assert.equal(r.status,status,v.error);return v;
  };
  const user={account:"checkout@example.test",password:uid(),purpose:"register"};
  await request("send-code",user);
  const auth=await request("register",{...user,otp});
  const scope={workspace_id:auth.books[0].id,account_id:auth.account_id};
  const sync=(op,cursor=0,status=200)=>request(scope.workspace_id+"/sync",{...scope,clock:Date.now(),op,cursor,depositVersion:2},auth.access_token,status);
  const operation=(changes,command)=>({...scope,op_id:uid(),protocol:3,command,changes});
  const house={uuid:uid(),name:"A",base_rent_cents:1000,deposit_cents:0,address:"",meter_info:"",area:"",remark:""};
  const tenant={uuid:uid(),name:"B",id_card:"",phone:"",remark:""};
  const today="2026-01-01";
  const lease={uuid:uid(),house_id:house.uuid,tenant_id:tenant.uuid,status:"active",pay_cycle:1,start_date:today,end_date:"2026-12-31",next_due_date:today,rent_cents:1000,deposit_cents:2000};
  const movement={uuid:uid(),contract_id:lease.uuid,kind:"receive",amount_cents:2000,paid_at:today,remark:""};
  const setup=[["houses",house],["tenants",tenant],["contracts",lease],["deposit_records",movement]];
  await sync(operation(setup,"restore"));
  const base=(await sync()).db;
  const c=base.contracts[0];
  const rent=payment(c,uid(),today);rent[1][1].amount_cents++;
  await sync(operation(rent,"collect"),1,400);
  const refund={...movement,uuid:uid(),kind:"refund"};
  const rows=[...payment(c,uid(),today,101),["deposit_records",refund]];
  const valid=operation(rows,"settle");
  await sync(operation(rows.slice(0,2),"settle"),1,400);
  await sync(operation([...rows.slice(0,2),["deposit_records",{...refund,amount_cents:1999}]],"settle"),1,400);
  env.DB.db.exec("CREATE TRIGGER simulated_crash BEFORE INSERT ON deposit_records BEGIN SELECT RAISE(ABORT,'interrupted'); END;");
  const reply=await worker.fetch(new Request("https://test.invalid/api/"+scope.workspace_id+"/sync",{method:"POST",headers:{Authorization:"Bearer "+auth.access_token},body:JSON.stringify({...scope,clock:Date.now(),op:valid,cursor:1})}),env);
  assert(!reply.ok);
  assert.deepEqual((await sync()).db,base);
  env.DB.db.exec("DROP TRIGGER simulated_crash");
  await sync(valid,1);await sync(valid,1);
  await sync(operation(rows,"settle"),1,409);
  const after=await sync();
  assert.equal(after.rev,2);assert.equal(after.db.rent_records.length,1);
  assert.equal(after.db.contracts[0].status,"closed");
  assert.equal(depositSummary(after.db).balance,0);
  assert.equal(after.db.deposit_records.length,2);
  assert.equal(apply(empty(),setup,1).contracts.length,1);
});

import {auditStyles,orderedStyles} from "../scripts/scopes.mjs";
test("module styles cannot claim other pages, global controls or adjacent roots",()=>{
  for(const selector of ["body","button",".roomFields input",".contractFields, .alarmFields",":not(.contractFields)",".contractFields + button","[title='.contractFields']"]){
    assert.throws(()=>auditStyles("contracts",selector+" {color:red}"),/unscoped CSS/);
  }
  assert.throws(()=>orderedStyles([["shared","/* order 1 */"],["contracts","/* order 1 */.contractFields {color:red}"]]),/Duplicate/);
  const {css}=compileModules();
  assert(!css.includes(".houseGrid"));
  for(const name of ["roomFields","contractFields","alarmFields"])assert(css.includes("."+name));
});
