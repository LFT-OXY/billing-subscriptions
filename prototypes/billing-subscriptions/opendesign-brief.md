# 制作任务：「账单订阅」Web 应用完整原型

## 0. 工作规则（必须遵守）

- 严格按本说明和视觉约束**直接制作**，不要进行二次需求访谈，不要更换已选定的方向或风格。细节没写到时，按本说明的精神自行决定，并在 `PROTOTYPE-NOTES.md` 里列出你做的假设。
- 产出：
  - `index.html`：入口，包含全部页面、样式和界面外壳脚本；
  - 已提供的 `billing-logic.prototype.js`：业务规则模块，**不得修改、不得复制改写**，用 `<script src="billing-logic.prototype.js"></script>` 引入，它会在 `window.BillingLogic` 上暴露接口。
- 纯 HTML / CSS / 原生 JavaScript：不用框架、不用构建、不引用任何 CDN 脚本；可以引用 Google Fonts，但必须有系统字体回退；双击 `index.html`（file://）就能完整运行。
- **所有修改数据的动作一律调用 `BillingLogic.reduce(state, action)`**，所有展示数据一律来自 `BillingLogic.select.*`。页面不得自己计算余额、核对状态、统计口径或去重规则。状态只放内存。每次 reduce 后，用新 state 重新渲染当前页面、角标和状态面板；`state.lastResult` 为 `{ ok, message }`，失败（被规则拒绝）时用轻提示把 message 告诉用户。
- 金额是整数最小单位，一律用 `BillingLogic.formatMoney(minor, currency, {sign})` 显示；日期用 `formatDate` / `weekday`；界面文案全部简体中文。
- 画面上不要出现「示例」「原型」「TODO」「未接入」之类的制作说明（原型工具条和状态面板除外）。

## 1. 产品

「账单订阅」是自部署、开源、多用户（每人一套独立账本）的个人记账与订阅管理工具。用户最关心的顺序：**主要看订阅** → 每次消费都要快速记一笔 → 定期集中导入支付宝/微信账单并在草稿箱确认 → 余额不是很重要。核心原则：账单导入和 AI 提交的内容先进草稿箱，用户确认才入账。

## 2. 视觉方向（已选定：Apple 原生质感）

`reference/overview-direction-comp.jpg` 是用户选定方向的「总览」效果图：照它的构图、气质和精致度来做（毛玻璃侧栏、大标题、白色圆角卡片、钱包式叠放的即将扣费卡片），但其中的数字以逻辑模块的数据为准。

- 浅色：窗口底 #F2F2F7，卡片 #FFFFFF，主文字 #1C1C1E，次文字 #6E6E73，分隔线 rgba(60,60,67,.12)。系统蓝 #0A84FF 用于操作和选中；橙 #FF9F0A 用于宽限期、金额变化、试用转正；红 #FF453A 只用于可能漏扣和危险操作；绿 #30D158 只用于已对上。
- 深色：窗口底 #000000，侧栏/分组底 #1C1C1E，卡片 #2C2C2E，主文字 #F5F5F7，次文字 #98989D；系统色用对应的深色版本。
- 主题：浅色 / 深色 / 跟随系统（prefers-color-scheme），设置页和原型工具条都能切换。
- 字体：`-apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif`；所有金额和日期数字 `font-variant-numeric: tabular-nums`。页面大标题 30–34px 粗体，区块标题 17–20px 半粗。
- 圆角：卡片 16–20px（尽量做出连续曲率的柔和观感），控件 10px；阴影柔和；毛玻璃只用于侧栏、顶部工具栏和弹出层（`backdrop-filter`，不支持时退回纯色）。
- 图标：内联 SVG 线性图标（lucide 风格）。**不要**使用苹果商标、SF Symbols 或任何品牌 logo；订阅图标用圆角方块 + 接近品牌的底色 + 名称首字或简化字形（如「iC」「腾」「G」「阿」）。
- 不要：做成苹果系统截图的仿品；炒股式满屏红绿；游戏化激励；冷冰冰的后台表格；到处滥用毛玻璃。

### 布局

- 桌面（主视口 1440×900）：左侧毛玻璃侧栏（品牌「账单订阅」；导航：总览、订阅、草稿箱〔角标 = 待确认数〕、交易、账户、导入账单、设置），顶部工具栏（搜索、主按钮「记一笔」、次按钮「导入账单」、头像）。
- 手机（390×844）：大标题 + 底部标签栏（总览、订阅、草稿箱、交易、更多），右下浮动「记一笔」按钮。**总览、草稿箱、记一笔**在手机视图下要完整好用，其余页面做到响应式可用即可。

## 3. 页面清单与关键状态

1. **总览**（订阅优先）
   - 即将扣费：钱包式叠放卡片（`select.upcoming(state, 30)`，最上面是下一笔，显示名称、日期、金额、扣款账户、状态标签 `label`/`tone`）；悬停或横向滑动时卡片扇形展开；点击一张卡平滑展开为该订阅详情。旁边是「未来 30 天」合计（`select.upcomingTotal`）和笔数。
   - 需要处理（`select.attention`）：宽限期、可能漏扣、金额变化、试用转正；每条可点进订阅详情。
   - 草稿箱卡片（`select.draftSummary`）：待确认总数，按来源（支付宝/微信/AI）和问题（疑似重复、退款、未知商户、付款方式未对应、修改提议、冲突）拆分；「去确认」按钮。
   - 本月支出（`select.monthSummary`）：支出（已扣除退款）、其中订阅、退款冲减、余额调整单列；`fxFallback` 为真时提示「部分外币使用了替代日期汇率」。
   - 最近核对（`select.recentChecks`）。账户余额（`select.accounts`）小而次要，可折叠。
   - 空状态：没有订阅时引导添加；订阅超过 6 个时叠放只露出前几张并显示「还有 N 个」。
2. **订阅**
   - 列表（`select.subscriptions`）：名称、`cycleLabel`、`priceLabel`、扣款账户、下次扣费、月均/年均（`monthlyCNY`/`yearlyCNY`）、状态（扣费中/不续费/已退订）；顶部合计（`select.subscriptionCosts`）。
   - 详情（`select.subscriptionDetail(state, id)`）：每一期的记录和状态、价格变化；操作：跳过某一期 `skipPeriod`、手动关联交易 `linkPeriod`（从该账户的近期支出里选）、按实际扣费更新价格 `updatePriceFromActual`、不续费/退订/恢复 `setSubscriptionStatus`。
   - 新增订阅表单 `addSubscription`：名称、金额、币种（CNY/USD/JPY）、周期（天/周/月/年 + 每几）、扣款账户、开始日期、试用结束日与试用价格。
3. **草稿箱**
   - 筛选标签：全部 / 有问题 / 账单导入 / AI 助手（`select.drafts(state, 'all'|'problems'|'import'|'ai')`）。
   - 每条显示：来源、日期时间、商户、金额、账户、分类、问题列表 `blockers`。
   - 操作：确认 `confirmDraft`（确认前可改分类，传 `edits: { categoryId }`，逻辑会学习「商户 → 分类」规则并在提示里说明）；丢弃 `discardDraft`；疑似重复的「两条都保留 / 丢弃这条」`resolveDuplicate`；付款方式对应账户 `mapPayMethod`（未对应的列表见 `select.unmappedPayMethods`）；批量确认 `confirmAllClean`。
   - 修改 / 删除提议：显示修改前后对比（`payload.before` / `payload.after`，原记录见 `target`）；冲突时（`flags.conflict`）醒目提示并提供「按最新内容重新生成对比」`refreshProposal`。订阅草稿确认后成为订阅。
   - 确认成功的行有「被收进账本」的动画；被拒绝的操作显示 `lastResult.message`。草稿箱清空后有一个安静的完成状态。
4. **交易**
   - 筛选：关键词、日期范围、账户、分类、金额范围（`select.transactions(state, query)`，金额为最小单位）。列表按日期分组，显示来源（手动/支付宝/微信/AI/订阅自动记账）、对应订阅、退款关联。详情里可编辑 `editTransaction`、删除 `deleteTransaction`。
   - **记一笔**（全局弹出面板）：支出 / 收入 / 转账三个标签；账户、金额、商户、分类、日期、备注；转账选择转入账户，跨币种时要求填写到账金额（逻辑会校验并拒绝不完整的输入）。
5. **账户**：列表（`select.accounts`：名称、类型、余额；信用卡和花呗显示负余额与还款日）；净资产（`select.netWorth`）；余额校准对话框 `calibrateBalance`（显示差额将记为「余额调整」）；归档 / 恢复 `archiveAccount` / `unarchiveAccount`；新增账户 `addAccount`（可勾选「无账单导入：订阅到期自动记账」）。
6. **导入账单**：选择平台与文件（原型用 `BillingLogic.SAMPLE_FILES` 的 `alipayDec`、`wechatDec` 两份）→ 解析预览（行数、将跳过的交易关闭、已导入过的）→ 确认导入 `importBill` → 有未对应的付款方式时引导对应到账户 → 去草稿箱。下方是导入批次列表（`select.batches`：文件名、平台、导入日期、已入账、待确认、状态），操作「撤销导入」`undoBatch`；「下载原始文件」「重新解析」为禁用按钮，悬停提示「后续版本提供」。
7. **设置**：主题（浅色/深色/跟随系统）、减少动效（`setSettings`）；通知渠道（Telegram / Bark）和 AI 助手接入（MCP）显示为「后续版本」的灰态入口。
8. **首次使用引导**：数据为 `createEmptyState()` 时，显示欢迎 → 添加第一个账户 → 导入第一份账单或添加第一个订阅；总览各区块都有对应的空状态。

## 4. 动效（用户的核心诉求：丰富、精致、不挡操作）

- 钱包卡片：悬停扇形展开，点击后以共享元素的方式展开成订阅详情。
- 数字变化滚动：本月支出、合计、草稿数、角标。
- 草稿确认：该行收起并淡出（或飞向侧栏「交易」），草稿箱角标轻跳一下。
- 页面切换轻微位移 + 淡入；弹出面板和对话框弹性进入；列表增删有高度过渡。
- 时长以 150–350ms 为主，任何动画都不阻塞点击。
- `prefers-reduced-motion` 或设置里打开「减少动效」时，一律改为简单淡入淡出或直接切换。

## 5. 原型工具条与状态面板（明显不属于设计本身）

- **原型工具条**：屏幕底部居中的高对比胶囊。设备 桌面/手机（手机模式把应用放进 390×844 的框里）；主题 浅/深/系统；数据「示例数据 / 首次使用」（分别重置为 `createSeedState()` / `createEmptyState()`）；「状态面板」开关。
- **状态面板**：可开关的右侧抽屉，高对比、朴素、没有动画。
  - 当前状态：今天（`select.today`）、草稿统计、本月统计、净资产、最近一次操作结果（`state.lastResult`，成功/被拒绝），标出刚刚变化的字段。
  - 自由操作：`BillingLogic.ACTIONS` 每项一个按钮（`{label, action}`）。
  - 引导演练：`BillingLogic.SCENARIOS` 每个一个标签页，先显示 `description`，下面按顺序列出 `steps` 按钮；点「开始演练」先重置为 `createSeedState()`；每步按钮执行 `step.action`；带 `navigate` 的步骤只跳转到对应页面（overview / subscriptions / accounts 等）。

## 6. 逻辑模块接口速查

- 状态：`createSeedState()`（今天 2026年12月5日 周六，含 13 个订阅、6 个账户、23 条待确认草稿）、`createEmptyState()`。
- 动作：`reduce(state, { type, ... })`，type 有：`addTransaction {tx}`、`editTransaction {id, changes}`、`deleteTransaction {id}`、`importBill {file}`、`mapPayMethod {platform, payMethod, accountId}`、`confirmDraft {draftId, edits?}`、`confirmAllClean`、`discardDraft {draftId}`、`resolveDuplicate {draftId, decision: 'keepBoth'|'discard'}`、`refreshProposal {draftId}`、`undoBatch {batchId}`、`advanceDays {days}`、`addSubscription {sub}`、`setSubscriptionStatus {subscriptionId, status: 'active'|'no-renew'|'cancelled'}`、`skipPeriod {periodId}`、`linkPeriod {periodId, txId}`、`updatePriceFromActual {subscriptionId}`、`calibrateBalance {accountId, actual}`、`archiveAccount {accountId}`、`unarchiveAccount {accountId}`、`addAccount {account}`、`setSettings {settings}`、AI 侧 `aiSubmitTransaction` / `aiSubmitSubscription` / `aiProposeModify` / `aiProposeDelete`。
- 读取：`select.today / accounts / netWorth / upcoming / upcomingTotal / recentChecks / attention / subscriptions / subscriptionCosts / subscriptionDetail / drafts / draftSummary / unmappedPayMethods / transactions / monthSummary / monthTrend / batches / categories / merchants / accountName / categoryPath`。
- 其他：`formatMoney`、`minor`、`formatDate`、`weekday`、`CURRENCIES`、`SAMPLE_FILES`、`ACTIONS`、`SCENARIOS`。细节请直接阅读 `billing-logic.prototype.js`。
