import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {active,day,handoverDay} from "../packages/domain/index.js";
const src=readFileSync("packages/shared-ui/store.js","utf8");
const make=Function("state","bridge","active","day","handoverDay","window","Date",`
 const native=true,epoch=1,localDay=()=>"2027-01-01",showError=e=>{throw e},check=ok=>{if(!ok)throw Error("schedule")};
 ${src.slice(src.indexOf("function alarmSettings()"),src.indexOf("function checkWebAlarm("))}
 return reminders;
`);
test("Android rent and expiry alarms share a date, changing only sound reschedules, closing cancels",async()=>{
 const calls=[],alarm={time:"09:30",enabled:true,rentDays:3,endDays:60};
 const c={status:"active",next_due_date:"2027-01-04",end_date:"2027-03-02"};
 const state={alarm,db:{contracts:[c,{...c},{...c,status:"closed",end_date:"2027-03-03"},{...c,is_deleted:1,end_date:"2027-03-05"}]}};
 let time="08:00";
 const run=make(state,async(a,t,d)=>{calls.push([a,t,JSON.parse(d)]);return "ok"},active,day,handoverDay,{HouseBridge:{supportsAlarmSound:()=>true}},class {toTimeString(){return time}});
 await run();await run();
 alarm.alarmSound=true;await run();time="09:45";await run();
 alarm.enabled=false;await run();
 assert.deepEqual(calls,[["schedule","09:30",["2027-01-01"]],["scheduleAlarm","09:30",["2027-01-01"]],["scheduleAlarm","09:30",["2027-01-02"]],["scheduleAlarm","09:30",[]]]);
});

test("explicit permission check restores an unchanged plan without duplicating routine sync",async()=>{
 const calls=[],state={alarm:{enabled:true,time:"12:00",rentDays:3,endDays:60,alarmSound:true},
   db:{contracts:[{status:"active",next_due_date:"2027-01-04",end_date:"2027-03-02"}]}};
 const run=make(state,async(...args)=>{calls.push(args);return "ok"},active,day,handoverDay,
   {HouseBridge:{supportsAlarmSound:()=>true}},class {toTimeString(){return "10:00"}});
 await run();await run();await run(true);await run();
 assert.equal(calls.length,2);
 assert.deepEqual(calls[0],["scheduleAlarm","12:00",'["2027-01-01"]']);
 assert.deepEqual(calls[1],calls[0]);
});

test("logout and workspace handoff reset the Android reminder owner even after same-day delivery",async()=>{
 const switchScope=Function("native","bridge","turn","epoch","next","book",`
 ${src.slice(src.indexOf("if (native && (!next || book))"),src.indexOf("controller = new AbortController();",src.indexOf("if (native && (!next || book))"))).replace("await bridge","return bridge")}
 `);
 const sent=[];
 const bridge=(...args)=>sent.push(args);
 switchScope(true,bridge,1,1,null);
 switchScope(true,bridge,1,1,{},"other-book");
 switchScope(true,bridge,1,1,{});
 assert.deepEqual(sent,[["schedule","","[]"],["schedule","","[]"]]);
 const receiver=readFileSync("apps/android/app/src/main/java/cn/house/manager/Reminder.java","utf8");
 assert.ok(receiver.includes('if("[]".equals(update)&&"".equals(clock))editor.remove("last").remove("clock");'));
});
