# 质量规范（前端）

## Rule Table

| Rule | Enforced by | Where | Source | Expires |
|------|-------------|-------|--------|---------|
| 界面文字全部来自消息目录（`shared/i18n/zh-CN*.ts`），组件里不写中文字面量 | test（盲区：只查 `[一-龥]`，全角标点如「：」漏网——「标签：值」用 `t.ui.controls.labelled(label, value)`，`shared/i18n/zh-CN-ui.ts:16`） | `tests/conventions.test.ts`「界面文字全部来自消息目录」 | PRD「界面与体验」、P1 评审 | — |
| 红色（danger）只用于危险操作：页面只能经 `tone` 或 `variant="destructive"` 使用，颜色映射集中在 `common.tsx` / `ui/button.tsx` / `lib/toast.tsx` | test | `tests/conventions.test.ts`「红色只用于…」（盲区：允许列表里的文件自身不查） | design-system.md、P1 评审 | — |
| 表单报错、失败提示用 warning（橙），不用 danger | test（部分） | 同上 | P1 评审 | — |
| 手机上输入框字号 ≥ 16px | Docs only | `Select` / `Input` 默认 `text-base`；atw-ui 截图工具会报 | P1 取证 | — |
| 危险操作二次确认 | Docs only | `ConfirmDialog` | design-system.md、P1 评审 | — |
| 关键流程有浏览器端到端测试 | test | `e2e/flows.spec.ts`（`pnpm build && pnpm test:e2e`；用例前后串连——后面的用例依赖前面创建的管理员与账户——不能用 `--grep` 只跑一部分，要跑就跑整套） | PRD 测试决策 | — |
| 顶栏（桌面滚动后）与底部标签栏（手机）背后有渐隐底衬，内容不与导航控件叠在一起；页面最底的内容能滚出标签栏 | test | `e2e/flows.spec.ts:155`「桌面顶部胶囊」、`e2e/flows.spec.ts:176`「手机：底部标签栏」（每次检查前重新滚到底，避免异步加载变长导致不稳定）、`e2e/flows.spec.ts:231` 统计页手机明细滚出标签栏；实现 `src/components/Shell.tsx:161`、`src/components/Shell.tsx:201` | 12-06-billing-p1-ui-polish | — |
| 状态不能只靠颜色：导入步骤条已完成步骤有对勾与读屏「已完成」；提醒中心未读除蓝点与加粗外，标题前有读屏文字「未读，」 | test（部分：只覆盖导入步骤条；未读读屏文字暂无自动测试） | `e2e/flows.spec.ts:75`；实现 `src/pages/Import.tsx:76`；未读读屏 `src/components/Shell.tsx` 的 `Reminders`（`t.ui.reminders.unreadMark`） | design-system.md、12-06-billing-p1-ui-polish | — |
| 图表系列色（`--chart-expense` / `--chart-income`，`bg-chart-*`）只用于图形，文字与数值用文字色令牌 | test | `tests/conventions.test.ts`「图表系列色只用于图形…」（盲区：JSX 行内 `style={{ color: 'var(--chart-…)' }}` 带引号的写法匹配不上） | design-system.md「数据图表」、12-06-billing-p2-reports 工单 01 | — |
| 手机上小控件点击区 ≥44px（「…」、勾选框、别名「×」、规则删除），视觉大小不变、只在手机放大 | test（部分：分类与商户页、规则删除、订阅成本勾选框） | `e2e/flows.spec.ts` 手机用例（规则删除 :722，其余见「手机：头像菜单进入分类与商户」用例）；写法见 design-system.md「手机点击区」 | 12-06-billing-p2-reports 工单 09、11 | — |
| 表单只映射部分服务端字段错误时 `fieldErrors` 传字段名列表，不整体打开；字段有报错时弹窗主按钮禁用、改字段后恢复；失效的下拉选中值显示占位不显示旧名 | test（部分：交易编辑分类） | `e2e/flows.spec.ts:961`；实现 `src/lib/queries.ts:50`、`src/components/common.tsx:145`（`categoryItems`）；写法见 component-guidelines.md「表单错误显示在字段旁」 | 12-06-billing-p2-reports 工单 12 审查 | — |
| 统计图负值：刻度含负数且不重复、负柱从零线往下画、悬停提示不遮选中列；表格、悬停提示、读屏金额一致 | test（部分：纯函数与表格/提示组件；`TrendChart` 渲染未覆盖） | `tests/trend-scale.test.ts`；实现 `src/lib/trend-scale.ts`；写法见 design-system.md「数据图表」 | 12-06-billing-p2-reports 工单 15 | — |
| e2e 不依赖跑测试那天的日期：用写死日期的导入数据断言时先切到对应自然年（`range=2026`），按今天造的数据用 `shanghaiToday()`（`e2e/flows.spec.ts:9`）；金额断言限定在带 `data-*` 钩子的区块内（如订阅成本合计 `[data-cost-total]`，`src/pages/Reports.tsx:422`），不用 `getByText(金额).first()` 这种可能匹配到别处的写法 | test（验证：临时把服务端 `now` 与测试 helper 偏移到 2027-12-15 跑整套 e2e，日志 `screenshots/logs/18-green-clock-2027-12-15.log`，未做成常设检查） | `e2e/flows.spec.ts` | 12-06-billing-p2-reports 工单 18（跨模型复查） | — |
| 蓝色操作色用 `accent-c` / `accent-text`，不用 Tailwind 的 `accent`（映射到灰色 `--fill`） | test | `tests/conventions.test.ts`「蓝色操作色用 accent-c / accent-text…」（`src/components/ui/` 的 shadcn 组件除外，它们的 `focus:bg-accent` 本就要灰色；规则写法见 design-system.md「令牌落地」注意） | 12-06-billing-p3-mcp-notify 工单 01 | — |
| 组件里不另写 `useMutation`：账本写操作用 `useLedgerAction`，非账本写操作用设置页 `useApiMutation`（带 `queryKey` 只刷新本类数据） | test | `tests/conventions.test.ts`「写操作只经两个封装…」（`useMutation(` 只允许 `src/lib/queries.ts` 的 `useLedgerAction` 与 `src/pages/Settings.tsx` 的 `useApiMutation` 各一次）；写法见 state-management.md「写操作」 | 12-06-billing-p3-mcp-notify 工单 01 审查（已有文档规则被违反一次） | — |
| 草稿批次的整批确认/丢弃：显示的条数与实际处理范围都按整批待处理草稿算、不受筛选影响（`listDrafts` 返回 `batchPending`/`batchClean`，`server/services/ledger.ts:1339`）；整批丢弃用危险样式并经 `ConfirmDialog` 写明条数 | test | `tests/mcp.test.ts:691`、`e2e/flows.spec.ts:1195`（确认框 :1180） | 12-06-billing-p3-mcp-notify 工单 03 审查 | — |
| 草稿箱提议的确认按钮按动作写：修改提议「确认修改」，删除提议「确认删除」（危险样式 + `ConfirmDialog`），对比表头「将删除的记录」；「确认入账」只用于新交易/订阅草稿；AI 提议的返回文案说「确认后才会生效/删除」不说「入账」 | Docs only（截图核对，无测试） | `src/pages/Drafts.tsx`；文案 `shared/i18n/zh-CN-ui.ts`、`shared/i18n/zh-CN.ts`（`aiProposedModify`/`aiProposedDelete`） | 12-06-billing-p3-mcp-notify 工单 04 审查 | — |
| 日期、下拉、复选、单选与悬停提示用组件库（`src/components/ui/`），不用原生 `<select`、`type="date"`、`type="checkbox"`、`type="radio"` 与 JSX 元素上的 `title=`；隐藏的原生文件框除外 | test | `tests/conventions.test.ts:81`（`src/components/ui/` 除外；把 `title` 当自身属性的组件放行名单在测试里）；写法见 component-guidelines.md「控件必须用组件库」 | 12-07-flow-and-subscriptions 工单 01 | — |
| 毛玻璃面板（对话框、底部弹层、弹层、下拉、菜单、悬停提示、轻提示、手机顶栏）一律 `glass` 同时写 `glass-pop`（95%），只有垫着渐隐底衬的桌面顶部胶囊与手机底部标签栏用 `glass`；液态玻璃卡（`GlassCard`，`lg-*` 类）不受这一条约束、也不借用 `glass` 类 | test | `tests/conventions.test.ts`「毛玻璃面板一律用不透明一档的 glass-pop…」（盲区：按行匹配，同一行里另有元素写了 `glass-pop` 时整行放行；两条导航按 `aria-label={n.main}` 放行）；令牌见 design-system.md `--glass` / `--glass-pop` | 12-07-flow-and-subscriptions 工单 10 | — |
| 消息目录（`shared/i18n/`）不出现旧模型的说法：余额、期初、校准、可能漏扣、无账单导入、转正、转账（「余额宝」是产品名不算；`aiKindRemoved` 是 AI 提交旧类型时的拒收原因，放行） | test | `tests/conventions.test.ts`「消息目录里没有旧模型的说法」 | 12-07-flow-and-subscriptions 工单 10 | — |
| 统计页各卡按自己的时间范围判断空：月度收支为空时只换掉月度收支卡，分类占比与订阅成本照常挂载 | test | `e2e/flows.spec.ts:496`（来源只在今年有交易、月度切到去年，分类占比仍显示今年合计）、`:488`；写法见 design-system.md「来源筛选」 | 12-07-flow-and-subscriptions 工单 11（跨模型复查要改 1） | — |
| 过渡与动画只改 transform / opacity（液态玻璃的 `backdrop-filter` 折射是唯一例外），颜色、背景、尺寸不做过渡——玻璃色调切换也直接换 | Docs only（下次再犯就升级为 `tests/conventions.test.ts` 检查 `src/index.css` 与组件里 `transition` 的属性） | design-system.md「动效令牌」「液态玻璃卡」；component-guidelines.md:43 | 12-08-ui-motion-liquid-glass 工单 01 审查（`.lg-tint` 背景色过渡，67310fb 修） | — |
| 开场等会自己结束的过场，e2e 断言「操作后消失」时把等待压到约 300ms（不用默认 5 秒），否则功能坏了也会因自动结束而通过 | test | `e2e/flows.spec.ts:46` 开场用例（去掉 Esc 处理会变红，日志 `.atw/tasks/12-08-ui-motion-liquid-glass/screenshots/logs/02-fix-red-esc-e2e.log`） | 12-08-ui-motion-liquid-glass 工单 02 审查 | — |
| e2e 在页面里直接 click 数据驱动的元素（如统计月度柱）前，先 `await expect(该元素).toBeVisible()`，不要只等另一份数据（如月度明细）出来 | test | `e2e/flows.spec.ts` 统计用例 :776、:840 附近（工单 07 发现的加载竞态） | 12-08-ui-motion-liquid-glass 工单 07 | — |
| 动效曲线与时长不手写：不另写 cubic-bezier、曲线数组、关键字曲线、Tailwind 任意曲线或时长，duration/delay 不写裸数字；减少动效判断与曲线只从 `motion.ts` 导入 | test | `tests/conventions.test.ts:147`「动效的曲线与时长不手写」（扫描 src 全部文件，`motion.ts` 除外；五个漏洞写进代码均变红，日志 `.atw/tasks/12-08-ui-motion-liquid-glass/screenshots/logs/08-fix-loophole-red.log`） | 12-08-ui-motion-liquid-glass 工单 08 | — |
| 1440 与 390 视口对照视觉基线 | Docs only | 取证用 atw-ui 截图工具 `--compare`，尚未做成自动化测试 | PRD 测试决策、P1 评审复核遗留 | — |
