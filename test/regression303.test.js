import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {empty,apply,rentQuote,leasePhase,active,live,propertyStats,payment,auditCommand,allows,day,check} from "../packages/domain/index.js";
import {createRepairs} from "../packages/modules/repairs/index.js";
import {createContracts} from "../packages/modules/contracts/index.js";
const uid=()=>crypto.randomUUID(),today="2026-10-01";
const a={uuid:uid(),name:"A"},b={uuid:uid(),name:"B"},t={uuid:uid(),name:"Test"};
const c={uuid:uid(),status:"active",house_id:a.uuid,tenant_id:t.uuid,start_date:"2026-01-01",next_due_date:today,end_date:"2026-10-31",pay_cycle:3,rent_cents:100000,deposit_cents:100000,is_deleted:0};
const db=apply(empty(),[["houses",a],["houses",b],["tenants",t],["contracts",c]],1);
test("收租末期整月、跨闰月、不足月四舍五入和结清",()=>{
  const rows=payment(c,uid(),today);
  assert.equal(rows[1][1].amount_cents,100000);
  assert.equal(rows[1][1].period_end,c.end_date);
  auditCommand(db,rows,"collect");
  assert.throws(()=>payment(rows[0][1],uid(),"2027-01-01"));
  rows[1][1].amount_cents=300000;
  for(const command of ["collect","edit",undefined])assert.throws(()=>auditCommand(db,rows,command));
  assert.equal(rentQuote({...c,end_date:"2026-10-15"}).amount,48387);
  assert.equal(rentQuote({...c,start_date:"2024-01-31",next_due_date:"2024-01-31",end_date:"2024-03-30"}).amount,200000);
  assert.equal(rentQuote({...c,pay_cycle:12,end_date:"2027-09-30"}).amount,1200000);
  assert.equal(payment(c,uid(),today,0)[1][1].amount_cents,0);
});
test("押金流水锁定房源，允许无流水换房",()=>{
  const paid=apply(db,[["deposit_records",{uuid:uid(),kind:"receive",contract_id:c.uuid,paid_at:today,amount_cents:50000}]],2);
  const move=[["contracts",{...c,house_id:b.uuid}]];
  assert.throws(()=>apply(paid,move,3),/不能更换房源/);
  assert.equal(propertyStats(paid,today,a.uuid).deposit.receive.all,50000);
  assert.equal(apply(db,move,3).contracts[0].house_id,b.uuid);
});
test("待起租仅预留房间，到期未退仍占用房间",()=>{
  assert.equal(leasePhase(c,"2025-12-31"),"待起租");
  assert.equal(propertyStats(db,"2025-12-31").occupied,0);
  assert.equal(leasePhase(c,c.end_date),"在租");
  assert.equal(leasePhase(c,"2026-11-01"),"到期未退");
  assert.equal(propertyStats(db,"2026-11-01").occupied,1);
  assert.equal(leasePhase({...c,status:"closed"},today),"已退租");
});
test("签约成员不得进入受限编辑表单",()=>{
  const book={role:"member",rights:["lease"]};
  assert.ok(allows(book,"lease"));
  assert.throws(()=>createContracts({check,allowed:k=>allows(book,k)}).editContract(c.uuid),/权限/);
});
test("维修页、统计页均排除未来支出，仍保留原明细",()=>{
  const d=apply(db,[["repairs",{uuid:uid(),house_id:a.uuid,item:"future",cost_cents:50000,payer:"房东",repair_date:"2027-01-02"}]],2);
  const nil=()=>"",ui=createRepairs({live,read:()=>d,visibleLedger:()=>d,blank:nil,button:nil,esc:String,yuan:n=>n/100,localDay:()=>today,select:nil,houseOptions:()=>[],sum:(rows,k)=>rows.reduce((s,r)=>s+r[k],0),group:nil,primary:nil,row:String,nameOf:nil}).repairs();
  assert.match(ui,/累计维修<b>¥ 0/);assert.match(ui,/future/);
  assert.equal(propertyStats(d,today).repair.all,0);
});
test("单套隐藏时到期弹窗不呈现受保护租客与金额",()=>{
  const src=readFileSync("packages/shared-ui/app.js","utf8");
  const params={day,live,active,readLedger:()=>db,masked:id=>id===a.uuid,localDay:()=>today,alarmSettings:()=>({rentDays:7,endDays:60}),dialog:(_,value)=>value,blank:String,nameOf:()=>{throw Error("hidden identity")}};
  const body=src.slice(src.indexOf("function dueGroups("),src.indexOf("function dueSummary("))+src.slice(src.indexOf("function visibleLedger("),src.indexOf("function editAlarm("));
  const run=Function(...Object.keys(params),body+";dueDialog()");
  run(...Object.values(params));
});
test("整期收齐后交接日不再自动收费，仍可明确结清",()=>{
  for(const pay_cycle of [1,3,6,12]){
    let lease={...c,pay_cycle,start_date:"2026-01-15",next_due_date:"2026-01-15",end_date:"2027-01-15"};
    for(let i=0;i<12/pay_cycle;i++){
      const rows=payment(lease,uid(),lease.next_due_date);
      assert.equal(rows[1][1].amount_cents,100000*pay_cycle);
      lease=rows[0][1];
    }
    assert.throws(()=>payment(lease,uid(),lease.end_date),/交接日/);
    assert.equal(payment(lease,uid(),lease.end_date,123)[1][1].amount_cents,123);
  }
});
