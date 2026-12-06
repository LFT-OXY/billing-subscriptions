# 质量规范（后端）

## Rule Table

| Rule | Enforced by | Where | Source | Expires |
|------|-------------|-------|--------|---------|
| 业务规则以原型逻辑模块为准，6 个演练场景结果与原型一致 | test | `tests/scenarios.test.ts` | 12-06-billing-p1-core | — |
| 用户 A 的任何接口拿不到用户 B 的数据；管理员接口只有账号字段 | test | `tests/http.test.ts`「用户隔离」 | 12-06-billing-p1-core | — |
| 修改接口必须带版本号，版本不符 409 | test | `tests/http.test.ts`「乐观并发」「修改接口必须带版本号」 | 评审发现（P1） | — |
| 修改接口必须带版本号的范围包括作用于带版本号记录的动作接口（改订阅状态：不续费、退订、恢复；按实际扣费更新价格）：缺版本号 422、版本不符 409 且记录不变；扣费期、提醒这类没有版本号的记录上的动作（跳过、关联、标已读等）不要求 | test | `tests/http.test.ts`「订阅的动作接口用旧版本号返回 409，订阅不变」「订阅的动作接口必须带版本号，用当前版本号照常可用」 | 跨模型复查（P1） | — |
| 修改只接受白名单字段 | test | `tests/review-fixes.test.ts`「数据隔离」 | 评审发现（P1） | — |
| 恢复数据拒绝指向文件外的 UUID 与不合法设置 | test | `tests/review-fixes.test.ts` | 评审发现（P1） | — |
| 恢复数据逐行校验字段取值（金额整数、币种与 kind/状态取值、日期合法），不合法整份拒绝不写入；只改写引用字段，指向已删除记录的可空引用恢复为空 | test | `tests/review-fixes.test.ts`「备份恢复：自己导出的文件一定能恢复，恢复时逐行校验」 | 评审复核遗留（P1） | — |
| 删除数据目录文件前解析符号链接、限定 imports/ 与 backups/ | test | `tests/review-fixes.test.ts`「数据目录文件删除」 | 评审发现（P1） | — |
| 删除数据目录文件前检查文件属主 | Docs only | 本行（未实现） | 评审复核遗留（P1） | — |
| 登录限流按 IP 与用户名，代理后按 X-Forwarded-For；不读其他客户端可伪造的头 | test | `tests/http.test.ts`「连续登录失败」「同一 IP 换着用户名」 | 评审发现（P1） | — |
| 汇率请求只含币种与日期，不含账本数据 | test | `tests/jobs.test.ts`「汇率拉取」 | 12-06-billing-p1-core | — |
| 所有 `/api` 请求体先限 64 KB，超出 413；导入与恢复按路径豁免（`server/http/app.ts` 的 `except` 名单），新增大上传接口必须加进豁免名单；登录先判 IP 限流再读请求体 | test | `tests/http.test.ts`「请求体大小上限」 | 跨模型复查（P1）工单 07 | — |
| 需要换算却没有汇率时不记 0：自动记账推迟、确认草稿拒绝并说明缺哪种币种、金额变化不写；定时任务先拉汇率再核对 | test | `tests/review-fixes.test.ts`「没有汇率时不记 0 元」、`tests/jobs.test.ts`「同一轮里先拉汇率」 | 跨模型复查（P1）工单 02 | — |
| 返回 `ok:false` 的拒绝不回滚事务：会被拒绝的检查放在任何写入之前 | test | `tests/review-fixes.test.ts`「缺汇率被拒绝的确认不留下任何写入」「批量确认里缺汇率的一条只留在草稿箱」 | 整任务审查（P1 修复） | — |
| 新增引用列或日期列时同步 `REF_KEYS`/`DATE_COLUMNS` | Docs only | `database-guidelines.md`「恢复导出数据」 | 整任务审查判断项（P1 修复） | — |
| 「交易能否对上某期扣费」（支出、同一扣款账户、在匹配窗口内、命中关键词）只由 `fitsPeriod()` 判定；自动匹配、重新核对等调用方不再自己拼条件 | test | `server/domain/periods.test.ts`「一笔交易能否对上某期扣费」 | 工单 14（P1 验收） | — |
| 不写空 catch | script | `floor_guard.py`（评审时） | 评审发现（P1） | — |
| 日志不记录密码、令牌与账本内容 | Docs only | `logging-guidelines.md` | PRD「接口与安全」 | — |
