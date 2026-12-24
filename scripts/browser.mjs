import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch({
  channel: process.env.BROWSER || "chrome",
  headless: true,
});
try {
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  p.setDefaultTimeout(4000);
  p.on("pageerror", (e) => console.error(e));
  const click = (t) =>
    p.getByRole("button", { name: t, exact: true }).first().click();
  const fill = (k, v) => p.locator("[name=" + k + "]").fill(v);
  const idle = () =>
    p
      .locator("#status")
      .getByText("已同步")
      .or(p.getByText("已同步", { exact: true }))
      .first()
      .waitFor();
  await p.goto(process.env.URL || "http://127.0.0.1:4173");
  await click("注册新账号");
  const username = "owner" + Date.now();
  await fill("account", username + "@example.org");
  await fill("password", crypto.randomUUID());
  await click("注册并建账");
  await idle();
  assert.ok((await p.locator("header").innerText()).includes(username));
  await p.context().setOffline(true);
  await click("＋ 新增房源");
  await fill("name", "测试房源");
  await fill("base", "3200.12");
  await click("保存");
  await click("签约");
  await fill("name", "示例租客");
  await click("保存");
  await click("合同");
  const pay = p.locator('[data-a="pay"]');
  await pay.click();
  await p.getByText("是否确定收租？").waitFor();
  await click("取消");
  assert.equal(await p.getByText("¥ 3,200.12 · 周期收租").count(), 0);
  await pay.click();
  await click("确定收租");
  await pay.waitFor({ state: "detached" });
  await p.getByText("¥ 3,200.12 · 周期收租").waitFor();
  await p.context().setOffline(false);
  await idle();
  await p.reload();
  await idle();
  await click("维修");
  await click("添加维修");
  await fill("item", "门锁");
  await fill("cost", "33.01");
  await click("保存");
  await click("待同步 1");
  await idle();
  await click("收租");
  assert.equal(await pay.count(), 0);
  await click("退租");
  await click("结清并释放房源");
  await click("待同步 1");
  await idle();
  await click("首页");
  await click("空置");
  await p.getByText("测试房源", { exact: false }).first().waitFor();
  assert.equal(
    await p.evaluate(() => document.documentElement.scrollWidth),
    390,
  );
  await click("设置");
  await click("切换");
  await fill("name", "二号");
  await click("创建账本");
  await idle();
  assert.equal(await p.getByText("测试房源").count(), 0);
  console.log("Browser smoke passed");
} finally {
  await browser.close();
}
