# 订阅视图计算与图标契约

## 1. 范围与触发

`12-11-sub-filter-views-icons` 工单 01 的共享前后端契约。纯计算位于 `src/lib/subscription-view.ts`；图标键与解析位于 `shared/subscription-icons.ts`，图形通过 `SubIcon` 渲染。

## 2. 签名

- `filterSubscriptions(items, state, today, categories?)`、`subscriptionOverview(items, all, filtered, categories?)`。
- `sortSubscriptions(items, sort)`、`groupSubscriptions(items, group, categories?)`、`bentoSubscriptions(items)`。
- `forecastMonth(items, 'YYYY-MM')`、`forecastYear(items, year)`；输出金额为人民币分。
- `readSubView(URLSearchParams, defaultMonth, storedView?)`、`writeSubView(state, defaultMonth)`，多值参数复用 `getAll/setAll`。`storedView` 是本机记住的视图，只在网址没有 `view` 时使用；无效值回退 `list`（工单 03）。
- 工单 05：`SubViewState.selected: string` 是预览抽屉打开的订阅 id（网址 `sub`，空串＝未打开）；只接受 `/^[\w-]+$/`（`src/lib/subscription-view.ts:158`），否则读成空串——`sub=../accounts` 原样拼进 `/api/subscriptions/<id>` 会被浏览器规范成 `/api/accounts`，返回的对象没有 `periods`，抽屉渲染时整页崩溃（审查发现）。它是浏览状态：不出标签、不点亮 `hasSubFilters`，`clearSubFilters` 保留它。
- 工单 05：`recentPeriods(periods, today, count = 5)`：`periods` 按扣费日从新到旧（详情接口的顺序），返回「最近的一期将来扣费」＋最近几期 `due <= today` 的期；接口会提前生成约 90 天的将来期，直接 `slice(0, 5)` 会全是将来的期（审查发现）。
- 枚举取值与顺序 `SMART`、`SORTS`、`GROUPS`、`VIEWS`、`CYCLES` 从本模块导出，网址解析与界面选项共用，页面不另写一份（工单 03）。
- 已选条件（工单 03）：`subFilterTags(state) -> { key, field, value }[]`（顺序：搜索（去首尾空格）、视角、分类、来源、周期、币种各值、包含已取消；默认状态为空）；`removeSubFilter(state, tag)` 只去掉该值；`clearSubFilters(state)` 清空全部筛选、保留 `sort/group/view/month`；`moreFilterCount(state)` = 弹层四个多选维度的值数 + 包含已取消（搜索与视角不算）。
- 工单 04：`calendarCells('YYYY-MM') -> (string | null)[]` 周一开头、前后用 null 补齐整周（长度是 7 的倍数）；`annualPeaks(months: ForecastMonth[]) -> 'YYYY-MM'[]` 年付高峰 = 当月 `annualCNY > 0` 且 `totalCNY` 高于 12 个月的平均值（全年为 0 时没有）；`sourceLanes(items) -> { key, label, items, monthlyCNY, percent }[]` 复用 `groupSubscriptions(items, 'source')`，来源按月均降序（同额保持出现顺序），组内保持传入顺序（页面传排好序的结果），`percent` 占传入结果的非取消月均，全为取消时为 0；`dueHint(sub, today) -> string` 下次扣费相对天数（今天扣费 / N 天后 / 已过 N 天，无下一期或无 today 为空），列表、成本墙、来源泳道共用。
- `cycleProgress(sub, today) -> number | null`（工单 03）：当前周期已过去的百分比，上一扣费日按 `nextDue` 从 `startDate` 推到 `next.due` 之前（月末锚定）；`next.due <= today` 为 100，第一期之前为 0，没有 `next` 为 null。
- `url:https://…` 在浏览器中显示依赖生产 CSP 的 `img-src https:`；只放宽图片来源，`script-src 'self'` 等其他指令不变。`tests/http.test.ts` 与 `e2e/flows.spec.ts` 分别验证响应头和真实加载，不能只用开发服务器验证。
- `resolveSubscriptionIcon(icon, name, category?) -> {key, image}`，`SUBSCRIPTION_ICON_PRESETS/KEYS` 为可枚举的唯一清单。

## 3. 数据契约

- 列表、详情、总览期与统计成本返回 `categoryName` 分类路径；存储中的 `icon` 仍保留空字符串表示自动匹配，不把匹配后的键写回数据库。调用 `SubIcon` 时传 `categoryName`，否则只能按名称匹配。
- 智能视角 `due7d` 看今天至 +7 天的完整周期计划，不只看可能已到期的 `next`；`payable` 只读 `next.canMarkPaid`。
- 月历/全年为完整扣费计划，包含已支付与已跳过期（用户 2026-12-11 确认），不是剩余待付。取消项排除；不续费排除 `due >= endsOn`。复用服务端 `duesBetween` 保证月末锚定，不另写推进规则。
- 外币预估从服务端正价月均换回单期，再按试用价比例取整；不是未来汇率预测，不拿免费试用的 `next.expected` 作除数。
- Bento 前两张有正成本的项为两列卡，其他一列；取消项成本与占比为 0。
- URL：`q/smart/categoryId/accountId/cycle/currency/cancelled/sort/group/view/month/sub`；默认值省略，数组用重复参数；`sub` 不合法时按未打开处理。

## 4. 验证与错误矩阵

| 输入 | 结果 |
| --- | --- |
| 空图标、未知键、非 HTTPS、无效 URL | 按名称/分类匹配矢量图 |
| `upload:<安全标识>` | `/api/subscription-icons/<标识>`；接口由工单 02 提供 |
| `url:https://…`，总长 ≤512，不含账号密码 | 图片；不发 referrer、懒加载、裁切 |
| 图片加载失败 | 移除图片，保留矢量底图 |
| 未知 URL 枚举、非法年月 | 回退默认值 |
| `sub` 含 `/`、`?`、`%`、空白等非 id 字符 | 按未打开抽屉处理（`selected: ''`） |
| 无非取消成本 | 占比为 0，无除零 |

## 5. 好 / 基础 / 坏用例

- 好：名称「私教课」、分类「健身」自动命中 `semantic:fitness`；没有图片网络请求。
- 基础：`openai` 原键兼容，原 `layoutId` 仍挂在同一个 `motion.span`。
- 坏：用最早未处理的 `next.due` 独断近期计划，日付历史未付会遮住接下来七天；用免费试用金额求汇率会除零。

### 页面接线（工单 03，`src/pages/Subscriptions.tsx`）

- 列表接口总是带已取消（`useSubscriptions(true)`），「包含已取消」在前端筛选；总览用 `subscriptionOverview(matched, 非取消全部, hasSubFilters(state), cats)`。
- 视图偏好：`localStorage` 键 `bs.subView`，只在用户点分段控件时写；读写抛 `DOMException`（禁用或已满）按没有记录处理，其他异常照抛。四种视图在工单 04 全部接入，网址或记录里的值直接经 `readSubView` 取用（不认识的回退 `list`）。
- 年付等远期订阅如果接口没有生成下一期（`next` 为 null），列表「下次扣费」显示「—」、没有进度条；这是接口只返回已生成期的现状，不在前端推算。

### 页面接线（工单 04，`src/pages/SubscriptionViews.tsx`）

- 三种视图都只拿 `matched`（筛选 + 排序后的结果），空结果走页面里与列表共用的无匹配空态（「清除筛选」），视图不变。
- 排序下拉只在列表与来源泳道出现：成本墙按 `bentoSubscriptions` 的月均权重排、日历按日期排，排序值仍留在网址里，切回列表时照旧生效（实施时的判断，待用户确认）。分组只在列表。
- 日历：月份就是 `state.month`（网址 `month`，等于本月时省略）；上月/下月用 `addMonths`，「今天」回到本月并选中今天。选中日期只在组件内：默认今天（在本月时），否则本月第一个有扣费的日子，再否则 1 日。格子与明细金额都是「完整扣费计划」，明细卡底部总是写一句口径说明（`t.ui.subs.calendar.planNote`）。手机格子合计用 `calendar.compact`（取整、不带 ¥、千/万），完整金额在按钮读屏名里。
- 全年节奏：年份取 `state.month` 的年；点某月 `onMonth(该月)` 并清掉选中日期。选中月整列 `--fill` 底、柱子不透明，其余（含年付高峰）55%；高峰另加 `Sparkles` 图标 +「年付」文字。手机上 12 列放在横向滚动容器（`min-w-[600px]`，每列 ≥44px 宽），切换月份时只改容器 `scrollLeft` 把选中月滚到中间。
- 成本墙：前两张有支出的大卡 `sm:col-span-2`（`grid-cols-1 sm:grid-cols-2 lg:grid-cols-4`，`grid-flow-dense`），卡片直接放在页面底上，不再套一层卡片；底栏固定 58px 高，让同排卡片的金额与进度条对齐。
- 来源泳道：卡面头显示账户图标（按 `Account.type`）、名称、`尾号 xxxx`（无尾号时显示账户类型，不放占位）、绑定数、该渠道月均与占比；行内「已支付」用 `MarkPaidToggle`，不能标记时显示订阅状态标签。
- 卡片、明细行、泳道行都用名称链接 `::after` 铺满（工单 05 起点击打开预览抽屉，见下节）；按钮是兄弟元素浮在上层。

### 页面接线（工单 05，预览抽屉）

- 四种视图的订阅名都用 `SubLink`（`src/pages/SubscriptionViews.tsx:29`）：`href` 仍是 `/subscriptions/:id`，普通左键 `preventDefault` 后调 `onOpen(id, 链接元素)`；按住 ⌘ / Ctrl / Shift / Alt 或中键照浏览器默认新开详情页。链接带 `data-sub-link={id}` 与 `aria-haspopup="dialog"`。
- 页面 `openPreview` 记下被点的链接并写 `selected`（`src/pages/Subscriptions.tsx:63`）；抽屉 `finalFocus` 先还给那个链接，链接被卸载过就按 `data-sub-link` 再找（`:64`），都找不到时交给 Base UI 默认。已知边界：日历的选中日期只在组件内（工单 04），从详情页返回或刷新后那天的明细不在页面上，关闭抽屉时焦点无处可回。
- 网址写法：打开、关闭都经 `writeSubView` + `replace`，与工单 03 一致；所以刷新、从详情页「返回」都会重新打开同一订阅的抽屉（选「恢复」而不是「不恢复」）。
- `SubscriptionPreview`（`src/pages/SubscriptionPreview.tsx:29`）按需 `useSubscription(id)`：加载中骨架、404 显示「找不到这个订阅」、其余错误 `ErrorState` + 重试；内容为图标与名称、`SubTag`、下次扣费 / 扣费来源（`尾号 xxxx` 或账户类型）/ 折算月均 / 年化、`recentPeriods` 列出的近期期次；底部固定 `MarkPaidToggle`、编辑（`SubscriptionFormDialog` 挂在抽屉内，叠在其上）、`SubStatusActions`（`src/pages/SubscriptionDetail.tsx:109`，详情页共用：不续费 / 恢复扣费 / 退订二次确认）与「查看完整详情」链接。所有写操作经 `useLedgerAction` 刷新 `['ledger']`，抽屉、列表、总览同步。


## 6. 测试

- `tests/subscription-view.test.ts`：组合过滤、取消项、分组、权重、月底与跨年、试用换算、URL 往返，以及已到期 `next` 不遮住近期计划；工单 03 加视图本地偏好、已选条件标签（增删、全部清除、更多筛选数量）与周期进度（月末锚定、已到期、第一期、无下一期）；工单 04 加月历格子（周一开头、1 日在周一/周日、闰年二月）、年付高峰（高于月平均且含年付、无年付或全年为 0 时为空）、来源泳道（分组、排序、取消项不计、全取消不除零）。
- 工单 05 加「预览抽屉的选中订阅」（`sub` 往返、非法值、不算筛选）与「预览抽屉的近期期次」；e2e `e2e/flows.spec.ts:595`「订阅页改版…」在 1440 与 390 覆盖搜索/视角联动总览、更多筛选与标签、视图切换与记忆、四种视图打开抽屉（贴右 / 贴底、`glass-pop`、Esc 后焦点回链接、进详情再返回）、刷新恢复、点遮罩关闭、抽屉内已支付 ↔ 撤销、表单预设 / 上传 / 链接图标在列表渲染。减少动效（只淡入不位移）与手机抽屉点击区只由 `.atw/tasks/12-11-sub-filter-views-icons/capture-05.mjs` 检查，未进 CI。
- 任务取证脚本 `.atw/tasks/12-11-sub-filter-views-icons/capture-04.mjs`（不进 CI）：视图切换保留筛选与排序、成本墙大卡、日历跨年与网址、明细与卡内已支付/撤销焦点、来源尾号、三种空态、390 无溢出与点击区。
- `tests/subscription-icons.test.ts`：键清单、编码与协议、自动匹配、渲染属性。
- `tests/list-order.test.ts`：列表/详情/总览期/统计返回分类路径且不改写空 icon。
- 真实浏览器图片失败检查在任务 `screenshots/` 的取证记录；静态渲染测试不冒充 `onError` 测试。

## 7. 错误与正确

错误：`next.due >= today` 就认为这个订阅未来七天有计划；仅传 `name` 就声称支持分类匹配。

正确：周期计划复用现有推进规则；`SubIcon name={x.name} icon={x.icon} categoryName={x.categoryName}`。
