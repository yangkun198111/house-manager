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
  if (purpose === "invite")
    return {
      subject: "房管家 · 房源共享邀请",
      text: `${code.inviter} 邀请你加入房管家的物业。\n拟授予权限：${code.permissions}\n邀请确认码：${code.code}（7 天内有效）\n请用收件邮箱注册或登录房管家，点击右上角铃铛，进入「消息中心」核对物业和权限，输入此码并确认加入。此码不能用于登录或注册，请勿转发。如不认识邀请人，请忽略，本次邀请不会自动绑定。`,
    };
  const action =
    purpose === "register"
      ? "注册"
      : purpose === "migrate"
        ? "迁移邮箱"
        : purpose === "reset" ? "重置密码" : "登录";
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
