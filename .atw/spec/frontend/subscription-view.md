# 订阅视图计算与图标契约

## 1. 范围与触发

`12-11-sub-filter-views-icons` 工单 01 的共享前后端契约。纯计算位于 `src/lib/subscription-view.ts`；图标键与解析位于 `shared/subscription-icons.ts`，图形通过 `SubIcon` 渲染。

## 2. 签名

- `filterSubscriptions(items, state, today, categories?)`、`subscriptionOverview(items, all, filtered, categories?)`。
- `sortSubscriptions(items, sort)`、`groupSubscriptions(items, group, categories?)`、`bentoSubscriptions(items)`。
- `forecastMonth(items, 'YYYY-MM')`、`forecastYear(items, year)`；输出金额为人民币分。
- `readSubView(URLSearchParams, defaultMonth, storedView?)`、`writeSubView(state, defaultMonth)`，多值参数复用 `getAll/setAll`。`storedView` 是本机记住的视图，只在网址没有 `view` 时使用；无效值回退 `list`（工单 03）。
- 枚举取值与顺序 `SMART`、`SORTS`、`GROUPS`、`VIEWS`、`CYCLES` 从本模块导出，网址解析与界面选项共用，页面不另写一份（工单 03）。
- 已选条件（工单 03）：`subFilterTags(state) -> { key, field, value }[]`（顺序：搜索（去首尾空格）、视角、分类、来源、周期、币种各值、包含已取消；默认状态为空）；`removeSubFilter(state, tag)` 只去掉该值；`clearSubFilters(state)` 清空全部筛选、保留 `sort/group/view/month`；`moreFilterCount(state)` = 弹层四个多选维度的值数 + 包含已取消（搜索与视角不算）。
- `cycleProgress(sub, today) -> number | null`（工单 03）：当前周期已过去的百分比，上一扣费日按 `nextDue` 从 `startDate` 推到 `next.due` 之前（月末锚定）；`next.due <= today` 为 100，第一期之前为 0，没有 `next` 为 null。
- `url:https://…` 在浏览器中显示依赖生产 CSP 的 `img-src https:`；只放宽图片来源，`script-src 'self'` 等其他指令不变。`tests/http.test.ts` 与 `e2e/flows.spec.ts` 分别验证响应头和真实加载，不能只用开发服务器验证。
- `resolveSubscriptionIcon(icon, name, category?) -> {key, image}`，`SUBSCRIPTION_ICON_PRESETS/KEYS` 为可枚举的唯一清单。

## 3. 数据契约

- 列表、详情、总览期与统计成本返回 `categoryName` 分类路径；存储中的 `icon` 仍保留空字符串表示自动匹配，不把匹配后的键写回数据库。调用 `SubIcon` 时传 `categoryName`，否则只能按名称匹配。
- 智能视角 `due7d` 看今天至 +7 天的完整周期计划，不只看可能已到期的 `next`；`payable` 只读 `next.canMarkPaid`。
- 月历/全年为完整扣费计划，包含已支付与已跳过期（用户 2026-12-11 确认），不是剩余待付。取消项排除；不续费排除 `due >= endsOn`。复用服务端 `duesBetween` 保证月末锚定，不另写推进规则。
- 外币预估从服务端正价月均换回单期，再按试用价比例取整；不是未来汇率预测，不拿免费试用的 `next.expected` 作除数。
- Bento 前两张有正成本的项为两列卡，其他一列；取消项成本与占比为 0。
- URL：`q/smart/categoryId/accountId/cycle/currency/cancelled/sort/group/view/month`；默认值省略，数组用重复参数。

## 4. 验证与错误矩阵

| 输入 | 结果 |
| --- | --- |
| 空图标、未知键、非 HTTPS、无效 URL | 按名称/分类匹配矢量图 |
| `upload:<安全标识>` | `/api/subscription-icons/<标识>`；接口由工单 02 提供 |
| `url:https://…`，总长 ≤512，不含账号密码 | 图片；不发 referrer、懒加载、裁切 |
| 图片加载失败 | 移除图片，保留矢量底图 |
| 未知 URL 枚举、非法年月 | 回退默认值 |
| 无非取消成本 | 占比为 0，无除零 |

## 5. 好 / 基础 / 坏用例

- 好：名称「私教课」、分类「健身」自动命中 `semantic:fitness`；没有图片网络请求。
- 基础：`openai` 原键兼容，原 `layoutId` 仍挂在同一个 `motion.span`。
- 坏：用最早未处理的 `next.due` 独断近期计划，日付历史未付会遮住接下来七天；用免费试用金额求汇率会除零。

### 页面接线（工单 03，`src/pages/Subscriptions.tsx`）

- 列表接口总是带已取消（`useSubscriptions(true)`），「包含已取消」在前端筛选；总览用 `subscriptionOverview(matched, 非取消全部, hasSubFilters(state), cats)`。
- 视图偏好：`localStorage` 键 `bs.subView`，只在用户点分段控件时写；读写抛 `DOMException`（禁用或已满）按没有记录处理，其他异常照抛。当前只接入 `list`（`AVAILABLE_VIEWS`），网址或记录里的其他视图先按 `list` 处理且不写进网址，工单 04 接入后放开。
- 年付等远期订阅如果接口没有生成下一期（`next` 为 null），列表「下次扣费」显示「—」、没有进度条；这是接口只返回已生成期的现状，不在前端推算。

## 6. 测试

- `tests/subscription-view.test.ts`：组合过滤、取消项、分组、权重、月底与跨年、试用换算、URL 往返，以及已到期 `next` 不遮住近期计划；工单 03 加视图本地偏好、已选条件标签（增删、全部清除、更多筛选数量）与周期进度（月末锚定、已到期、第一期、无下一期）。
- `tests/subscription-icons.test.ts`：键清单、编码与协议、自动匹配、渲染属性。
- `tests/list-order.test.ts`：列表/详情/总览期/统计返回分类路径且不改写空 icon。
- 真实浏览器图片失败检查在任务 `screenshots/` 的取证记录；静态渲染测试不冒充 `onError` 测试。

## 7. 错误与正确

错误：`next.due >= today` 就认为这个订阅未来七天有计划；仅传 `name` 就声称支持分类匹配。

正确：周期计划复用现有推进规则；`SubIcon name={x.name} icon={x.icon} categoryName={x.categoryName}`。
