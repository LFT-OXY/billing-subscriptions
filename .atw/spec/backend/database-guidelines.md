# 数据库约定

## Design Decision: SQLite 驱动用 better-sqlite3

**背景**：PRD 要求在地基阶段定下 better-sqlite3 还是 node:sqlite（2026-12-06 核实）。

**核实结果**：已安装的 `drizzle-orm@0.45.4` 只带 `better-sqlite3` 驱动，没有 `node-sqlite`（`ls node_modules/drizzle-orm` 只有 better-sqlite3 / bun-sqlite / sqlite-core 等）；Drizzle 文档里的 node:sqlite 驱动是异步接口。

**决定**：用 better-sqlite3。理由：同步事务（`db.transaction(fn)` 可嵌套为 savepoint），多步记账操作的原子性最简单；预编译二进制覆盖 linux x64/arm64，Docker 构建无需编译工具。pnpm 需在 `pnpm-workspace.yaml` 的 `allowBuilds` 放行 `better-sqlite3`。

## 约定（都有测试或类型兜底）

| 约定 | 说明 | 兜底 |
|---|---|---|
| 金额是整数最小单位 + 币种 | 人民币、美元为分，日元为 1 日元；汇率用 `real`，折算只在 `shared/money.ts` 的 `convertToBase` 里做并四舍五入 | 领域测试、`tests/ledger.test.ts` 外币用例 |
| 每张账本数据表都有 `ledger_id` | 外键级联删除；查询一律带账本条件 | `tests/http.test.ts`「A 的数据 B 拿不到」 |
| 可改记录带 `version` | 每次修改 +1；HTTP 的 PUT /accounts、/transactions、/subscriptions 与 DELETE /transactions 必须带版本号，不符返回 409 | `tests/http.test.ts`「乐观并发」「修改接口必须带版本号」 |
| 修改只接受白名单字段 | `updateAccount` / `editTransaction` / `updateSubscription` 逐字段复制，绝不 `set({ ...changes })` | `tests/review-fixes.test.ts`「修改账户时忽略账本归属」 |
| 派生状态不落库 | 「即将 / 今天 / 宽限期中 / 可能漏扣 / 已对上 / 金额变化」实时由 `periodStatus()` 算 | `server/domain/periods.test.ts` |
| 日期 `YYYY-MM-DD` 文本、时间戳 ISO 文本、JSON 列存文本 | 「今天」按用户时区由 `todayIn(tz)` 得出 | — |

## 迁移

- 改 `server/db/schema.ts` 后运行 `pnpm db:generate`，提交 `server/db/migrations/` 下生成的 SQL 与 meta。
- 服务启动时 `openDatabase()` 自动执行迁移；构建脚本把迁移目录复制到 `dist-server/server/db/migrations`。

## Common Mistake: 在 `inArray` 批量查询时漏掉账本条件

**症状**：按 id 批量取关联记录（退款原支出、提议目标）时能读到别的账本的行。
**修正**：`where(and(eq(t.ledgerId, this.ledgerId), inArray(t.id, ids)))`。

## Common Mistake: 恢复导出数据时信任文件里的引用

**修正**：`restoreAll` 先为文件里每个 id 生成新 id 并改写引用；**文件里出现、但不属于文件自身记录的 UUID 一律拒绝**，防止把数据挂到别人的账本上（`tests/review-fixes.test.ts`）。逐行字段取值（例如金额是否为整数）目前没有校验，靠数据库约束兜底——见质量规则表。
