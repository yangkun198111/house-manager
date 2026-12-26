# 房管家 House Manager

面向个人房东的离线优先租赁管理工具。当前为 2.0.0-alpha.1 开发版，请使用测试数据。浏览器、本机模拟 API 和 SQLite 可独立运行。原生客户端需先配置 HTTPS API。

## 本机运行

安装 Node.js 24，先按[邮件验证码说明](docs/email.md)配置发件服务与 OTP_SECRET。使用本机 SMTP 时先执行 `npm ci`。在仓库根目录启动服务。

```sh
node scripts/server.js
```

打开 [本机首页](http://127.0.0.1:4173/)，注册测试邮箱和至少 8 位密码。默认数据库为根目录的 `local.db`。设置环境变量 `DB_FILE=:memory:` 可运行一次性测试服务。服务仅监听回环地址。`REGISTRATION_CODE` 非空时启用注册码。本机服务读取 .env 与进程环境变量。仅支持邮箱注册与登录，新设备首次需密码和邮箱验证码。[信任设备后再次登录只需密码，新增成员须由受邀人确认](docs/release-notes/005-invitations.md)。旧账号请查看[迁移说明](docs/email.md)。

点击右上角用户名可修改昵称或切换登录账号。点击铃铛进入消息中心，处理房源共享邀请。铃铛角标只统计待确认邀请，首页有提醒时仅显示一行「到期通知」。点开可分组查看默认近 3 天应收租金、近 60 天到期合同及逾期事项，点选记录进入合同详情。设置中的「我的物业」按「我创建的」和「他人共享给我的」区分。每处物业单独管理房源、合同、收支和成员。默认物业显示为「昵称或用户名的房源」，自定义名称独立保留。所有者可修改分组名，留空保存恢复默认名称。

首页资产看板的「数据统计」可按当前物业全部房源或单套房源查看租金、空置率和维修。租金按实收入账日期汇总，包含退租尾款，不计押金。维修按维修日期汇总并区分承担方。押金在收租页的「押金管理」独立登记实收、退还和余额，支持分次登记及历史补录；合同约定押金不会自动记为实收。金额统计截至本地当天，提供本月、今年、全部累计及近六个月趋势。当前空置率等于未关联有效在租合同的房源数除以总房源数，空物业显示横线。所有统计排除回收站记录。

在「设置 → 闹钟 → 设置」选择时间及租金、合同各自的提前天数。默认开启，时间为本地 09:00。可点选常用时间或自行选择时分。租金与合同可分别选择预设天数，或自定义提前 0–365 天，0 表示当天。设置仅保存在本机当前账号的当前物业。关闭定时提醒不隐藏首页到期通知。网页版仅在页面可见且没有其他弹窗时显示应用内提醒，手机端使用系统通知，需授予相应权限。

房源详情的水电煤栏支持按房源选择收起、仅账号或账号和密码。切换展示方式不会清空内容。密码默认隐藏，清空账号和密码再保存可删除对应记录。表号和读数随房源同步，请勿在这些字段及备注中填写密码。

水电煤凭据仅在当前设备的当前账号和账本分区内加密保存，不参与同步、导出或自动备份。浏览器通过 IndexedDB 保存不可导出的密钥，原生端通过 Android Keystore 保护的存储或 iOS Keychain 保存密钥。清除站点数据、卸载或移除分区后可能无法恢复。请另行妥善保管，勿在公共设备保存。已登录且有房源编辑权限的使用者可点击显示密码。

建议依次试用新增房源、签约、断网收租、联网同步、记录维修、退租以及切换物业。浏览器以 localStorage 保存会话和分区，适合单标签开发验证。请勿在公共设备保存真实租客信息。共享 UI 要求现代浏览器或已更新的 System WebView。

## 检查

```sh
node scripts/build.js
node --check dist/app.js
node --test
```

浏览器回归需要本地 Chrome 和 Playwright。运行 `node scripts/browser.mjs`，该脚本自动创建隔离的内存数据库与模拟发件通道。CI 另检查 Workers 类型、打包和 iOS 模拟器编译。详见 [.github/workflows](.github/workflows)。

## 目录与交付

- [领域计算](packages/domain/index.js) 处理分、日期、状态和关联约束。
- [端口](packages/contracts/ports.ts)、[文件格式](packages/contracts/index.js) 和 [迁移](packages/contracts/001.sql) 定义数据边界。
- [共享 SPA](packages/shared-ui) 由 `node scripts/build.js` 生成到 dist。Web 预览与原生包使用相同产物。
- [Workers](apps/workers/index.js) 导出 fetch 和 scheduled。将入口打包为 ESM，创建空 D1 数据库，依次执行 001.sql、002.sql、003.sql、004.sql、005.sql、006.sql、007.sql 并配置邮件服务，绑定名为 DB，并设置每日定时触发器。Web 前后端分域时将 APP_ORIGIN 限定为前端源，原生构建时提供 API_ORIGIN，如 `https://api.example.org`。参考 [D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/) 和 [Web Crypto](https://developers.cloudflare.com/workers/runtime-apis/web-crypto/)。仓库未绑定真实云账户。
- [Android](apps/android) 需 JDK 17、Gradle 8.11.1、SDK 35。先设置 API_ORIGIN 并生成 dist，再执行 `gradle -p apps/android assembleDebug`。APK 位于 apps/android/app/build/outputs/apk/debug。安装后到设置自检通知与精确闹钟权限。
- [iOS](apps/ios) 需 macOS、Xcode 与 XcodeGen。生成 dist 后进入 apps/ios 执行 `xcodegen generate`，打开 HouseManager.xcodeproj，设置团队与签名并构建。首次在设置自检时申请通知权限。
- 阅读 [架构、边界与验收](docs/architecture.md) 和 [迁移与发布说明](docs/release-notes/v2.0.0-alpha.1.md) 后再准备生产发布。

生产发布前请查看[运维监控与恢复演练](docs/production-ops.md)，先备份并迁移数据库，再更新 Workers 与 APK。
