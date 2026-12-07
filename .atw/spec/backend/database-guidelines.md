# 数据库约定

## Design Decision: SQLite 驱动用 better-sqlite3

**背景**：PRD 要求在地基阶段定下 better-sqlite3 还是 node:sqlite（2026-12-06 核实）。

**核实结果**：已安装的 `drizzle-orm@0.45.4` 只带 `better-sqlite3` 驱动，没有 `node-sqlite`（`ls node_modules/drizzle-orm` 只有 better-sqlite3 / bun-sqlite / sqlite-core 等）；Drizzle 文档里的 node:sqlite 驱动是异步接口。

**决定**：用 better-sqlite3。理由：同步事务（`db.transaction(fn)` 可嵌套为 savepoint），多步记账操作的原子性最简单；预编译二进制覆盖 linux x64/arm64，Docker 构建无需编译工具。pnpm 需在 `pnpm-workspace.yaml` 的 `allowBuilds` 放行 `better-sqlite3`。

## 约定（都有测试或类型兜底）

| 约定 | 说明 | 兜底 |
|---|---|---|
| 金额是整数最小单位 + 币种 | 人民币、美元为分，日元为 1 日元；汇率用 `real`，折算只在 `shared/money.ts` 的 `convertToBase`（外币→人民币）与 `convertFromBase`（人民币→外币）里做并四舍五入；查不到汇率时服务层 `convertBetween` 返回 `{ missing: 币种 }`，调用方推迟或拒绝，绝不按 0 记账 | 领域测试、`tests/ledger.test.ts` 外币用例 |
| 每张账本数据表都有 `ledger_id` | 外键级联删除；查询一律带账本条件 | `tests/http.test.ts`「A 的数据 B 拿不到」 |
| 可改记录带 `version` | 每次修改 +1；HTTP 的 PUT /accounts、/transactions、/subscriptions 与 DELETE /transactions 必须带版本号，不符返回 409 | `tests/http.test.ts`「乐观并发」「修改接口必须带版本号」 |
| 修改只接受白名单字段 | `updateAccount` / `editTransaction` / `updateSubscription` 逐字段复制，绝不 `set({ ...changes })` | `tests/review-fixes.test.ts`「修改账户时忽略账本归属」 |
| 派生状态不落库 | 期只存「已排期 / 已记账 / 已跳过 / 试用」；「未到期 / 今天扣费 / 已到期」等显示状态实时由 `periodStatus()` 按日期算 | `server/domain/periods.test.ts` |
| 日期 `YYYY-MM-DD` 文本、时间戳 ISO 文本、JSON 列存文本 | 「今天」按用户时区由 `todayIn(tz)` 得出 | — |

## 迁移

- 改 `server/db/schema.ts` 后运行 `pnpm db:generate`，提交 `server/db/migrations/` 下生成的 SQL 与 meta。
- 服务启动时 `openDatabase()` 自动执行迁移；构建脚本把迁移目录复制到 `dist-server/server/db/migrations`。
- 已推送（`origin` 上有）或已部署的迁移文件不再修改，改动另写新迁移：迁移器只按 `_journal.json` 的时间戳判断是否执行过，不校验文件内容，跑过的库不会重跑改过的文件。未推送的迁移可以原地改（12-07 工单 03 改 `0010` 前已核对 `origin/main` 不含它）。
- 迁移在事务里执行，迁移文件里的 `PRAGMA foreign_keys=OFF` 不生效；drizzle 用「建新表 → 拷数据 → 删旧表」重建父表时，`ON DELETE CASCADE` 的子表行会被级联删掉。重建前把要保留的子表行（只取存活父行的）暂存到临时表，重建后放回并删掉临时表；迁移测试断言子表行还在、临时表已不存在。范例 `server/db/migrations/0010_three_tx_kinds.sql:7`–`:47`、`tests/migrations.test.ts:114`。
- 删列 / 删表的迁移要有迁移测试：在上一版结构的库上执行迁移，用 `PRAGMA table_info(<表>)` 断言实际列——drizzle 查询只读 schema 里的列，迁移漏掉某条 `DROP` 时经 `listAccounts` 之类的查询照样通过。「只接受保留字段」的测试同理：drizzle 插入会静默丢掉多余字段，`not.toHaveProperty` 永远通过，要断言返回对象的完整键集合。范例 `tests/migrations.test.ts:39`、`tests/ledger.test.ts`（`SOURCE_KEYS`）。

> **注意**：`merchant_merges`（商户合并记录，工单 07）把撤销所需的数据存成 JSON 快照（被并入商户原始行、原别名、原规则、被迁移交易与草稿 ID、新加别名 ID），不进全量导出（导出 / 恢复说明写明「合并历史不随导出迁移」），`keep_id` 不加外键（保留商户之后可能被删或被并入，撤销时由 `mergeKeepGone` 拒绝）。快照里的 ID 不在 `REF_KEYS` 管辖内，所以凡是会让快照里的引用失效的操作都要同步改写快照：目前是 `deleteCategory`（有目标改指、无目标清空默认分类并丢规则，`server/services/ledger.ts:316`）。给快照新增引用字段，或新增会删 / 改分类、商户的操作时，要同步检查这里。行为由 `tests/merchant-merge.test.ts:247`、`:305` 兜底。

> **注意**：`ai_catalog_ops`（AI 经 MCP 直接改分类与商户的幂等记录，工单 12-07 #09）把第一次返回的对象（含分类、商户 id）存成 JSON，不随之后在网页上删除分类或商户同步改写：同键重试可能返回已删的 id，已知并接受——AI 拿这个 id 再调用会收到「分类不存在」「商户不存在」。该表不进导出，`restoreAll` 时清空（`tests/mcp.test.ts:1687`）。

## Common Mistake: 在 `inArray` 批量查询时漏掉账本条件

**症状**：按 id 批量取关联记录（退款原支出、提议目标）时能读到别的账本的行。
**修正**：`where(and(eq(t.ledgerId, this.ledgerId), inArray(t.id, ids)))`。

## Common Mistake: 恢复导出数据时信任文件里的引用

**修正**：`restoreAll` 先为文件里每个 id 生成新 id，**只改写引用字段**（`REF_KEYS`：id、各种表间 `*Id`、`refundOf`、草稿负载与标记里的交易 id；平台单号、备注等普通字符串不动）。引用对不上文件自身记录时：必填引用列整份拒绝，防止把数据挂到别人的账本上；可空列与草稿负载、标记里的历史引用（如已确认草稿的 `resultId`）恢复为空。写入前逐列校验类型、整数、枚举取值、日期与币种，不合法整份拒绝（`tests/review-fixes.test.ts`）——见质量规则表。

> **注意**：`REF_KEYS`（引用字段）与 `DATE_COLUMNS`（日期列）是 `server/services/ledger.ts` 里按列名手写的白名单。给表新增引用列或日期列时必须同步加进去，否则恢复时引用不会被改写（串账本或被拒），日期不被校验。（P3 工单 05 附件表新增 `transactionId`，已加入 `REF_KEYS`，`server/services/ledger.ts:199`；附件内容在导出里是 base64，恢复时校验内容与声明类型一致、按实际内容重算大小。）目前没有测试兜底（规则表「Docs only」）。

> **注意**：删除分类（`deleteCategory(id, targetId?)`，`server/services/ledger.ts`）是「迁移再删」：交易、订阅或规则（`category_rules`）还在用而没给目标时，返回 `ok:false` 与各类数量（HTTP 409），什么都不改；给了目标（同收支类型、不是自己或自己的子分类）时，在同一事务里把交易、订阅、商户默认分类、规则、待确认草稿（`categoryId`、修改提议的 `before` / `after`）改指目标后删除。没给目标且只有商户默认分类或草稿在用时直接删：商户分类清空、草稿里的分类置空。有子分类的大类不能删（422）。迁移是系统整理，**不改交易、订阅的版本号**（撤销导入按版本号为 1 判断「没改过」，修改提议也不能因此冲突）。给任何表新增指向分类的列时，必须在这里同步加上迁移或清理，否则删分类后恢复时必填列整份被拒、可空列被悄悄清空。行为由 `tests/categories.test.ts` 兜底；「新列有没有加进来」没有测试兜底（规则表「Docs only」）。
