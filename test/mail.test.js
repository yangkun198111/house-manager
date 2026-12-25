import test from "node:test";
import assert from "node:assert/strict";
import { settingsFor } from "../scripts/windows-mail.js";
import { smtpOptions } from "../scripts/smtp.js";
test("Windows 发件设置仅连接四类已知服务商", () => {
  for (const [domain, host] of [
    ["qq.com", "smtp.qq.com"],
    ["163.com", "smtp.163.com"],
    ["gmail.com", "smtp.gmail.com"],
    ["hotmail.com", "smtp-mail.outlook.com"],
    ["outlook.com", "smtp-mail.outlook.com"],
  ]) {
    const config = smtpOptions(settingsFor("test@" + domain, "dummy"));
    assert.equal(config.host, host);
    assert.equal(
      config.auth.type === "OAuth2",
      host === "smtp-mail.outlook.com",
    );
  }
  assert.throws(() => settingsFor("x@example.org", "test"));
  assert.throws(() => settingsFor("x@qq.com", ""));
});
