import { createServer } from "node:http";
import { Readable } from "node:stream";
import { readFile } from "node:fs/promises";
import { database } from "./database.js";
import worker from "../apps/workers/index.js";
import "./build.js";
import { smtpDelivery } from "./smtp.js";
import { existsSync } from "node:fs";
if (existsSync(".env") && process.env.HM_BROWSER_TEST !== "1")
  process.loadEnvFile(".env");
const DB = database(process.env.DB_FILE || "local.db");
const env = { DB };
for (const key of [
  "OTP_SECRET",
  "UTILITY_KEY",
  "REGISTRATION_CODE",
  "RESEND_API_KEY",
  "RESEND_FROM",
])
  env[key] = process.env[key];
// The browser regression suite runs in a child process with an isolated memory database.
if (
  process.env.DB_FILE === ":memory:" &&
  process.send &&
  process.env.HM_BROWSER_TEST === "1"
) {
  env.OTP_SECRET = crypto.randomUUID();
  env.UTILITY_KEY = crypto.randomUUID();
  env.deliver = async (address, purpose, code) =>
    process.send({ address, purpose, code });
} else if (
  process.env.SMTP_USER &&
  (process.env.SMTP_PASS || process.env.SMTP_ACCESS_TOKEN)
) {
  env.deliver = await smtpDelivery(process.env);
}
const localSender =
  process.platform === "win32" && !env.deliver && !env.RESEND_API_KEY
    ? await (await import("./windows-mail.js")).loadLocalSender()
    : null;
const purge = () => worker.scheduled(null, { DB }).catch(console.error);
await purge();
setInterval(purge, 86400000).unref();
const port = Number(process.env.PORT || 4173);
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname.startsWith("/api/")) {
      let context = env;
      if (
        localSender &&
        (["/api/send-code", "/api/migrate-email-code", "/api/reset-password-code"].includes(url.pathname) ||
          url.pathname.endsWith("/members"))
      ) {
        try {
          context = { ...env, deliver: await localSender() };
        } catch {
          if (!url.pathname.endsWith("/members")) {
            res.writeHead(503, {
              "Content-Type": "application/json; charset=utf-8",
            });
            res.end(
              JSON.stringify({ error: "发件凭据不可用，请重新配置发件邮箱" }),
            );
            return;
          }
        }
      }
      const r = await worker.fetch(
        new Request(url, {
          method: req.method,
          headers: { ...req.headers, "cf-connecting-ip": "127.0.0.1" },
          ...(req.method === "POST"
            ? { body: Readable.toWeb(req), duplex: "half" }
            : {}),
        }),
        context,
      );
      res.writeHead(r.status, Object.fromEntries(r.headers));
      res.end(await r.text());
      return;
    }
    const name = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    const mime = {
      "index.html": "text/html",
      "app.js": "text/javascript",
      "style.css": "text/css",
      "sw.js": "text/javascript",
    };
    if (!Object.hasOwn(mime, name)) throw Error();
    res.setHeader("Content-Type", mime[name] + "; charset=utf-8");
    res.end(await readFile("dist/" + name));
  } catch {
    res.writeHead(404);
    res.end();
  }
}).listen(port, "127.0.0.1", () => console.log("http://127.0.0.1:" + port));
