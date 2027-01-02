import { execFile } from "node:child_process";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { smtpOptions, smtpDelivery } from "./smtp.js";
import { validEmail } from "../apps/workers/delivery.js";

const file = ".env.smtp.dpapi";
const powershell = join(
  process.env.SystemRoot || "C:\\Windows",
  "System32",
  "WindowsPowerShell",
  "v1.0",
  "powershell.exe",
);
function dpapi(input, protect) {
  const method = protect ? "Protect" : "Unprotect";
  const script = `
 $ErrorActionPreference="Stop"
 Add-Type -AssemblyName System.Security
 $bytes=[Convert]::FromBase64String([Console]::ReadLine())
 $result=[System.Security.Cryptography.ProtectedData]::${method}($bytes,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser)
 [Console]::Write([Convert]::ToBase64String($result))`;
  return new Promise((resolve, reject) => {
    const child = execFile(
      powershell,
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { windowsHide: true, timeout: 15000 },
      (err, out) => {
        if (err || !out)
          return reject(Error("Windows credentials unavailable"));
        resolve(Buffer.from(out, "base64"));
      },
    );
    child.stdin.on("error", () => reject(Error("Credential input failed")));
    child.stdin.end(input.toString("base64") + "\n");
  });
}
export function settingsFor(user, secret) {
  const SMTP_USER = user.trim().toLowerCase();
  if (!validEmail(SMTP_USER) || !secret.trim())
    throw Error("Invalid credentials");
  const settings = { SMTP_USER };
  if (/@(hotmail|outlook)\.com$/.test(SMTP_USER))
    settings.SMTP_ACCESS_TOKEN = secret.trim();
  else settings.SMTP_PASS = secret.replace(/\s/g, "");
  smtpOptions(settings);
  return settings;
}
export async function loadLocalSender() {
  let previous, deliver;
  return async function () {
    let ciphertext;
    try {
      ciphertext = await readFile(file);
    } catch (e) {
      if (e.code === "ENOENT") return;
      throw e;
    }
    if (previous?.equals(ciphertext)) return deliver;
    const [user, secret] = JSON.parse(
      (await dpapi(ciphertext, false)).toString("utf8"),
    );
    deliver = await smtpDelivery(settingsFor(user, secret));
    previous = ciphertext;
    return deliver;
  };
}
async function setup() {
  if (process.argv[2] === "--self-test") {
    const data = Buffer.from(crypto.randomUUID());
    const encrypted = await dpapi(data, true);
    if (encrypted.equals(data) || !(await dpapi(encrypted, false)).equals(data))
      throw Error();
    return;
  }
  let raw = "";
  process.stdin.setEncoding("utf8");
  for await (const part of process.stdin) raw += part;
  const { user, secret } = JSON.parse(raw);
  const settings = settingsFor(user, secret);
  const { default: nodemailer } = await import("nodemailer");
  const transport = nodemailer.createTransport(smtpOptions(settings));
  try {
    await transport.verify();
  } finally {
    transport.close();
  }
  const ciphertext = await dpapi(
    Buffer.from(JSON.stringify([user, secret])),
    true,
  );
  const tmp = file + "." + crypto.randomUUID();
  await writeFile(tmp, ciphertext, { flag: "wx", mode: 0o600 });
  await rename(tmp, file);
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  setup().catch((e) => {
    process.exitCode = e.code === "EAUTH" ? 2 : 1;
  });
}
