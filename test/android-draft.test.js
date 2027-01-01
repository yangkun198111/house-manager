import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const src=readFileSync("packages/shared-ui/app.js","utf8");
const bind=Function("HouseBridge","scope","state","form","target",`
 const window={HouseBridge},epoch=1,modal={open:true},notify=()=>{},document={createElement:()=>({})};
 ${src.slice(src.indexOf("function bindAndroidDraft"),src.indexOf("function dialog("))}
 bindAndroidDraft(form,target);
`);
function fixture(){
 const rows=new Map();
 const db={houses:[{uuid:"h",version:1}],contracts:[],tenants:[],deposit_records:[]};
 const bridge={call(a,k,v){
   if(a==="get")return rows.get(k)||"";
   if(a==="set")rows.set(k,v);
   if(a==="remove")rows.delete(k);
   return "ok";
 }};
 async function open(account="a",book="w",target="house:h"){
   const input={name:"remark",value:"saved",matches:()=>true,dispatchEvent(){}};
   const events={};
   const form={elements:Object.assign([input],{namedItem:()=>null}),dataset:{},isConnected:true,
     addEventListener:(type,fn)=>events[type]=fn,prepend(){}};
   bind(bridge,{account_id:account,workspace_id:book},{db},form,target);
   await Promise.resolve();
   return {input,form,edit(v){input.value=v;events.input({target:input})}};
 }
 return {open,db,rows};
}
test("草稿只回填相同账号、物业、表单和记录，不改账本",async()=>{
 const {open,db}=fixture();
 const before=JSON.stringify(db);
 (await open()).edit("draft");
 for(const args of [["b"],["a","v"],["a","w","house:y"],["a","w","lease:h"]])
   assert.equal((await open(...args)).input.value,"saved");
 assert.equal((await open()).input.value,"draft");
 assert.equal(JSON.stringify(db),before);
});
test("清除过期草稿后同一表单仍能恢复新输入",async()=>{
 const {open,db}=fixture();
 (await open()).edit("old");
 db.houses[0].version++;
 const current=await open();
 assert.equal(current.input.value,"saved");
 current.edit("new");
 assert.equal((await open()).input.value,"new");
 assert.equal((await open("a","other")).input.value,"saved");
});
test("显式放弃或记录更新后不回填旧草稿",async()=>{
 const {open,db,rows}=fixture();
 const f=await open();f.edit("discard");f.form.discardDraft();
 assert.equal(rows.size,0);
 (await open()).edit("old");
 db.houses[0].version++;
 assert.equal((await open()).input.value,"saved");
 assert.equal(rows.size,0);
});
