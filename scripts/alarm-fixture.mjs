import fs from "node:fs";
const p="dist/app.js",src=fs.readFileSync(p,"utf8");
const end=src.lastIndexOf('storage\n  .get("session")');
if(end<0)throw Error('unexpected bundle');
fs.writeFileSync(p,src.slice(0,end)+`
const trial=new Date(Date.now()+105000);
trial.setSeconds(0,0);
state={alarm:{enabled:true,time:trial.toTimeString().slice(0,5),rentDays:0,endDays:0},db:{contracts:[{status:"active",next_due_date:localDay(trial),end_date:day(localDay(trial),30)}]}};
reminders(true).then(()=>document.title="scheduled");
`);
