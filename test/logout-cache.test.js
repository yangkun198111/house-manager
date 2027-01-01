import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const src=name=>readFileSync("packages/shared-ui/"+name+".js","utf8");
const part=(s,a,b)=>s.slice(s.indexOf(a),s.indexOf(b,s.indexOf(a)));
const make=Function("window","storage","bridge","check","assertScope",`
 const native=true,nativeParts=new Map();
 ${part(src("store"),"const partition =","// Android's encrypted TEXT")}
 ${part(src("store"),"function assertPartition","async function switchTo")}
 ${part(src("store"),"function unsentHistory","function save(")}
 ${part(src("actions"),"function requireSynced","async function signOut(")}
 return {requireSynced,logoutPlan,clearAccount}
`);
function setup(){
 const old={account_id:"a",books:[{id:"one"}]};
 const rows=new Map([["a_one",{queue:[]}],["a_two",{queue:[]}],["b_one",{queue:[]}]]);
 const calls=[];
 const bridge=async(action,key)=>{
   calls.push([action,key]);
   return action==="accountBooks"?'["one","two"]':"ok";
 };
 return {old,rows,calls,...make({HouseBridge:{}},{get:k=>rows.get(k)},bridge,assert.ok,assert.deepEqual)};
}
test("注销前检查当前和不在物业列表中的旧账本，限定账号",async()=>{
 const {old,logoutPlan,clearAccount,calls}=setup();
 const keys=await logoutPlan(old);
 assert.deepEqual(keys,["a_one","backup_a_one","a_two","backup_a_two"]);
 await clearAccount(old,keys);
 assert.deepEqual(calls,[["accountBooks","a"],["purgeAccount","a"]]);
});
test("旧物业有待传记录时不清理任何分区",async()=>{
 const {old,rows,logoutPlan,calls}=setup();
 rows.get("a_two").queue.push({account_id:"a",workspace_id:"two"});
 await assert.rejects(logoutPlan(old),/未同步/);
 assert.equal(calls.length,1);
});
test("保护未核对导入、历史、冲突和未上传水电煤",()=>{
 const {requireSynced}=setup();
 for(const patch of [{verifyImport:true},{conflict:{}},{csvOutbox:["x"]},{csvPending:[{}],csvVerified:false},
  {utilityDirty:{x:true}},{utilities:{x:{}}},{utilityConflicts:{x:true}}])
  assert.throws(()=>requireSynced({queue:[],...patch}),/未同步/);
 requireSynced({queue:[],csvVerified:true,csvPending:[{}],utilities:{x:{}},utilityVersions:{x:1}});
});
test("阻止错误归属或原生清理失败被视为成功",async()=>{
 const {old,rows,logoutPlan}=setup();
 rows.get("a_one").owner={account_id:"b",workspace_id:"one"};
 await assert.rejects(logoutPlan(old));
 const bad=make({HouseBridge:{}},{},async()=>"error",assert.ok,assert.deepEqual);
 await assert.rejects(bad.clearAccount(old,[]),/清理失败/);
});
test("实际登出入口在移除会话前调用清理，失败则撤回注销任务",async()=>{
 const run=Function("bridge","check","trace","dialog","forget",`
  const window={HouseBridge:{}},native=true,nativeParts=new Map(),storage={get:async()=>null},
    state={queue:[]},transactions=Promise.resolve(),writes=Promise.resolve(),
    session={account_id:"a",books:[]},epoch=1,busy=false,trashPending=false,
    revocationLock=fn=>fn(),saveRevocation=()=>trace.push("save"),clearRevocation=()=>trace.push("undo"),
    uid=()=>"id",sessionStorage={removeItem(){}},switchTo=()=>trace.push("logout"),drainRevocations=()=>{};
  let signingOut=false,logoutPending=false;
  ${part(src("store"),"function unsentHistory","function save(")}
  ${part(src("actions"),"function requireSynced",'window.addEventListener("online",drainRevocations)')}
  return signOut(!!forget)
 `);
 for(const forget of [true,false]){
   const trace=[],drafts=["draft:other:house"];
   let confirm;
   await run(async action=>{
     if(action==="accountBooks")return JSON.stringify(drafts);
     trace.push(action);return "ok";
   },assert.ok,trace,(title,body,submit,label,cancel)=>{
     assert.ok(body.includes(drafts.length+" 份"));
     assert.equal(label.includes("忘记"),forget);
     assert.equal(cancel,"dismiss");
     confirm=submit;
   },forget);
   assert.deepEqual(trace,[]);
   drafts.push("draft:current:deposit");
   await confirm();
   assert.deepEqual(trace,[]);
   await confirm();
   assert.deepEqual(trace,["save","purgeAccount","logout"]);
 }
 for(const ok of [true,false]){
   const trace=[];
   const task=run(async action=>{
     if(action==="accountBooks")return "[]";
     trace.push(action);
     return ok?"ok":"error";
   },assert.ok,trace);
   if(ok)await task;else await assert.rejects(task,/清理失败/);
   assert.deepEqual(trace,["save","purgeAccount",ok?"logout":"undo"]);
 }
});
