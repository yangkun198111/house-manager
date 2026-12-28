import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
// No fixed bypass or API returning codes: the isolated test transport uses IPC.
const probe = createServer();
probe.listen(0, "127.0.0.1");
await once(probe, "listening");
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const server = fork(new URL("./server.js", import.meta.url), [], {
  env: {
    ...process.env,
    DB_FILE: ":memory:",
    PORT: String(port),
    HM_BROWSER_TEST: "1",
    REGISTRATION_CODE: "",
  },
  silent: true,
});
server.stderr.pipe(process.stderr);
await once(server.stdout, "data", { signal: AbortSignal.timeout(10000) });
const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch({
  channel: process.env.BROWSER || "chrome",
  headless: true,
});
try {
  const pages = [];
  const password=crypto.randomUUID(), account="stress"+Date.now()+"@example.org";
  for(const width of [360,430]){
    const context=await browser.newContext({viewport:{width,height:800},hasTouch:true,isMobile:true});
    const p=await context.newPage();
    p.setDefaultTimeout(6000);
    const register=!pages.length;
    const click=name=>p.getByRole("button",{name,exact:true}).first().click();
    await p.goto("http://127.0.0.1:"+port);
    if(register)await click("注册新账号");
    await p.fill("[name=account]",account);
    await p.fill("[name=password]",password);
    if(!register)await new Promise(resolve=>setTimeout(resolve,61000)); // OTP cooldown
    const message=once(server,"message",{signal:AbortSignal.timeout(8000)});
    await click("发送验证码");
    const [otp]=await message;
    assert.equal(otp.address,account);
    await p.fill("[name=otp]",otp.code);
    const trust=p.locator("[name=trust]");
    assert.equal(await trust.isChecked(),false);
    if(register)await trust.check();
    await click(register?"注册并登录":"登录");
    await p.waitForFunction(()=>!!state&&!busy&&!warning&&state.last);
    pages.push(p);
  }
  const both=fn=>Promise.all(pages.map(fn));
  assert.equal(new Set(await both(p=>p.evaluate(()=>scope.workspace_id))).size,1);
  assert.equal(new Set(await both(p=>p.evaluate(()=>session.access_token))).size,2);
  for(let round=1;round<=3;round++){
    await both(p=>p.context().setOffline(true));
    await both((p,i)=>p.evaluate(async prefix=>{
      for(let j=0;j<10;j++)
        await commit([["houses",{uuid:uid(),name:prefix+j,area:"",address:"",meter_info:"",remark:"",base_rent_cents:5000,deposit_cents:0}]]);
    },round+"-"+i+"-"));
    assert.deepEqual(await both(p=>p.evaluate(()=>state.queue.length)),[10,10]);
    await both(p=>p.context().setOffline(false));
    for(let n=0;n<3;n++)await both(async p=>{
      await p.waitForFunction(()=>!busy);
      await p.evaluate(()=>sync());
    });
    const result=await both(p=>p.evaluate(()=>({count:state.db.houses.length,pending:state.queue.length,blocked:!!blocked,warning})));
    console.log(round,result);
    for(const r of result)assert.deepEqual(r,{count:20*round,pending:0,blocked:false,warning:""});
    const ids=await both(p=>p.evaluate(()=>state.db.houses.map(h=>h.uuid+"-"+h.name).sort()));
    assert.deepEqual(...ids);
    assert.equal(new Set(ids[0]).size,20*round);
  }
  await both(p=>p.reload());
  await both(p=>p.waitForFunction(()=>state?.db.houses.length===60&&!busy&&!warning));
  console.log("Independent sessions converged after 60 offline edits and reload");
  const id=await pages[0].evaluate(()=>state.db.houses[0].uuid);
  await both(p=>p.context().setOffline(true));
  await both((p,i)=>p.evaluate(async ([uuid,name])=>{
    const original=state.db.houses.find(h=>h.uuid===uuid);
    await commit([["houses",{...original,name}]]);
  },[id,"same-row-"+i]));
  for(const p of pages){
    await p.context().setOffline(false);
    await p.waitForFunction(()=>!busy);
    await p.evaluate(()=>sync());
    await p.waitForFunction(()=>!busy);
  }
  assert.deepEqual(await both(p=>p.evaluate(()=>[!!blocked,state.queue.length])),[[false,0],[true,1]]);
  assert.ok(await pages[1].evaluate(()=>!!state.conflict));
  console.log("Conflicting edit retained for review");
  const [first,second]=pages;
  const hasTrust=p=>p.evaluate(async()=>!!await storage.get(await deviceKey(session.email)));
  assert.equal(await hasTrust(first),true);
  assert.equal(await hasTrust(second),false);
  await first.context().setOffline(true);
  await first.evaluate(async()=>{
    session.access_token="expired-test-token";
    await act("forgetLogout");
  });
  await first.waitForFunction(()=>!revoking);
  assert.equal(await first.evaluate(async email=>!!await storage.get(await deviceKey(email)),account),false);
  assert.equal(await first.evaluate(async()=>(await pendingKeys()).length),1);
  assert.equal(await first.evaluate(async()=>JSON.stringify(await storage.get((await pendingKeys())[0])).includes("expired-test-token")),false);
  await first.route("**/api/**",route=>route.abort());
  await first.context().setOffline(false);
  await first.reload();
  await first.waitForFunction(async()=>!revoking&&(await pendingKeys()).length===1&&!!document.querySelector("#auth"));
  await first.unroute("**/api/**");
  assert.equal(await first.evaluate(()=>session),null);
  const responses=[];
  first.on("response",r=>{if(/\/(refresh|logout|forget-device)$/.test(r.url()))responses.push([r.url().split("/").pop(),r.status()])});
  await first.evaluate(()=>drainRevocations());
  await first.waitForFunction(async()=>!revoking&&!(await pendingKeys()).length);
  assert.ok(responses.some(([path,status])=>path==="forget-device"&&status===200));
  assert.ok(responses.some(([path,status])=>path==="logout"&&status===200));
  assert.ok(await second.evaluate(()=>!!session&&state.queue.length===1));
  console.log("Offline forget, expired access renewal and isolated logout passed");
} finally {
  await browser.close();
  server.kill();
}
