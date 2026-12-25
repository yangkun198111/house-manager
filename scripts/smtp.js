import { mailContent } from "../apps/workers/delivery.js";
export function smtpOptions(env) {
  const domain = env.SMTP_USER.split("@").at(-1).toLowerCase();
  const defaults = new Map([
    ["qq.com", "smtp.qq.com"],
    ["163.com", "smtp.163.com"],
    ["gmail.com", "smtp.gmail.com"],
    ["hotmail.com", "smtp-mail.outlook.com"],
    ["outlook.com", "smtp-mail.outlook.com"],
  ]);
  const host = env.SMTP_HOST || defaults.get(domain);
  const port = Number(
    env.SMTP_PORT || (host === "smtp-mail.outlook.com" ? 587 : 465),
  );
  if (!host || ![465, 587].includes(port))
    throw Error("请检查 SMTP_HOST 和 SMTP_PORT");
  const user = env.SMTP_USER;
  const auth = env.SMTP_ACCESS_TOKEN
    ? { type: "OAuth2", user, accessToken: env.SMTP_ACCESS_TOKEN }
    : { user, pass: env.SMTP_PASS };
  return {
    host,
    port,
    secure: port === 465,
    requireTLS: true,
    auth,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
    disableFileAccess: true,
    disableUrlAccess: true,
  };
}
export async function smtpDelivery(settings) {
  const { default: nodemailer } = await import("nodemailer");
  const mail = nodemailer.createTransport(smtpOptions(settings));
  return async (address, purpose, code) => {
    const result = await mail.sendMail({
      from: settings.SMTP_USER,
      to: address,
      ...mailContent(purpose, code),
    });
    if (!result.accepted.length) throw Error("SMTP rejected email");
  };
}
