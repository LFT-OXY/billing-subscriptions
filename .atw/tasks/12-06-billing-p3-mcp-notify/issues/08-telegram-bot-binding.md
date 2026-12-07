# 08 — Telegram 机器人、绑定与推送

**What to build:** 管理员在管理区配置一个部署级 Telegram bot 并测试连接；用户用一次性绑定链接把自己的私聊绑上，然后像 Bark 一样按类型收到提醒推送；服务用长轮询收消息，内网部署也能用。

**Blocked by:** 07
**Status:** ready-for-agent
**Impl:** done

- [x] 管理区填写 bot token，存 `app_settings`、接口不回显、日志不记录；"测试连接"调用 `getMe` 显示 bot 用户名或失败原因。
- [x] 清空 token → 所有用户 Telegram 渠道停用、轮询停止；换成不同 bot（`getMe` 的 id 不同）→ 所有绑定作废，曾绑定的用户各收到一条"需重新绑定"提醒（只进提醒中心）；重填同一个 bot 不影响绑定。
- [x] 长轮询 `getUpdates`：配置了 token 时运行；offset 持久化，重启后不重复处理已处理的更新。
- [x] 绑定：生成 10 分钟有效、只能用一次的绑定码（满足 `A-Za-z0-9_-`、≤64 字符），链接为 `t.me/<bot 用户名>?start=<码>`；私聊 `/start <码>` 绑定成功并回复；过期或已用回复"绑定码无效或已过期"；群聊中的 `/start` 不绑定。用户可解绑，解绑后不再收到推送。
- [x] Telegram 渠道接入工单 07 的投递、类型开关、测试消息、失败与自动停用规则；HTML 模式并转义用户内容，单条 ≤4096 字符；遇 429 按 `retry_after` 等待后重试。
- [x] 出站请求只发往 Telegram API，经可注入的 `fetchImpl`；测试用假 Telegram 服务器按剧本返回 `getUpdates`（含 `/start <码>`、429）。
- [x] 用户全量导出不含 bot token 与绑定关系；恢复后 Telegram 未绑定，恢复结果提示。
- [x] UI: 管理区 / 「Telegram 机器人」未配置、已配置（显示 bot 用户名，不回显 token）、测试中、测试成功、测试失败 / 1280 与 390
- [x] UI: 设置页 / Telegram 卡片 管理员未配置 / 1280 — 显示"管理员尚未配置 Telegram 机器人"，没有可点的"绑定"按钮
- [x] UI: 设置页 / Telegram 卡片 未绑定、绑定码已生成、已绑定（显示账号名 + 解绑）、已停用、已自动停用 / 1280 与 390
