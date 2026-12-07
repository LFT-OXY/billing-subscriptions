# 错误处理

## Scenario: 业务规则拒绝

### 1. Scope / Trigger
- 任何 service 方法拒绝用户输入或业务状态时。

### 2. Signatures
- `server/services/errors.ts`：`class RuleError(message, field?, status = 422)`；`rule(message, field?)` 抛出；`notFound(message)` 抛 404；`Result<T> = { ok, message, data? }`。

### 3. Contracts
- 响应体：`{ error: { message: string, field?: string } }`，`message` 直接给用户看（来自消息目录 `shared/i18n/zh-CN.ts`），`field` 是表单字段名，前端把它显示在对应字段旁。
- 批量写入整批拒绝时用 `RowsRuleError`（422，继承 `RuleError`），响应体多一个 `rows: { index, field, message }[]` 逐行错误，什么都不写（目前用于 `POST /api/fx/batch`，`server/http/app.ts:56`）；前端用 `splitBatchError`（`src/lib/fx-paste.ts:47`）把它拆成逐行、字段旁与按钮下方三处显示，带 field 但表单里没有该字段的错误显示在按钮下方，不能被吞掉。
- 「被拒绝但已记录状态」的操作（修改提议冲突、草稿有阻止项）**不抛错**，返回 `Result{ ok: false, message }`；HTTP 层把 `ok:false` 映射为 409（`POST /drafts/:id/confirm`）。抛错会回滚事务，冲突标记就丢了。
- 反过来：`ok:false` **不回滚**事务。所以凡是会返回 `ok:false` 的检查（阻止项、缺汇率等），必须放在这次操作的任何写入（新建商户、学习分类规则、入账）**之前**；只有「想留下的状态」（如冲突标记）才写在 `ok:false` 之前。`confirmTxDraft` 曾先建商户、记规则，再因缺汇率返回 `ok:false`，被拒的确认留下了写入（ebf0ce9 修复）。

### 4. Validation & Error Matrix
| 条件 | 状态码 |
|---|---|
| 规则不满足（金额 ≤ 0、记一笔类型不是支出或收入、分类收支不符…） | 422 + field |
| 记录不存在或不属于当前账本 | 404 |
| 版本号不符 | 409 |
| 缺版本号 | 422（field = version） |
| 未登录 / 无权限 / 跨站写请求 | 401 / 403 / 403 |
| 上传超过上限；任何 `/api` 请求体超过 64 KB（导入、恢复按路径豁免，用各自更大的上限） | 413 |
| 邀请无效或过期 | 410 |
| 登录失败过多 | 429 |
| 其他异常 | 500，响应只有通用文字，详情只进日志 |

### 5. Cases
- Good：`rule(t.rule.amountPositive, 'amount')`。
- Bad：`throw new Error('金额要大于 0')`（变 500，且文字不在消息目录）。

### 6. Tests Required
- `tests/http.test.ts`「规则错误带字段名」断言 `{ status: 422, error: { message, field } }`。

### 7. Wrong vs Correct
```ts
// Wrong：冲突时抛错，事务回滚，草稿上的冲突标记没写进去
if (tx.version !== p.targetVersion) rule(t.rule.proposalConflict(...));
// Correct：先写冲突标记，再返回 ok:false
this.db.update(drafts).set({ flags: { ...flags, conflict: { currentVersion: tx.version } } }).where(...).run();
return { ok: false, message: t.rule.proposalConflict(p.targetVersion, tx.version) };
```

## 空 catch

不写空 catch。确实要忽略的失败，只吞掉预期的那一种异常，并写一句为什么（例：`server/parsers/index.ts` 的 `decodeUtf8` 只吞 `TypeError`）。
