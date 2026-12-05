# 错误处理

## Scenario: 业务规则拒绝

### 1. Scope / Trigger
- 任何 service 方法拒绝用户输入或业务状态时。

### 2. Signatures
- `server/services/errors.ts`：`class RuleError(message, field?, status = 422)`；`rule(message, field?)` 抛出；`notFound(message)` 抛 404；`Result<T> = { ok, message, data? }`。

### 3. Contracts
- 响应体：`{ error: { message: string, field?: string } }`，`message` 直接给用户看（来自消息目录 `shared/i18n/zh-CN.ts`），`field` 是表单字段名，前端把它显示在对应字段旁。
- 「被拒绝但已记录状态」的操作（修改提议冲突、草稿有阻止项）**不抛错**，返回 `Result{ ok: false, message }`；HTTP 层把 `ok:false` 映射为 409（`POST /drafts/:id/confirm`）。抛错会回滚事务，冲突标记就丢了。

### 4. Validation & Error Matrix
| 条件 | 状态码 |
|---|---|
| 规则不满足（金额 ≤ 0、同一账户转账、跨币种缺到账金额…） | 422 + field |
| 记录不存在或不属于当前账本 | 404 |
| 版本号不符 | 409 |
| 缺版本号 | 422（field = version） |
| 未登录 / 无权限 / 跨站写请求 | 401 / 403 / 403 |
| 上传超过上限 | 413 |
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
