const encoder = new TextEncoder();
export async function hmac(key, text) {
  const secret = await crypto.subtle.importKey(
    "raw",
    key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return crypto.subtle.sign("HMAC", secret, encoder.encode(text));
}
export function validEmail(address) {
  return (
    /^[^@\s,;<>\x00-\x1f]+@[^@\s,;<>\x00-\x1f]+\.[^@\s,;<>\x00-\x1f]+$/.test(
      address,
    ) && address.length <= 150
  );
}
export function configured(env) {
  return (
    typeof env.deliver === "function" ||
    !!(env.RESEND_API_KEY && env.RESEND_FROM)
  );
}
export async function deliver(env, address, purpose, code) {
  if (typeof env.deliver === "function")
    return env.deliver(address, purpose, code);

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: "Bearer " + env.RESEND_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: env.RESEND_FROM,
      to: [address],
      ...mailContent(purpose, code),
    }),
  });
  if (!res.ok || !(await res.json()).id) throw Error("Email delivery failed");
}

export function mailContent(purpose, code) {
  const action =
    purpose === "register"
      ? "注册"
      : purpose === "migrate"
        ? "迁移邮箱"
        : "登录";
  return {
    subject: "房管家" + action + "验证码",
    text:
      "您的房管家" +
      action +
      "验证码为 " +
      code +
      "，5 分钟内有效。请勿告知他人。如非本人操作，请忽略。",
  };
}
