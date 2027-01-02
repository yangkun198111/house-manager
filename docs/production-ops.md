# 生产运维与恢复
- /api/health 是不登录、不读取用户行的就绪探针：检查 D1 所需表是否存在，只返回 ok 和 HTTP 200/503。它不发送邮件，也不保证外部邮箱已经能投递。
- API 错误（5xx）、频率限制（429）产生脱敏结构化事件：随机 request_id、路由类别、HTTP 状态、耗时。设置 LOG_LEVEL=info 可增加普通请求日志。不要记录 URL 里的账本 ID、请求体、邮箱、令牌、密码或验证码。
- Cloudflare Worker 部署后在 Observability 中启用日志。以 5xx、503 健康检查失败和清理任务失败为异常信号；GitHub Actions 的 Production API health monitor 在迁移分支推送时进行就绪探测，合并到默认分支后每半小时运行；失败在 Actions 中可见；开启所需的账号通知。真机安装工作流在安装前必须通过云端健康检查，只采集版本、前台及崩溃数量等脱敏证据，不采集私人数据页面截图。
- 本机 SQLite 脱敏演练：node scripts/recovery.mjs backup local.db new-backup.sqlite，再运行 node scripts/recovery.mjs restore new-backup.sqlite restored.sqlite。源文件不修改，目标必须不存在；执行完整性和外键检查。数据库备份含真实业务和账号数据，必须按私密敏感文件管理，禁止上传公开仓库。
- 生产 D1：部署 006.sql、007.sql 等迁移前，先取得生产数据库当前 Time Travel bookmark，保留旧 Worker 版本，并记录迁移编号。SQLite 演练不等于线上 D1 恢复演练。
- 官方 D1 文档：https://developers.cloudflare.com/d1/reference/time-travel/ 。线上 Time Travel 还原是原地重写，会丢失目标时刻之后的写入。不要用真实账本演练；确认必要性、冻结写入、记录当前 bookmark、在隔离测试库先验证恢复，只有明确授权才恢复生产。迁移后验证 /api/health、模拟测试账号、权限及同步，失败优先回滚 Worker 版本（新增表不需要立刻删除）。
