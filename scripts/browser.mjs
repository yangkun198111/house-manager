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
  ...(process.env.BROWSER_EXECUTABLE?{executablePath:process.env.BROWSER_EXECUTABLE}:{channel:process.env.BROWSER || "chrome"}),
  headless: true,
});
try {
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  p.setDefaultTimeout(4000);
  p.on("response", (r) => {
    if (r.status() >= 400) console.error(new URL(r.url()).pathname, r.status());
  });
  p.on("pageerror", (e) => console.error(e));
  const click = (t) =>
    p.getByRole("button", { name: t, exact: true }).first().click();
  const fill = (k, v) => p.locator("[name=" + k + "]").fill(v);
  const idle = () => p.waitForFunction(()=>!!state && !busy && !warning && !state.queue.length && !state.verifyImport);
  await p.goto("http://127.0.0.1:" + port);
  async function checkLayout(label) {
    for(const [width,height] of [[320,568],[360,740],[390,844],[430,900],[740,360],[360,330]]){
      await p.setViewportSize({width,height});
      const problems=await p.evaluate(()=>{
        const root=document.documentElement;
        root.style.setProperty("--top","38px");
        root.style.setProperty("--bottom","22px");
        root.style.setProperty("--side",innerWidth>600?"32px":"0px");
        const errors=[];
        const box=el=>el.getBoundingClientRect();
        if(root.scrollWidth>innerWidth+1)errors.push("page overflow");
        const d=document.querySelector("dialog[open]");
        if(d){
          const form=d.querySelector("form");
          if(box(d).top<37||box(d).bottom>innerHeight-21)errors.push("dialog unsafe");
          if(form.scrollWidth>form.clientWidth+1)errors.push("form overflow");
          if(form.clientHeight<50)errors.push("not enough room to scroll");
          for(const btn of d.querySelectorAll(".secretBox button")) {
            if(!btn.offsetWidth) continue;
            const a=box(btn),b=box(btn.previousElementSibling);
            if(Math.abs(a.top-b.top)>1||a.left<b.right||Math.abs(a.height-b.height)>1) errors.push("secret toggle");
          }
          const pair=d.querySelectorAll("footer button");
          if(pair.length===2) {
            const a=box(pair[0]),b=box(pair[1]);
            if(a.top!==b.top||Math.abs(a.width-b.width)>1||a.height!==b.height||a.right>=b.left)errors.push("confirmation alignment");
          }
          const footer=d.querySelector("footer");
          if(footer && (box(footer).top<box(form).bottom-1||box(footer).bottom>box(d).bottom+1))errors.push("footer overlap");
        } else {
          const h=document.querySelector("header")||document.querySelector(".login .brand");
          if(!h||box(h).top+scrollY<38)errors.push("heading unsafe");
          const nav=document.querySelector("nav");
          if(nav&&box(nav.querySelector("button")).bottom>innerHeight-21)errors.push("nav unsafe");
          for(const group of document.querySelectorAll(".headerTools,.leaseTools,.occupancy,.propertySearch,.leaseCard article>div:last-child,.houseCards article>div:last-child,nav")){
            const buttons=[...group.querySelectorAll("button")];
            for(const [i,button] of buttons.entries()){
              const a=box(button);
              if(a.left<0||a.right>innerWidth+1)errors.push("button outside "+button.innerText);
              for(const other of buttons.slice(i+1)){
                const b=box(other);
                if(Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1)errors.push("buttons overlap");
              }
            }
          }
        }
        return errors;
      });
      assert.deepEqual(problems,[],label+" "+width+"x"+height+" "+problems.join(","));
    }
    await p.evaluate(()=>["--top","--bottom","--side"].forEach(k=>document.documentElement.style.removeProperty(k)));
    await p.setViewportSize({width:390,height:844});
  }
  await p.getByRole("heading",{name:"邮箱登录"}).waitFor();
  await checkLayout("login");
  const health=await p.request.get("http://127.0.0.1:"+port+"/api/health");
  assert.equal(health.status(),200);
  assert.deepEqual(await health.json(),{ok:true});
  const verify = async (purpose, address) => {
    const received = once(server, "message", {
      signal: AbortSignal.timeout(6000),
    });
    await click("发送验证码");
    const [msg] = await received;
    assert.equal(msg.address, address);
    assert.equal(msg.purpose, purpose);
    assert.match(msg.code, /^[0-9]{6}$/);
    await p.getByText(/秒后重发/).waitFor();
    await fill("otp", msg.code);
  };
  await p.getByRole("heading", { name: "邮箱登录" }).waitFor();
  assert.equal(await p.getByLabel("邮箱地址").getAttribute("type"), "email");
  assert.equal(await p.getByText(/手机号|绑定邮箱/).count(), 0);
  assert.equal(await p.locator("[name=trust]").isChecked(),false);
  await fill("account", "13800000000");
  assert.equal(
    await p
      .locator("input[name=account]")
      .evaluate((el) => el.validity.typeMismatch),
    true,
  );
  await p.getByLabel("邮箱验证码").waitFor();
  await p.getByRole("button", { name: "发送验证码" }).waitFor();
  await p.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await p.context().setOffline(true);
  await p.reload();
  await p.getByLabel("邮箱验证码").waitFor();
  await p.getByRole("button", { name: "发送验证码" }).waitFor();
  await p.context().setOffline(false);
  await p.reload();
  await click("注册新账号");
  await p.getByRole("heading", { name: "邮箱注册" }).waitFor();
  const username = "owner" + Date.now();
  await fill("account", username + "@example.org");
  const password = crypto.randomUUID();
  await fill("password", password);
  await verify("register", username + "@example.org");
  await p.locator("[name=trust]").check();
  await click("注册并登录");
  await idle();
  const accountButton = p.locator('header [data-a="account"]');
  assert.equal(await accountButton.innerText(), username[0].toUpperCase());
  await accountButton.click();
  await p.getByRole("heading", { name: "切换账号" }).waitFor();
  await p.getByText("我的账号", { exact: true }).waitFor();
  await click("修改昵称 ›");
  const nickname = "小院管家";
  await fill("nickname", nickname);
  await click("保存昵称");
  await p.locator("dialog").getByText(nickname, { exact: true }).waitFor();
  await click("关闭");
  assert.equal(await accountButton.innerText(), nickname.slice(0, 1).toUpperCase());
  await p.reload();
  await idle();
  assert.equal(await accountButton.innerText(), nickname.slice(0, 1).toUpperCase());
  await p.context().setOffline(true);
  await click("＋ 新增房源");
  await fill("name", "测试房源");
  await fill("base", "3200.12");
  await fill("room_no","0012");
  await fill("management_phone","0755-00000000");
  const secret = "testUtility-" + crypto.randomUUID(),
    accountNo = "utility-" + Date.now();
  const leaks = [];
  p.on("request", (r) => {
    const body = r.postData() || "";
    if (body.includes(secret) || body.includes(accountNo)) leaks.push(r.url());
  });
  await checkLayout("house form");
  const houseDialog = p.locator("dialog.houseDialog");
  for (const label of ["水费", "电费", "燃气"]) {
    await p.getByLabel(label + "账号").fill(accountNo + label);
    await click("展开"+label+"密码");
    await p.getByLabel(label + "密码", { exact: true }).fill(secret + label);
  }
  await click("显示水费密码");
  assert.equal(await p.locator("#waterSecret").getAttribute("type"), "text");
  assert.equal(await p.locator("#gasSecret").getAttribute("type"), "password");
  await click("收起水费密码");
  assert.ok(await p.locator("#waterSecret").isHidden());
  assert.ok(await p.locator("#waterAccount").isVisible());
  await click("展开水费密码");
  assert.equal(
    await p.locator("#waterSecret").getAttribute("type"),
    "password",
  );
  for (const width of [320, 360, 390, 430]) {
    await p.setViewportSize({ width, height: 844 });
    const size = await houseDialog.evaluate((d) => [
      d.scrollWidth - d.clientWidth,
      d.scrollHeight - d.clientHeight,
    ]);
    assert.equal(size[0], 0, "房源弹窗不应横向溢出 width=" + width);
    assert.equal(await houseDialog.locator("form").evaluate(f => f.scrollWidth - f.clientWidth), 0, "房源表单内部不应横向溢出 width=" + width);
    assert.ok(size[1] >= 0, "房源弹窗允许内部纵向滚动");
    assert.ok(await houseDialog.evaluate((d) => d.getBoundingClientRect().height <= innerHeight), "房源弹窗应保持在屏幕内");
  }
  await p.setViewportSize({ width: 390, height: 844 });
  await click("收起水费密码");
  await click("保存");
  await houseDialog.waitFor({ state: "hidden" });
  const stored = await p.evaluate(() => JSON.stringify(localStorage));
  assert.ok(!stored.includes(secret) && !stored.includes(accountNo));
  await p.locator("#houses .unitLink").first().click();
  const touchSession=await p.context().newCDPSession(p);
  await touchSession.send("Emulation.setTouchEmulationEnabled",{enabled:true});
  await houseDialog.waitFor({state:"visible"});
  const head=await houseDialog.boundingBox();
  for(let x=40;x<=220;x+=20)await touchSession.send("Input.dispatchTouchEvent",{
    type:x===40?"touchStart":"touchMove",touchPoints:[{x,y:head.y+28}]
  });
  await touchSession.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
  await houseDialog.waitFor({state:"hidden"});
  console.log("PASS house detail swipe back");
  await touchSession.send("Emulation.setTouchEmulationEnabled",{enabled:false});
  await p.locator("#houses .unitLink").first().click();
  await click("签约");
  await fill("name", "示例租客");
  const lease = p.locator("dialog[open]");
  for (const width of [320, 360, 390, 430]) {
    await p.setViewportSize({ width, height: 844 });
    const overflow = await lease.evaluate((d) => [
      d.scrollWidth - d.clientWidth,
      d.scrollHeight - d.clientHeight,
    ]);
    assert.equal(overflow[0], 0, "签约弹窗不应横向溢出 width=" + width);
    assert.equal(await lease.locator("form").evaluate(f => f.scrollWidth - f.clientWidth), 0, "签约表单内部不应横向溢出 width=" + width);
    assert.ok(overflow[1] >= 0, "签约弹窗允许内部纵向滚动");
    assert.ok(await lease.evaluate((d) => d.getBoundingClientRect().height <= innerHeight), "签约弹窗应保持在屏幕内");
  }
  await p.setViewportSize({ width: 390, height: 844 });
  const amount = lease.locator(".rentPreview b");
  for (const [cycle, expected] of [
    ["季付", "9,600.36"],
    ["半年付", "19,200.72"],
    ["年付", "38,401.44"],
    ["月付", "3,200.12"],
  ]) {
    await lease.getByRole("radio", { name: cycle, exact: true }).check();
    assert.equal(await amount.innerText(), "¥ " + expected);
  }
  await checkLayout("lease form");
  const start = lease.locator("[name=start_date]"),
    end = lease.locator("[name=end_date]");
  const original = await start.inputValue();
  const expiry = new Date(Date.parse(original) + 45 * 86400000)
    .toISOString()
    .slice(0, 10);
  await start.fill("2028-01-01");
  assert.equal(await end.inputValue(), "2028-12-31");
  await end.fill("2029-01-31");
  await start.fill(original);
  assert.equal(await end.inputValue(), "2029-01-31");
  await end.fill(expiry);
  await click("保存");
  // Editing an unpaid contract updates its fields and survives reopening.
  await click("收租");
  await checkLayout("leases");
  await click("编辑");
  await p.getByRole("heading", { name: "编辑合同" }).waitFor();
  await fill("name", "更正租客");
  await fill("phone", "13800138000");
  await fill("rent", "3300.12");
  assert.equal(await p.locator("dialog [name=deposit]").count(),0);
  await click("保存修改");
  await click("押金");
  await click("管理");
  await click("设置押金");
  await fill("amount","6600.24");
  await click("保存");
  await p.getByText(/约定 ¥ 6,600.24/).first().waitFor();
  await click("收租");
  await p.getByText("更正租客", { exact: false }).first().waitFor();
  await click("编辑");
  assert.equal(await p.locator('dialog [name="rent"]').inputValue(), "3300.12");
  assert.equal(await p.locator('dialog [name="deposit"]').count(),0);
  assert.equal(await p.locator('dialog [name="phone"]').inputValue(), "13800138000");
  await click("关闭");
  // Restore original rent to preserve downstream payment expectations.
  await click("编辑");
  await fill("rent", "3200.12");
  await click("保存修改");
  await click("首页");
  const due = p.locator('button[data-a="due"]');
  await checkLayout("home");
  await p.locator("#search").fill("更正租客");
  assert.equal(await p.locator("#houses article").count(),1);
  await click("空置");
  assert.equal(await p.locator("#houses article").count(),0);
  await click("已租");
  assert.equal(await p.locator("#houses article").count(),1);
  await click("全部");
  await p.locator("#search").fill("");
  await p.locator("#search").blur();
  await due.waitFor();
  assert.equal(await due.count(), 1);
  assert.equal(await p.locator("main .alert[data-a=focus]").count(), 0);
  assert.equal(await p.locator("header .bell span").count(), 0);
  await click("消息中心");
  await p.getByText("暂无新消息").waitFor();
  assert.doesNotMatch(await p.locator("dialog").innerText(), /应收|到期/);
  await click("关闭");
  await click("设置");
  await checkLayout("settings");
  const openAlarm = async () => {
    await p
      .locator(".settingList article")
      .filter({ hasText: "闹钟" })
      .getByRole("button", { name: "设置", exact: true })
      .click();
    await p.getByRole("heading", { name: "闹钟", exact: true }).waitFor();
  };
  await openAlarm();
  await checkLayout("alarm");
  const enabled = p.locator("[name=enabled]"),
    clock = p.locator("[name=alarmTime]"),
    rentDays = p.locator("[name=rentDays]"),
    endDays = p.locator("[name=endDays]");
  assert.equal(await enabled.isChecked(), true);
  assert.equal(await clock.inputValue(), "09:00");
  assert.equal(await rentDays.inputValue(), "3");
  assert.equal(await endDays.inputValue(), "60");
  await click("18:00");
  assert.equal(await clock.inputValue(), "18:00");
  assert.equal(
    await p.getByRole("button", { name: "18:00" }).getAttribute("aria-pressed"),
    "true",
  );
  await clock.fill("14:25");
  assert.equal(await p.locator(".alarmPresets [aria-pressed=true]").count(), 0);
  await endDays.selectOption("custom");
  await fill("endDaysCustom", "29");
  await rentDays.selectOption("custom");
  await fill("rentDaysCustom", "366");
  await click("保存设置");
  assert.ok(
    await p
      .locator("[name=rentDaysCustom]")
      .evaluate((el) => el.validity.rangeOverflow),
  );
  await fill("rentDaysCustom", "8");
  await click("保存设置");
  await p.getByText("已开启 · 14:25").waitFor();
  await click("首页");
  const simulateAlarm = () =>
    p.evaluate(() =>
      checkWebAlarm(new Date(new Date().setHours(14, 25, 10, 0))),
    );
  await simulateAlarm();
  await click("查看到期通知");
  assert.equal(await p.locator("dialog[open] .dueItem").count(), 1);
  await click("关闭");
  await simulateAlarm();
  assert.equal(await p.locator("dialog[open]").count(), 0);
  await click("设置");
  await openAlarm();
  assert.equal(await p.locator("[name=endDaysCustom]").inputValue(), "29");
  await endDays.selectOption("60");
  assert.ok(await p.locator("[name=endDaysCustom]").isHidden());
  await enabled.uncheck();
  assert.ok(await clock.isDisabled());
  await click("保存设置");
  await p.getByText("已关闭", { exact: true }).waitFor();
  await click("首页");
  await due.click();
  const dueList = p.locator("dialog[open] .dueItem");
  assert.equal(await dueList.count(), 2);
  assert.match(await dueList.first().innerText(), /应收 ¥ 3,200\.12/);
  assert.ok((await dueList.last().innerText()).includes(expiry + " 到期"));
  await dueList.first().click();
  await p.getByRole("heading", { name: "合同详情" }).waitFor();
  const pay = p.locator('[data-a="pay"]');
  await pay.click();
  await p.getByText("是否确定收租？").waitFor();
  await click("取消");
  assert.equal(await p.getByText("¥ 3,200.12 · 周期收租").count(), 0);
  await pay.click();
  await click("确定收租");
  await pay.waitFor({ state: "detached" });
  await p.getByText("¥ 3,200.12 · 周期收租").waitFor();
  // Once payments exist, only tenant identity fields may be edited.
  await click("编辑");
  await p.getByRole("heading", { name: "编辑合同" }).waitFor();
  assert.equal(await p.locator('dialog [name="rent"]').isDisabled(), true);
  assert.equal(await p.locator('dialog [name="start_date"]').isDisabled(), true);
  await fill("name", "收款后更正姓名");
  await click("保存修改");
  await p.getByText("收款后更正姓名", { exact: false }).first().waitFor();
  await click("编辑");
  assert.equal(await p.locator('dialog [name="name"]').inputValue(), "收款后更正姓名");
  assert.equal(await p.locator('dialog [name="rent"]').inputValue(), "3200.12");
  await click("关闭");

  // Deposit receipt is separate from the rent record, including offline.
  await click("押金");
  await checkLayout("deposits");
  await click("管理");
  await click("收取押金");
  await fill("amount","500");
  await click("确认实收押金");
  await p.context().setOffline(false);
  await idle();
  await p.reload();
  await idle();
  await due.click();
  assert.equal(await dueList.count(), 1);
  assert.match(await dueList.first().innerText(), /到期/);
  await click("关闭");
  await p.locator("#houses .unitLink").first().click();
  await p.locator("#waterAccount").waitFor();
  assert.equal(await p.locator("[name=room_no]").inputValue(),"0012");
  assert.equal(await p.locator("[name=management_phone]").inputValue(),"0755-00000000");
  assert.ok(await p.locator("#waterSecret").isHidden());
  for (const label of ["水费", "电费", "燃气"]) {
    assert.equal(
      await p.getByLabel(label + "账号").inputValue(),
      accountNo + label,
    );
    assert.equal(
      await p.getByLabel(label + "密码", { exact: true }).inputValue(),
      secret + label,
    );
  }
  await click("保存");
  await houseDialog.waitFor({ state: "hidden" });
  await idle();
  assert.deepEqual(leaks, []);
  await click("维修");
  assert.equal(await accountButton.innerText(), nickname.slice(0, 1).toUpperCase());
  await checkLayout("repairs");
  await click("添加维修");
  await checkLayout("repair form");
  await fill("item", "门锁");
  await fill("cost", "33.01");
  await click("保存");
  await p.evaluate(()=>sync());
  await idle();
  await click("首页");
  const reports = p.locator("[data-a=reports]");
  await reports.click();
  const report = p.locator("dialog[open] .reportBody");
  await checkLayout("report");
  await report.getByText("本月实收租金").waitFor();
  assert.match(await report.innerText(), /3,200\.12/);
  assert.equal(await report.locator(".reportBar").count(), 6);
  await p.locator("select[name=reportHouse]").selectOption({ index: 1 });
  await click("空置率");
  await report.getByText("0%", { exact: true }).waitFor();
  await p.locator("[data-report=repair]").click();
  assert.match(await report.innerText(), /33\.01/);
  await click("关闭");
  await click("收租");
  assert.equal(await accountButton.innerText(), nickname.slice(0, 1).toUpperCase());
  assert.equal(await pay.count(), 0);
  await click("退租");
  await click("结清并释放房源");
  await p.evaluate(()=>sync());
  await idle();
  await click("押金");
  await click("管理");
  await click("退还押金");
  await fill("amount","200");
  await click("确认退还押金");
  await p.evaluate(()=>sync());
  await idle();
  await click("押金");
  await click("管理");
  assert.match(await p.locator("dialog").innerText(),/实收押金 ¥ 500/);
  assert.match(await p.locator("dialog").innerText(),/退还押金 ¥ 200/);
  assert.match(await p.locator("dialog .bondTotal").innerText(),/¥ 300/);
  await click("关闭");
  await click("首页");
  assert.equal(await due.count(), 0);
  await reports.click();
  assert.match(await report.innerText(), /3,200\.12/);
  await click("空置率");
  await report.getByText("100%", { exact: true }).waitFor();
  await report.getByText("测试房源").waitFor();
  await p.locator("[data-report=deposit]").click();
  assert.match(await report.innerText(),/当前未退押金/);
  assert.match(await report.innerText(),/¥ 300/);
  assert.match(await report.innerText(),/¥ 500/);
  assert.match(await report.innerText(),/¥ 200/);
  await click("关闭");
  await click("空置");
  await p.getByText("测试房源", { exact: false }).first().waitFor();
  assert.equal(
    await p.evaluate(() => document.documentElement.scrollWidth),
    390,
  );
  await click("设置");
  assert.equal(await accountButton.innerText(), nickname.slice(0, 1).toUpperCase());
  assert.doesNotMatch(
    await p.locator("main").innerText(),
    /[a-f0-9]{8}-[a-f0-9]{4}-/,
  );
  await openAlarm();
  assert.equal(await enabled.isChecked(), false);
  assert.equal(await clock.inputValue(), "14:25");
  assert.equal(await rentDays.inputValue(), "custom");
  assert.equal(await p.locator("[name=rentDaysCustom]").inputValue(), "8");
  assert.ok(await p.getByRole("button", { name: "18:00" }).isDisabled());
  await click("关闭");
  // Recover the closed contract as history, not an active rental.
  await p.locator(".settingList article").filter({hasText:"回收站"})
    .getByRole("button",{name:"查看",exact:true}).click();
  await p.locator("dialog").getByRole("button",{name:"恢复",exact:true}).click();
  await p.evaluate(()=>sync());
  await idle();
  await p.reload();
  await idle();
  await click("收租");
  await p.getByText("已退租历史",{exact:true}).waitFor();
  assert.equal(await p.locator(".archivedLease").count(),1);
  assert.equal(await p.locator(".leaseCard").count(),0);
  await click("设置");
  await p.locator(".settingList article").filter({hasText:"回收站"})
    .getByRole("button",{name:"查看",exact:true}).click();
  assert.equal(await p.locator(".trashList").getByRole("button",{name:"恢复",exact:true}).count(),0);
  await click("关闭");
  await click("管理物业");
  await p.getByRole("heading", { name: "我的物业" }).waitFor();
  const panel = p.locator("dialog");
  const inPanel = (name) =>
    panel.getByRole("button", { name, exact: true }).click();
  await panel.getByText(nickname + "的房源", { exact: true }).waitFor();
  await inPanel("修改昵称 ›");
  await fill("nickname", "南巷房东");
  await inPanel("保存昵称");
  await panel.getByText("南巷房东的房源", { exact: true }).waitFor();
  assert.equal(await accountButton.innerText(), "南");
  await checkLayout("我的物业");
  const bookPair=panel.locator(".bookActions").filter({hasText:"当前"}).first();
  const pairStyles=await bookPair.locator(":scope > *").evaluateAll(items=>items.map(el=>{
    const rect=el.getBoundingClientRect(),css=getComputedStyle(el);
    return [rect.width,rect.height,rect.y,css.fontSize,css.fontWeight,css.backgroundColor,css.color];
  }));
  assert.equal(pairStyles.length,2);
  assert.deepEqual(pairStyles[0],pairStyles[1]);
  assert.equal(pairStyles[0][5],"rgb(255, 211, 94)");
  await inPanel("改名");
  await checkLayout("修改物业名称");
  await inPanel("取消");
  await inPanel("改名");
  await fill("name", "南巷公寓");
  await inPanel("保存物业名");
  await panel.getByText("南巷公寓", { exact: true }).waitFor();
  await inPanel("关闭");
  await click("修改昵称 ›");
  await fill("nickname", nickname);
  await inPanel("保存昵称");
  await p.locator("main").getByText("南巷公寓", { exact: true }).waitFor();
  await p
    .locator("main .profile")
    .getByText(nickname, { exact: true })
    .waitFor();
  await click("管理物业");
  await panel.getByText("南巷公寓", { exact: true }).waitFor();
  assert.equal(
    await p.evaluate(
      () =>
        document.querySelector("dialog").scrollWidth <=
        document.querySelector("dialog").clientWidth,
    ),
    true,
  );
  await fill("name", "二号");
  await click("创建物业");
  await p.getByRole("heading", { name: "资产总览" }).waitFor();
  await idle();
  assert.equal(await p.getByText("测试房源").count(), 0);
  await reports.click();
  await report.getByText("暂无房源").waitFor();
  await click("关闭");
  assert.equal(await accountButton.innerText(), nickname.slice(0, 1).toUpperCase());
  await click("设置");
  await p.getByText("已开启 · 09:00").waitFor();
  await click("切换账号");
  await click("使用其他账号登录");
  await p.getByRole("heading", { name: "邮箱登录" }).waitFor();
  assert.equal(await p.locator('[name="account"]').inputValue(), "");
  await click("注册新账号");
  await fill("account", "second@example.org");
  await fill("password", password);
  await verify("register", "second@example.org");
  await p.locator("[name=trust]").check();
  await click("注册并登录");
  await idle();
  assert.equal(await accountButton.innerText(), "S");

  await click("设置");
  await click("管理");
  await click("添加成员");
  assert.equal(await p.locator("select[name=preset]").inputValue(), "view");
  await fill("account", username + "@example.org");
  await p.locator("input[name=collect]").check();
  assert.equal(await p.locator("select[name=preset]").inputValue(), "custom");
  const mail = once(server, "message", { signal: AbortSignal.timeout(8000) });
  await click("发送邀请");
  const [invite] = await mail;
  assert.equal(invite.purpose, "invite");
  assert.equal(invite.address, username + "@example.org");
  await panel.getByText(/待对方确认/).waitFor();
  assert.equal(await panel.getByText("编辑权限").count(), 0);
  await click("关闭");
  async function trustedLogin(account) {
    await click("切换账号");
    await click("使用其他账号登录");
    await fill("account", account);
    await fill("password", password);
    await p.getByLabel("邮箱验证码").waitFor({ state: "hidden" });
    await click("登录");
    await idle();
    await click("设置");
  }
  await trustedLogin(username + "@example.org");
  await p.locator("header .bell span").filter({ hasText: "1" }).waitFor();
  await click("消息中心");
  await panel.getByText("房源共享邀请").waitFor();
  await click("核对邀请");
  await fill("inviteCode", invite.code.code);
  await click("确认加入");
  await panel.waitFor({ state: "hidden" });
  assert.equal(await p.locator("header .bell span").count(), 0);
  await click("管理物业");
  await panel.getByText("他人共享给我的").waitFor();
  await inPanel("退出");
  await panel.getByText("退出物业",{exact:true}).waitFor();
  await inPanel("取消");
  await inPanel("关闭");
  await click("管理");
  await click("添加成员");
  await fill("account","second@example.org");
  const reverseMail=once(server,"message",{signal:AbortSignal.timeout(8000)});
  await click("发送邀请");
  const [reverse]=await reverseMail;
  await panel.getByText(/待对方确认/).waitFor();
  await inPanel("关闭");
  await trustedLogin("second@example.org");
  await click("消息中心");
  await click("核对邀请");
  await fill("inviteCode",reverse.code.code);
  await click("确认加入");
  await panel.waitFor({state:"hidden"});
  await idle();
  await click("管理物业");
  await inPanel("退出");
  await inPanel("确认退出");
  await panel.getByText("他人共享给我的").waitFor({state:"detached"});
  await panel.getByText("我创建的").waitFor();
  assert.equal(await p.evaluate(()=>session.books.length),1);
  await inPanel("关闭");
  console.log("PASS member voluntarily leaves shared workspace");
  await click("管理");
  await p.getByText("查看 · 收租", { exact: true }).waitFor();
  await panel.getByText(nickname, { exact: true }).waitFor();
  await click("编辑权限");
  await panel.getByText(nickname, { exact: true }).waitFor();
  assert.ok(await p.locator("input[name=collect]").isChecked());
  await p.locator("select[name=preset]").selectOption("admin");
  assert.ok(await p.locator("input[name=repairs]").isDisabled());
  await p.locator("select[name=preset]").selectOption("custom");
  await p.locator("input[name=repairs]").check();
  await click("保存权限");
  await p.getByText("查看 · 维修登记", { exact: true }).waitFor();
  await click("停用");
  await p.getByText("已停用 · 查看 · 维修登记", { exact: true }).waitFor();
  await click("启用");
  await p.getByText("查看 · 维修登记", { exact: true }).waitFor();
  await inPanel("移除");
  await inPanel("取消");
  await inPanel("移除");
  await inPanel("确认移除");
  await panel.getByText("添加成员",{exact:true}).waitFor();
  assert.equal(await panel.getByText("编辑权限").count(),0);
  console.log("PASS owner removes member");
  await click("关闭");
  assert.equal(
    await p.getByText(/取消信任|已信任此设备|账本邀请|我的账本/).count(),
    0,
  );
  await click("打开");
  await panel.getByText("云数据同步").waitFor();
  assert.equal(await panel.getByText(/旧版兼容|旧版 Excel/).count(),0);
  await panel.getByRole("button",{name:"Excel",exact:true}).waitFor();
  console.log("PASS backup hides legacy export and retains current Excel");
  await click("关闭");
  await trustedLogin("second@example.org");
  const originalBook=await p.evaluate(()=>scope.workspace_id);
  await click("管理物业");
  await fill("name","second的房源");
  await inPanel("创建物业");
  await panel.getByText(/已有同名物业/).waitFor();
  await fill("name","回收测试");
  await inPanel("创建物业");
  await panel.waitFor({state:"hidden"});
  await idle();
  const tempBook=await p.evaluate(()=>scope.workspace_id);
  assert.notEqual(originalBook,tempBook);
  const switchBook=p.getByRole("button",{name:"切换物业",exact:true});
  await accountButton.click();
  assert.equal(await panel.locator("[data-a=books]").count(),0);
  await inPanel("关闭");
  await switchBook.click();
  await panel.getByText("回收测试",{exact:true}).waitFor();
  await inPanel("切换");
  await idle();
  assert.equal(await p.evaluate(()=>scope.workspace_id),originalBook);
  await switchBook.click();
  await inPanel("切换");
  await idle();
  assert.equal(await p.evaluate(()=>scope.workspace_id),tempBook);
  console.log("PASS switch properties from home icon in both directions");
  await switchBook.click();
  const temporary=panel.locator("article").filter({hasText:"回收测试"});
  await temporary.getByRole("button",{name:"删除",exact:true}).click();
  await p.evaluate(()=>{state.verifyImport=true});
  await inPanel("移入回收站");
  await panel.getByText(/仍有未同步资料/).waitFor();
  await p.evaluate(()=>{state.verifyImport=false});
  assert.equal(await p.evaluate(()=>scope.workspace_id),tempBook);
  console.log("PASS pending upload blocks archive");
  await inPanel("取消");
  await temporary.getByRole("button",{name:"删除",exact:true}).click();
  await inPanel("移入回收站");
  await panel.getByText("物业回收站",{exact:true}).waitFor();
  await idle();
  assert.equal(await p.evaluate(()=>scope.workspace_id),originalBook);
  await checkLayout("物业回收站");
  await inPanel("恢复");
  await inPanel("确认恢复");
  await temporary.getByRole("button",{name:"切换",exact:true}).waitFor();
  assert.equal(await p.evaluate(()=>session.books.length),2);
  await inPanel("关闭");
  console.log("PASS duplicate, archive active book, fallback and restore");
  // Use real dialog actions against an isolated ledger, not production data.
  const trashFixture=await p.evaluate(async()=>{
    const h={uuid:uid(),name:"待回收房源",address:"",area:"",base_rent_cents:10000,deposit_cents:10000,meter_info:"",remark:""};
    const keep={...h,uuid:uid(),name:"保留房源"};
    const t={uuid:uid(),name:"关联租客",phone:"",id_card:"",remark:""};
    const c={uuid:uid(),house_id:h.uuid,tenant_id:t.uuid,start_date:"2024-01-01",end_date:"2024-12-31",next_due_date:"2024-02-01",pay_cycle:1,rent_cents:10000,deposit_cents:10000,status:"closed"};
    const rent={uuid:uid(),contract_id:c.uuid,period_start:"2024-01-01",period_end:"2024-01-31",paid_at:"2024-01-01",amount_cents:10000,remark:""};
    const d={uuid:uid(),contract_id:c.uuid,kind:"receive",amount_cents:10000,paid_at:"2024-01-01",remark:""};
    const refund={...d,uuid:uid(),kind:"refund",paid_at:"2024-02-01"};
    const r={uuid:uid(),house_id:h.uuid,repair_date:"2024-01-01",item:"回收维修",cost_cents:1000,payer:"房东",remark:""};
    await commit([["houses",h],["houses",keep],["tenants",t],["contracts",c],["rent_records",rent],["deposit_records",d],["deposit_records",refund],["repairs",r]]);
    await save({...state,utilities:{...state.utilities,[keep.uuid]:await utilityCipher(scope,keep.uuid,{test:"保留本机加密资料的标记"},true)}});
    await sync();
    return {house:h.uuid,keep:keep.uuid,contract:c.uuid};
  });
  await idle();
  const trashHouse=()=>p.locator('[data-a="house"][data-id="'+trashFixture.house+'"]').click();
  const openTrash=async()=>{await click("设置");await p.locator(".settingList article").filter({hasText:"回收站"}).getByRole("button",{name:"查看",exact:true}).click();};
  const trashRow=()=>p.locator(".trashList article").filter({has:p.getByText("待回收房源",{exact:true})});
  await click("首页");
  await trashHouse();
  await click("删除");
  await p.getByText(/合同 1 条、租金流水 1 条、维修记录 1 条、押金流水 2 条/).waitFor();
  await click("取消");
  assert.equal(await p.evaluate(id=>state.db.houses.find(h=>h.uuid===id).is_deleted,trashFixture.house),0);
  await trashHouse();await click("删除");await click("确定");
  await idle();
  await openTrash();
  await checkLayout("trash");
  await trashRow().getByRole("button",{name:"恢复",exact:true}).click();
  await p.getByRole("heading",{name:"整体恢复资料",exact:true}).waitFor();
  await click("确认整体恢复");
  await idle();await p.reload();await idle();
  assert.equal(await p.evaluate(id=>state.db.contracts.find(c=>c.uuid===id).restored_from_trash,trashFixture.contract),true);
  await click("首页");await trashHouse();await click("删除");await click("确定");await idle();
  await openTrash();
  await trashRow().getByRole("button",{name:"删除",exact:true}).click();
  await p.getByRole("heading",{name:"永久删除",exact:true}).waitFor();
  await checkLayout("purge");
  assert.equal(await panel.locator("input").count(),0);
  assert.deepEqual(await panel.locator("button").allTextContents(),["取消","确定"]);
  await click("取消");
  assert.ok(await p.evaluate(id=>state.db.houses.some(h=>h.uuid===id&&h.is_deleted),trashFixture.house));
  await trashRow().waitFor();
  await trashRow().getByRole("button",{name:"删除",exact:true}).click();
  await click("确定");
  await idle();await p.reload();await idle();
  assert.deepEqual(await p.evaluate(async({house,keep,contract})=>({
    removed:!state.db.houses.some(r=>r.uuid===house)&&!state.db.contracts.some(r=>r.uuid===contract),
    kept:state.db.houses.some(r=>r.uuid===keep),
    utility:(await utilityCipher(scope,keep,state.utilities[keep],false)).test,tenant:state.db.tenants.some(r=>r.name==="关联租客")
  }),trashFixture),{removed:true,kept:true,utility:"保留本机加密资料的标记",tenant:true});
  await click("设置");
  // Real file chooser and upload queue, in the isolated second account.
  const countBefore = await p.evaluate(() => state.db.houses.length);
  const file = await p.evaluate(() => {
    const db = empty();
    db.houses = Array.from({length:81},(_,i)=>({
      uuid: crypto.randomUUID(), name:"批量房源"+i, address:"", area:"",
      base_rent_cents:10000, deposit_cents:0, meter_info:"", remark:"", is_deleted:0
    }));
    return encodeFile(scope, db, false, Date.now());
  });
  await click("打开");
  const chooseFile = p.waitForEvent("filechooser");
  await click("选择备份");
  assert.deepEqual(await p.locator("dialog[open] form button").allTextContents(),["导入备份文件"]);
  await click("导入备份文件");
  await (await chooseFile).setFiles({name:"qa-backup.json",mimeType:"application/json",buffer:Buffer.from(file)});
  await click("确认导入");
  await p.locator("#houses").getByText(/批量房源0$/).waitFor();
  assert.equal(await p.locator("header #status").count(),0);
  await p.evaluate(()=>sync());
  await idle();
  await p.reload();
  await idle();
  assert.equal(await p.evaluate(() => state.db.houses.length),countBefore+81);
  assert.equal(await p.evaluate(() => state.queue.length),0);
  await click("首页");
  await p.locator("#search").fill("批量房源");
  await click("空置");
  await p.evaluate(()=>window.scrollTo(0,0));
  assert.ok(await p.locator("#houses article").nth(5).evaluate(el=>el.getBoundingClientRect().bottom < document.querySelector("nav").getBoundingClientRect().top),"390x844 首屏至少显示六套普通房源");
  const refreshResponse=p.waitForResponse(r=>r.url().endsWith("/sync") && r.request().method()==="POST");
  await p.evaluate(()=>{
    const target=document.querySelector("header h1");
    for(const [type,y] of [["touchstart",40],["touchmove",132],["touchend",132]]){
      const event=new Event(type,{bubbles:true,cancelable:true});
      Object.defineProperty(event,"touches",{value:type==="touchend"?[]:[{clientX:60,clientY:y}]});
      target.dispatchEvent(event);
    }
  });
  assert.equal((await refreshResponse).status(),200);
  await idle();
  assert.equal(await p.locator("#search").inputValue(),"批量房源");
  assert.equal(await p.locator(".occupancy [aria-pressed=true]").getAttribute("aria-label"),"空置");
  await p.locator("#search").fill("");
  await click("全部");
  // Competing server writes represent a second device at the same cursor.
  await p.evaluate(async()=>{
    const [local,other]=state.db.houses;
    await commit([["houses",{...local,name:"本机合并记录"}]]);
    await post(scope.workspace_id+"/sync",{
      ...scope,cursor:state.cursor,clock:Date.now(),
      op:{...scope,op_id:uid(),changes:[["houses",{...other,name:"另一设备记录"}]]}
    });
    await sync();
  });
  await idle();
  assert.equal(await p.evaluate(()=>state.db.houses.filter(h=>["本机合并记录","另一设备记录"].includes(h.name)).length),2);
  await p.evaluate(async()=>{
    const local=state.db.houses.find(h=>h.name==="本机合并记录");
    await commit([["houses",{...local,name:"本机冲突版本"}]]);
    await post(scope.workspace_id+"/sync",{
      ...scope,cursor:state.cursor,clock:Date.now(),
      op:{...scope,op_id:uid(),changes:[["houses",{...local,name:"云端冲突版本"}]]}
    });
    await sync();
  });
  assert.equal(await p.evaluate(()=>state.queue.length),1);
  await p.locator('[data-a="resolve"]').click();
  await p.locator(".conflictPair").filter({hasText:"本机冲突版本"}).filter({hasText:"云端冲突版本"}).waitFor();
  await p.locator("[name=mode]").selectOption("cloud");
  await p.locator("[name=confirmed]").check();
  await click("确认处理");
  await idle();
  assert.ok(await p.evaluate(()=>state.db.houses.some(h=>h.name==="云端冲突版本")));
  assert.equal(await p.evaluate(()=>state.queue.length),0);
  // Verify the reset UI in its own context. Server-side email, OTP and
  // session revocation are tested without real delivery in core.test.js.
  const resetPage = await browser.newPage({viewport:{width:390,height:844}});
  const resetPayloads = [];
  await resetPage.route("**/api/reset-password-code", async route => {
    resetPayloads.push(route.request().postDataJSON());
    await route.fulfill({json:{sent:true,retry_after:60,expires_in:300}});
  });
  await resetPage.route("**/api/reset-password", async route => {
    resetPayloads.push(route.request().postDataJSON());
    await route.fulfill({json:{reset:true}});
  });
  await resetPage.goto("http://127.0.0.1:"+port);
  await resetPage.getByRole("button",{name:"忘记密码？",exact:true}).click();
  await resetPage.getByRole("heading",{name:"重置密码",exact:true}).waitFor();
  await resetPage.locator("[name=account]").fill("reset-ui@example.org");
  await resetPage.getByRole("button",{name:"发送验证码",exact:true}).click();
  await resetPage.getByText(/秒后重发/).waitFor();
  await resetPage.locator("[name=password]").fill("new-test-password");
  await resetPage.locator("[name=confirmPassword]").fill("new-test-password");
  await resetPage.locator("[name=otp]").fill("123456");
  await resetPage.getByRole("button",{name:"确认重置密码",exact:true}).click();
  await resetPage.getByRole("heading",{name:"邮箱登录",exact:true}).waitFor();
  assert.equal(resetPayloads.length,2);
  assert.equal(resetPayloads[0].password,undefined);
  assert.deepEqual(resetPayloads[1],{account:"reset-ui@example.org",password:"new-test-password",otp:"123456"});
  await resetPage.close();
  await click("设置");
  await click("切换账号");
  await click("使用其他账号登录");
  await fill("account","second@example.org");
  await fill("password","deliberately-wrong-password");
  await p.getByLabel("邮箱验证码").waitFor({state:"hidden"});
  for(let i=0;i<6;i++) {
    const response=p.waitForResponse(r=>r.url().endsWith("/api/login") && r.request().method()==="POST");
    await click("登录");
    assert.equal((await response).status(),i<5?401:429);
  }
  await p.getByText("密码尝试过于频繁，请稍后再试",{exact:true}).waitFor();
  console.log("Browser smoke passed");
} finally {
  server.kill();
  await browser.close();
}
