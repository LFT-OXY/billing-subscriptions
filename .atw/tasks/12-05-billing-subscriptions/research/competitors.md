# 同类产品调研

调研日期：2026-12-05。仓库信息、源码与文档用 `gh` 直接读取，网页检索用 Exa，只读。

来源前缀：S=we-promise/sure，W=ellite/Wallos，B=TNT-Likely/BeeCount，BC=TNT-Likely/BeeCount-Cloud，E=suyijun8182/easysub，F=firefly-iii/firefly-iii，FD=firefly-iii/docs。

## 名称确认

- **BeeCount** = `TNT-Likely/BeeCount`（Flutter App）；MCP 与多用户能力在配套服务端 `TNT-Likely/BeeCount-Cloud`。
- **easysub** = `suyijun8182/easysub`（省心订阅），同名仓库中唯一的自托管订阅管理且有正式发版。`chunyu-zhou/easysub` 为 Go 重写，0 star，仅 10 月短暂活跃；其余同名仓库（字幕、子域名枚举、Clash 订阅转换）无关。

## 对比表

| 产品 | 技术栈 | 许可证 | 活跃度 | 多用户 | 订阅与交易核对 | 导入审核 | 通知 | AI / 接口 |
|---|---|---|---|---|---|---|---|---|
| Sure | Rails + PostgreSQL；Flutter 移动端；Tauri 桌面端 | AGPL-3.0 | 19.2k★，v0.7.7（2026-12-01） | 家庭共账，guest/member/admin；账户级共享三档权限 | 有（Bills 子系统） | 有状态流转，可整批撤销 | 浏览器推送、移动推送 | 内置 MCP（OAuth 或静态 token） |
| Wallos | PHP + SQLite | GPL-3.0 | 9.0k★，v5.13.1（2026-12-04） | 用户数据独立；家庭成员仅作"付款人"标签 | 无（手动标记已付） | 无交易导入 | 11 种，含 Telegram、ntfy、Server酱 | REST API + API key、iCal、AI 省钱建议 |
| BeeCount + Cloud | Flutter/Drift；Cloud：FastAPI + React | 自定义非商用许可，无 SPDX | 3.0k★，4.1.1（2026-12-04）；Cloud 223★ | 用户隔离 + 共享账本（Owner/Editor） | 无 | App 有确认页；Cloud 有持久化导入计划与撤销 | 未核实 | MCP 55 个工具，令牌分读/写 |
| easysub | FastAPI + Vue3 | MIT | 63★，v2.1.2（2026-11-27） | 管理员/普通用户，按用户隔离 | 无，仅提醒 | 仅 CSV/JSON 备份导入 | 14 种，含 Bark、企业微信 | API Token、.ics |
| Firefly III + data-importer | Laravel | AGPL-3.0 | 25.4k★，v6.7.15；importer v2.3.10 | 用户独立；共享账套官方称"尚未完成" | 弱：金额区间 + 规则自动关联 | 转换校验后整批提交，无逐行审核 | 邮件、Slack、Pushover、Webhook | REST API；MCP 仅社区实现 |

**代码复用边界**：Sure、Firefly III（AGPL）、Wallos（GPL）、BeeCount（非商用自定义许可）只借设计，不复制代码。

## 借鉴 / 避免

### Sure

- 借鉴：订阅五种状态——待确认的推荐、生效、暂停、自动停用、结束；用户驳回的推荐留标记不再推荐（S:app/models/recurring_transaction.rb）。
- 借鉴：每期扣费单独一行，只存"已排期/已付/跳过/漏扣"；"即将到期/逾期/部分支付"由日期与已核销金额实时派生（S:recurring_occurrence.rb，默认宽限 3 天）。
- 借鉴：匹配参数存在订阅上——金额容差 7.5%、可提前 2 天/滞后 7 天、试用结束日、提前提醒天数（S:db/schema.rb）；被拒绝的匹配、价格变化各自落表，涨跌超 10% 视为重要（S:recurring_match_rejection.rb、recurring_price_change.rb）。
- 借鉴：转账 = 两笔交易 + 关联表，可待确认或被拒；跨币种不强制金额相等（S:app/models/transfer.rb）。金额 decimal(19,4)；外部交易号按"账户 + 来源"唯一（S:entry.rb）。
- 避免：静态 token MCP 把用户整个家庭读写权限交给 AI，粒度过粗（S:docs/hosting/mcp.md）；几十个银行数据源的广度不追求。

### Wallos

- 借鉴：每个通知渠道单独建表，带"测试发送"接口（W:endpoints/notifications/test*.php）；iCal 订阅源（W:api/subscriptions/get_ical_feed.php）；取消日单独提醒；一个订阅多个付款人。
- 避免：定时任务对自动续费订阅直接推进下次扣费日，等于默认已扣款（W:endpoints/cronjobs/updatenextpayment.php），与"预期 vs 实际"核对相反；无试用期字段（搜索 trial 无命中）。

### BeeCount（主要看 Cloud）

- 借鉴：导入三步——预览生成导入计划 → 带版本号确认执行 → 撤销只删"本计划新建且之后未修改"的交易；来源单号写入前用数据库唯一约束占位；同日同金额只提示疑似重复，不自动合并；写入带幂等键，同键不同内容报冲突（BC:docs/MCP.md）。
- 借鉴：AI 令牌只能访问 MCP 端点；删除需二次确认；AI 写入的交易自动打 MCP 标签；对账只算差额不自动调账；"不计入统计"与"不计入预算"是两个独立开关（B:lib/data/db.dart）。
- 避免：金额用浮点（B:db.dart、BC:src/models.py）；MCP 转账要求同币种；App CSV 导入忽略"交易单号/订单号"列（B:lib/services/import/parsers/generic_parser.dart）；许可证禁止商用，不能复用代码。

### easysub

- 借鉴：单独记录"账单锚点日"避免月末漂移（1/31 → 2/28 → 3/31）（E:README v2.1.0、backend/app/billing.py）；试用结束日、取消截止日、卡片有效期三类到期提醒；多个提醒天数、免打扰时段、每周汇总；通知出站做 SSRF 检查与白名单（E:backend/app/models.py、outbound.py）。
- 避免：金额用 Float；"续费后从当天重算周期"仅适合运营商保号，不作默认。

### Firefly III

- 借鉴：复式记账，每笔交易两行（转出负、转入正），跨币种用外币金额与外币币种字段（F:app/Models/Transaction.php）；期初余额、对账差额各有系统账户（F:app/Enums/AccountTypeEnum.php），对应本项目"期初余额"与"余额调整"。
- 借鉴：去重两种——内容哈希或外部标识列（FD:docs/docs/references/data-importer/duplicate-detection.md）；每次导入自动打"Data Import at…"标签。
- 避免：订阅只能关联支出、首扣日仅展示、自动关联靠用户写规则（FD:explanation/financial-concepts/subscriptions.md）；导入时转账常被拆成支出 + 收入（FD:how-to/data-importer/import/transfers.md）。

## 额外发现

- **Actual Budget**（MIT，30.7k★，v26.12.0）：Schedule 本质是规则，按日期与金额近似匹配关联，状态分已付/到期/即将/漏扣（packages/loot-core/src/shared/schedules.ts）。导入先按交易号精确匹配，再在前后 7 天内找同金额、相近收款方模糊合并，手记账可被导入"认领"（accounts/sync.ts）。不支持原生多币种（budgeting/multi-currency.md），应避免。
- **ezBookkeeping**（MIT，6.2k★，Go + Vue）：金额 int64；转账两行各存金额，支持跨币种；独立"余额修正"交易类型（pkg/models/transaction.go）；MCP 记账工具支持 dry_run；导入预览可逐行勾选，但仅在前端，非持久化草稿。解析器评估见 `ezbookkeeping-parsers.md`。
- **Fava**（MIT）：导入页"提取 → 审核/编辑/跳过 → 写入"，是导入暂存最简参考（src/fava/help/import.md）。
- 未选 Cashew：最后发版 2024-07，活跃度太低。

## 对本项目的设计启示

1. **金额与转账**：金额用整数最小单位或 decimal；转账"两条腿 + 各自金额"，天然支持跨币种。不学单行转账与浮点金额。
2. **订阅拆分**：订阅本身 + 每期扣费；每期只存终态，即将/到期/宽限/漏扣实时派生；容差、提前/滞后、宽限、试用结束日存在订阅上；被拒匹配、价格变化各自落表；月末锚点日单独存。
3. **草稿与导入批次持久化**：版本号防并发覆盖、显式确认后执行、撤销只回滚"本批新建且未改"的记录；去重两层——来源单号唯一约束硬拦截，同日同金额只提示。手记账可被导入认领（参考 Actual）。
4. **MCP 写操作默认只产草稿**：令牌独立分权限、仅能访问 MCP 端点、写入带幂等键、版本冲突明确报错。
5. **余额校准只算差额**：用户确认后生成"余额调整"（独立类型或系统账户），默认不计入收支。
6. **差异化**：调研产品均为单向推送通知，未见 Telegram 按钮确认草稿（未逐一核实）。
