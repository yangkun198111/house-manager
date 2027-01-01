import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const src=readFileSync("packages/shared-ui/store.js","utf8");
const section=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)));
function fixture(){
  const alarms=new Map(),events={},calls=[];
  let id=0;
  const schedule=(fn,ms)=>{alarms.set(++id,{fn,ms});return id};
  const native={metered:()=>true,powerSaving:()=>false};
  const window={HouseBridge:native,navigator:{onLine:true},setTimeout:schedule,
    addEventListener:(name,fn)=>events[name]=fn};
  const doc={hidden:false,addEventListener:window.addEventListener};
  const state={queue:[],last:Date.now()};
  const policy=Function("window","document","HouseBridge","state","sync","clearTimeout","setTimeout",`
    let session=true,epoch=1,blocked=false,busy=false,trashPending=false,changingBook=false,
      logoutPending=false,warning="",fullRequested=false,native=true;
    const currentBook=()=>({role:"owner"}),unsentHistory=()=>[],notify=()=>{};
    ${section("let idleSyncTimer","async function sync(reason)")}
    ${section('window.addEventListener("online", resumeSync)','if (!native && "serviceWorker"')}
    return {planIdleSync,resumeSync,retrySync,batteryChanged,changeBook:()=>epoch++};
  `)(window,doc,native,state,reason=>calls.push(reason),i=>alarms.delete(i),schedule);
  function next(ms){
    assert.equal(alarms.size,1);
    const [key,t]=[...alarms][0];assert.equal(t.ms,ms);
    alarms.delete(key);t.fn();
  }
  return {events,doc,state,window,native,calls,alarms,next,...policy};
}
test("计费网络按五分钟检查，Wi-Fi 两分钟，切换物业后旧回调失效",()=>{
 const f=fixture();f.planIdleSync();f.next(300000);
 f.native.metered=()=>false;f.planIdleSync();f.next(120000);
 f.planIdleSync();f.changeBook();f.next(120000);
 assert.deepEqual(f.calls,["idle","idle"]);
});
test("切到后台与离线时停止空闲轮询，重连与前台事件合并",()=>{
 const f=fixture();f.planIdleSync();f.doc.hidden=true;f.events.visibilitychange();
 f.retrySync();assert.equal(f.alarms.size,0);
 f.doc.hidden=false;f.window.navigator.onLine=false;f.events.visibilitychange();
 f.retrySync();assert.equal(f.alarms.size,0);
 f.window.navigator.onLine=true;f.events.online();f.events.visibilitychange();f.next(450);
 assert.deepEqual(f.calls,[]);
 f.state.queue=[{}];f.events.online();f.events.visibilitychange();f.next(450);
 assert.deepEqual(f.calls,["resume"]);
});
test("低电量与省电模式跳过空闲刷新，待传水电煤仍需同步",()=>{
 const f=fixture();f.planIdleSync();f.batteryChanged({level:0.1,charging:false});
 assert.equal(f.alarms.size,0);
 f.native.powerSaving=()=>true;f.batteryChanged({level:0.8,charging:true});
 assert.equal(f.alarms.size,0);
 f.state.utilityDirty={h:true};f.planIdleSync();f.next(300000);
 assert.deepEqual(f.calls,["idle"]);
});
