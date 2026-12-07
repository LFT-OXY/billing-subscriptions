# 目录结构（后端）

> 服务端代码怎么分层。来源：P1 实现（任务 12-06-billing-p1-core）。

## 分层

```
server/
├── domain/      # 业务规则纯函数：不碰数据库、不读时钟（今天由参数传入）
│   ├── cycle.ts      周期与锚定日（nextDue / firstDueFrom / duesBetween / perMonthFactor / expectedFor）
│   ├── periods.ts    一期扣费的派生状态、金额误差、匹配窗口、关键词命中；交易能否对上某期的唯一判定 fitsPeriod
│   ├── drafts.ts     阻止确认的问题、疑似重复、退款与原支出
│   ├── classify.ts   导入行分类（跳过：交易关闭 / 非消费流水；支出 / 收入 / 退款；需人工处理）
│   ├── stats.ts      统计口径：按月汇总 summarizeByMonth、趋势合计 trendTotals、两级分类汇总 summarizeByCategory
│   ├── sub-cost.ts   订阅成本折算（统计页）
│   └── types.ts
├── parsers/     # 账单解析器：文件字节 → StandardRow[]（纯函数，自动识别格式）
├── services/    # 持久化与编排
│   ├── ledger.ts        LedgerService：一个账本内的全部业务操作
│   ├── accounts-admin.ts  账号、邀请、个人设置、应用设置
│   ├── imports.ts       原始文件保存 / 解析 / 重新解析 / 撤销时删文件
│   ├── backup.ts  fx.ts  fx-fetch.ts  files.ts  seed.ts  users.ts  errors.ts  messages.ts
├── auth/        # 密码（scrypt）、会话、TOTP、登录限流
├── http/app.ts  # Hono 路由；只做参数整理、鉴权与错误映射，规则一律在 services / domain
├── jobs/scheduler.ts  # 进程内定时任务
├── db/          # schema.ts、迁移、openDatabase
├── config.ts  logger.ts  index.ts
shared/          # 前后端共用：money.ts、dates.ts、notify.ts（推送重试延迟与次数、自动停用次数）、subscription.ts（订阅「到期自动记一笔」「提前几天提醒」的生效默认值 `SUB_DEFAULTS`）、settings.ts、i18n/zh-CN*.ts
```

## 约定

- **新规则先写进 `server/domain` 的纯函数并测试**，`LedgerService` 只负责读写与调用它们。原型逻辑模块（父任务 `references/prototype/src/billing-logic.prototype.js`）是规则来源；6 个演练场景在 `tests/scenarios.test.ts`。
- **每个修改操作在一个事务里完成，结束前调用 `settle()`**（生成扣费期、打开「到期自动记一笔」的订阅到期自动记账）。新增会影响订阅期的写操作时照做。
- **账本作用域**：`LedgerService` 由 `{ ledgerId, userId, today }` 构造；所有查询带 `eq(<table>.ledgerId, this.ledgerId)`，包括按 id 批量取（`inArray` 也要加账本条件）。
- **HTTP 层不写业务规则**：路由只解析请求、调 service、把 `Result` 或错误转成响应。

## 已知取舍

- `LedgerService`（约 1300 行）把账本核心、草稿、导入、订阅、统计、提醒、导出放在一个类里：P1 先保证事务边界简单。拆分时按 PRD 的模块边界拆成同一事务里协作的几个服务，不要改动对外方法签名（测试以它为接缝）。
