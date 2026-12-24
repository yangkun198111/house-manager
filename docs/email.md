# 邮件验证码

仅允许邮箱注册、登录和接收验证码。QQ、163、Gmail、Hotmail 以及其他正常邮箱都能作为收件地址。服务端只需要一个发件通道。

## Windows 本机发件窗口

安装 Node.js 和依赖后，在项目根目录使用 PowerShell 7 运行 `pwsh -NoProfile -File scripts/setup-mail.ps1`。输入发件地址及授权码，点击“验证并保存”。窗口会检查 SMTP 登录，验证成功再保存到受 Windows 当前用户保护的 .env.smtp.dpapi。不会发送测试邮件。下次请求验证码时自动读取。已有环境变量或 .env 中的 SMTP、Resend 配置优先。仍需配置 OTP_SECRET。

QQ、163 使用 SMTP 授权码。Gmail 使用应用密码。Hotmail 和 Outlook 使用具备 SMTP.Send 权限的 OAuth2 访问令牌，需要在过期后更新。不要提交授权码或使用邮箱网页登录密码。

## 本机设置

1. 安装 Node.js 24 和 npm，在项目根目录执行 `npm ci`。如果项目里还没有 .env，复制 .env.example 为 .env。不要覆盖已有配置。
2. 将 `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` 的本机输出填入 OTP_SECRET。保持密钥稳定，切勿提交或发送给他人。
3. 任选一种发信方式。修改配置后重启 `node scripts/server.js`。没有发信通道时不会跳过验证，也不会在日志和页面输出验证码。

| 发信通道 | 配置 |
| --- | --- |
| Resend | RESEND_API_KEY 和已验证域名下的 RESEND_FROM |
| 本机 SMTP | SMTP_USER 填发件地址，SMTP_PASS 填邮箱服务商颁发的授权码或应用密码。可用 SMTP_ACCESS_TOKEN 提供 OAuth2 访问令牌，过期需另行更新。 |

本机优先使用已配置的 SMTP。QQ、163、Gmail 默认使用加密端口 465，Hotmail 和 Outlook 默认使用 STARTTLS 587。可通过 SMTP_HOST、SMTP_PORT 覆盖。请按服务商要求开启 SMTP 或 OAuth2，不使用网页登录密码。授权码只放本机 .env。收件人无需向房管家提供邮箱密码。

## Workers

新库依次执行 001.sql、002.sql、003.sql、004.sql、005.sql，旧库先备份再按顺序补齐未执行的迁移。配置 DB、OTP_SECRET、RESEND_API_KEY 和 RESEND_FROM。敏感项使用 Workers Secrets。定时任务会清理超过 24 小时的验证码记录。SMTP 适配器只在本机 Node 服务加载。不要将后端凭证放进前端或移动端。

## 验证行为

登录、注册和新增成员均使用邮箱。邀请码与邮箱验证码分开校验。刷新既有会话和已信任设备的密码登录不重复发信。邀请邮件使用相同发件服务，详见[设备授权与账本邀请](release-notes/005-invitations.md)。

旧手机号账号可在退出登录后打开[本机邮箱迁移页](http://127.0.0.1:4173/#migrate-email)，填写原账号、原密码和未注册的邮箱，已绑定过邮箱的账号必须使用原绑定地址。验证邮件后更新原账号并注销旧会话，保留账本、成员关系和数据。迁移不签发会话，需重新使用邮箱登录。发信间隔未满 60 秒时请等倒计时结束。

验证码 6 位且 5 分钟有效，按账号、用途和邮箱隔离。每邮箱 60 秒内限一次、24 小时限 10 次，每来源 IP 每小时限 30 次。发送尝试计入额度。新邮件被服务商接受后旧码失效，尝试错误 5 次失效。成功验证后即消费，若随后建账失败需重新申请。服务商接受邮件不代表已到达收件箱。生产环境上线前还需对密码尝试设置边缘限流，并对真实收件地址做投递验收。
