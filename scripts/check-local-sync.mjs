// Run after node scripts/build.js with Node 24. Isolated mock ledger only.
globalThis.window={addEventListener(){},scrollTo(){}};globalThis.document={querySelector(){},addEventListener(){}};
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
let src=readFileSync("dist/app.js","utf8").split("const main = document")[0];
await Function("assert", "return (async()=>{"+src+'\n'+`let modal={open:false,close(){}},page=3,filter="已租",query="xx",focusContract="",repairHouse="";
function notify(){} function statusText(){} function render(){} function showError(){}
let saved;
storage.set=async(k,v)=>{if(k===partition(scope))saved=structuredClone(v)};
scope={workspace_id:uid(),account_id:uid()};
session={books:[{id:scope.workspace_id,role:'owner'}]};
state={db:empty(),queue:[],cursor:0};
let cloud=empty(),rev=0, pause,wait;
function hold(){let start;wait=new Promise(r=>start=r);let done; const gate=new Promise(r=>done=r);pause=async()=>{pause=null;start();await gate};return done;}
post=async(_,body)=>{
 const copy=structuredClone(cloud);
 if(pause)await pause();
 if(body.op){assert.equal(body.cursor,rev);cloud=apply(cloud,body.op.changes,Date.now());return {rev:++rev}}
 return {rev,reset:true,db:copy,membership:session.books[0]}
};
const house=i=>["houses",{uuid:uid(),name:"房源"+i,area:"",address:"",base_rent_cents:10000,deposit_cents:2200000,meter_info:"",remark:""}];
let release=hold(),running=sync();await wait;
const rows=Array.from({length:81},(_,i)=>house(i));
await commitImport(rows);assert.equal(saved.queue.length,2);assert.equal(query,"");assert.equal(page,0);
release();await running;assert.equal(state.db.houses.length,81);assert.equal(state.queue.length,2);
release=hold();running=sync();await wait;
await Promise.all([commit([house(82)]),commit([house(83)])]);assert.equal(saved.queue.length,4);
release();await running;assert.equal(cloud.houses.length,83);assert.equal(saved.queue.length,0);assert.equal(state.verifyImport,false);
state=structuredClone(saved);await commitImport(rows);assert.equal(state.queue.length,0);
assert(ledgerDiff(state.db,cloud).every(d=>!d.changed&&!d.cloudOnly&&!d.localOnly));
const c={uuid:uid(),status:"active",house_id:cloud.houses[0].uuid,deposit_cents:2200000};
const db={...cloud,contracts:[c],deposit_records:[["receive",10000],["refund",3000],["receive",5000,1],["receive",8000,0,"2099-12-01"]].map(([kind,amount_cents,is_deleted=0,paid_at="2026-12-01"])=>({kind,amount_cents,contract_id:c.uuid,paid_at,is_deleted}))};
let d=propertyStats(db,"2026-12-27").deposit;assert.equal(d.receive.all-d.refund.all,7000);
assert.equal(propertyStats(db,"2026-12-27",cloud.houses[1].uuid).deposit.receive.all,0);
assert.equal(depositSummary(db,c.uuid,"2026-12-27").balance,7000);
const normalPost=post;
post=async()=>{throw new TypeError("offline")};
await commit([house(84)]);await sync();assert.equal(saved.queue.length,1);
post=normalPost;state=structuredClone(saved);await sync();assert.equal(cloud.houses.length,84);
// A second device has already applied the same edit, plus another room
// with the same name. Only the matching UUID and content are coalesced.
const same=house(105),other=house(105),localOnly=house(106);
await commit([same]);await commit([localOnly]);
cloud=apply(cloud,[same,other],Date.now());rev++;
let retries=0;
post=async(u,b)=>{
 if(b.op&&b.cursor!==rev){retries++;throw Object.assign(Error("stale"),{status:409})}
 return normalPost(u,b);
};
await requestFullSync();
assert.equal(retries,1);assert(!blocked);assert.equal(state.queue.length,0);
assert.equal(state.db.houses.filter(r=>r.name==="房源105").length,2);
assert.equal(cloud.houses.filter(r=>r.uuid===localOnly[1].uuid).length,1);
assert.equal(cloud.houses.find(r=>r.uuid===same[1].uuid).version,1);
assert.throws(()=>pendingAfterSnapshot(cloud,[{...scope,account_id:uid(),changes:[same]}]));
await requestFullSync();assert.equal(state.db.houses.length,87);
console.log("PASS same UUID + contents coalesced, distinct same-name rooms kept, offline addition merged");
const beforeConflict=structuredClone(state),originalCloud=cloud,originalRev=rev;
const target=state.db.houses[0];
await commit([house(200)]);
await commit([["houses",{...target,name:"local"}]]);
await commit([house(201)]);
cloud=apply(cloud,[["houses",{...target,name:"remote"}]],Date.now());rev++;
await sync();
assert(blocked && saved.conflict && saved.queue.length===1);
assert.equal(cloud.houses.find(h=>h.uuid===target.uuid).name,"remote");
assert.equal(cloud.houses.length,89);
await commit([house(202)]);await sync();
assert.equal(cloud.houses.length,90);
assert.equal(saved.queue.length,1);
const outside=house(203);
cloud=apply(cloud,[outside],Date.now());rev++;
await sync();
assert(saved.db.houses.some(h=>h.uuid===outside[1].uuid));
assert(saved.queue.length===1);
const originalSwitch=switchTo;
switchTo=async()=>{};
post=async()=>{throw Object.assign(Error("denied"),{status:403})};
blocked=false;await sync();
assert(saved.quarantined && saved.queue.length===1);
switchTo=originalSwitch;
post=normalPost;
state=structuredClone(saved);state.quarantined=undefined;
blocked=true;cloud=apply(cloud,[["houses",target]],Date.now());rev++;
await sync();
assert(!blocked && saved.queue.length===0);
assert.equal(cloud.houses.find(h=>h.uuid===target.uuid).name,"local");
await sync();
assert.equal(saved.cursor,rev);
assert(saved.db.houses.some(h=>h.uuid===outside[1].uuid));
blocked=false;state=beforeConflict;cloud=originalCloud;rev=originalRev;post=normalPost;
console.log("PASS independent prefix and suffix, new edits and quarantined 403 queue");
await commitImport([house(85)]);
post=async(u,b)=>b.op?{rev:++rev}:normalPost(u,b);
await sync();assert(blocked);assert.equal(saved.db.houses.length,88);assert(saved.conflict);
console.log("PASS offline retry + protects import on missing server data");
console.log("PASS delayed pull/import, delayed upload/parallel edits, durable reload, deduplication, ledger comparison, deposits");
process.exit(0)
`+"})()")(assert);
