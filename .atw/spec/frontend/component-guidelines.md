# 组件约定

## Convention: 先用共用组件

| 要做的 | 用 |
|---|---|
| 页面大标题 + 副标题 + 右侧主操作 | `PageHeader` |
| 白色大圆角卡片 | `Card`（`.card`），卡片里不再套卡片；分组用细分隔线 `border-t border-sep` |
| 状态（扣费期、订阅、批次） | `StatusTag` / `PeriodTag`：图标 + 文字 + 对应 `*-soft` 底色；状态不只靠颜色 |
| 金额 | `Money`（tabular-nums；`rolling` 只用于值真实变化时的滚动） |
| 占比、排行类横向条形（统计页月度明细、分类占比） | `RankBars`（`src/components/RankBars.tsx`）；行结构特殊、不能套 RankBars 的排行（订阅成本：图标 + 两行文字 + 勾选框，名称不截断）只复用单根条 `RankBar` 与 `rankBarWidths` 比例尺，不自己写条形 class。RankBars：单一系列只用 `bg-chart-expense`，子项 55% 透明度；金额列用 `Money`；非零值的条最短 `min-w-5`（20px，12px 在手机上看着像圆点，工单 02 审查），零值不画条；名称默认 15px 中粗，明细类密排用 `labelSize="sm"`（14px 常规，照统计页基线）；不显示百分比时窄屏名称、条、金额保持同一行；百分比大于 0 不到 0.1% 写「<0.1%」；有子项的行展开后可用 `allLink` 给「查看全部」链接（统计页跳整个大类），交易页无法单独筛选的行（「未分类」「（未细分）」）不做成链接 |
| 订阅页里打开订阅 | `SubLink`（`src/pages/SubscriptionViews.tsx:29`）：点开预览抽屉 `SubscriptionPreview`，地址仍指向详情页；不要再写直达详情页的 `<Link>`。抽屉与详情页的状态操作共用 `SubStatusActions`（`src/pages/SubscriptionDetail.tsx:109`），单个状态标签共用 `SubTag`（`src/pages/SubscriptionViews.tsx:17`） |
| 订阅图标 | `SubIcon`（接近品牌的底色 + 首字，不用 logo；`layoutId` 用于钱包卡片 → 详情的共享元素） |
| 取数区域的四种状态 | `SkeletonRows`（加载）、`EmptyState`（一句说明 + 一个操作）、`ErrorState`（原因 + 重试，始终传 `error` 显示原因）、正常。一个卡片里有几个各自取数的小区块时，每个区块各管自己的四种状态，不要把兄弟区块包在某一个请求的 `q.data &&` 里——一个请求失败不能连带挡住不依赖它的区块（工单 16，设置页汇率：`src/pages/Settings.tsx:179`、`:234`，e2e `e2e/flows.spec.ts` 拦截 `/api/fx` 与 `/api/fx/month` 的两条用例）。同一页可能出现多个 `ErrorState` 时传 `title` 写明是哪一块失败、`retryLabel` 给重试按钮读屏名，弹窗里可传 `className="py-5"` 收紧留白（`src/components/common.tsx:100`）。提交依赖某个预览/计数请求时（如拆出别名勾选迁移），该请求成功前主按钮禁用、回车同一判断，失败提示只在用户选了依赖它的选项时显示，句中的数字按加载中 / 失败 / 成功三态给不同文案，不留「…」（工单 17，`src/pages/Catalog.tsx:447`、`:470`，e2e `e2e/flows.spec.ts:719`） |
| 表单字段 | `Field`（label、必填标记、`error` 显示在字段下方、`hint`）；控件见下一节「控件必须用组件库」 |
| 危险操作二次确认 | `ConfirmDialog`（删除、退订、撤销导入、删除无引用分类、删除手动汇率）；删除在用分类用带「迁到」下拉与计数的迁移弹窗（`src/pages/Catalog.tsx`），确认按钮 `variant="destructive"` |
| 分段切换 | `Segmented`；选项可带 `disabled: true`（还没接入的选项；订阅页四种视图已在 12-11 工单 04 全部接入，不再禁用），禁用项 50% 透明度、不响应悬停 |
| 筛选里的单选或少量多选 | `ToggleChips`（`src/components/filters.tsx`，`multiple` 时多选） |
| 已选条件 | `FilterTags` / `FilterTag`（可删标签 + 末尾「全部清除」） |
| 收拢的「筛选」按钮与面板（交易页「筛选」、订阅页「更多筛选」） | `FilterPanel`（`src/components/filters.tsx:169`，传 `label`、`countLabel(n)`、`clearLabel`、`count`、`onClear`）：桌面 `Popover` 约 380px、手机底部 `Dialog`，有条件时变主按钮并带数量；跟随视口切换用同文件的 `useDesktop()`（`:158`）。不要在页面里再写一套弹层/抽屉切换 |
| 选项可能很多的来源（账户） | `SourcePicker`（收起为摘要行；展开按类型分组、可多选、卡号后四位、超过 6 项出搜索、限高 288px）；放进弹层时只用展开那一块 `SourceList`（统计页），摘要文字用 `sourceSummary`，账户按类型分组用 `groupSources`（都在 `src/components/filters.tsx`） |
| 网址里的多值参数（`accountId`、`kind` 重复出现） | 读用 `getAll`、写用 `setAll`（`src/lib/search-params.ts`）；服务端读用 `app.ts` 里的 `multi(c, key)` |

## Convention: 控件必须用组件库

日期、下拉、复选、单选和悬停提示不用浏览器原生控件，一律用 `src/components/ui/` 里的组件（弹层是毛玻璃面板，浅色、深色、减少动效都跟着设计令牌走）：

| 要做的 | 用 | 不用 |
|---|---|---|
| 下拉选择 | `Select`（`ui/select.tsx`）：`items` 传 `{ value, label, disabled? }` 或分组 `{ label, options }`，值一律是字符串，`''` 也是正常选项；分类下拉的选项用 `categoryItems(cats, { withParent, selected, placeholder })`（`common.tsx`），选中值已不在列表里时给禁用占位 | `<select>` / `<option>` |
| 日期 | `DatePicker`（`ui/calendar.tsx`）：可直接输入 `YYYY-MM-DD`，也可点右侧日历按钮（读屏名「打开日历」）从弹层挑；输到合法日期或清空才回调；选填的加 `clearable` | `type="date"` |
| 日期范围 | `DateRangePicker`（同上）：一个按钮显示「开始 – 结束」，弹层里一张月历点两下。例外：开始、结束要各自报错、各自提示或可以只填一头时（统计页自选、设置页汇率范围、交易页筛选），用两个 `DatePicker` | 两个 `type="date"` |
| 复选 | `Checkbox`（`ui/checkbox.tsx`），外包 `<label>` 带文字；手机 44px 点击区照旧由外层 label 负责 | `type="checkbox"` |
| 单选 | `RadioGroup` + `RadioGroupItem`（`ui/radio-group.tsx`）；按钮形的单选仍用 `Segmented` / `ToggleChips` | `type="radio"` |
| 悬停提示 | `Tooltip`（`ui/tooltip.tsx`）：`content` 为空时只渲染子元素；禁用的按钮收不到指针事件，外面先包一层 `<span>` | DOM 元素上的 `title=` |

隐藏的原生文件选择框（`type="file" className="sr-only"`）保留。月历用 react-day-picker，不开 `captionLayout="dropdown"`（它会渲染原生下拉）。e2e 里下拉用 `pick(trigger, 选项名)`（`e2e/flows.spec.ts` 顶部），不再用 `selectOption`。由 `tests/conventions.test.ts`「日期、下拉、复选、单选与悬停提示用组件库」检查：`src/`（`src/components/ui/` 除外）出现 `<select`、`type="date"`、`type="checkbox"`、`type="radio"`，或 JSX 元素上的 `title=`（`PageHeader`、`ConfirmDialog` 这类把 `title` 当自己属性的组件除外，名单在测试里），会列出文件与行号。

## Convention: 表单错误显示在字段旁

接口返回 `{ error: { message, field } }` 时，页面把 `field` 映射到对应 `Field` 的 `error`；没有 field 的错误走轻提示。行内编辑（如分类与商户页的改名、加别名）同样适用：拒绝原因显示在输入框下方并标无效，不能只弹轻提示（工单 06 审查）。错误已显示在字段旁时不再弹轻提示：调用 `useLedgerAction` 时传 `fieldErrors`（`src/lib/queries.ts:50`）——`true` 屏蔽所有带 field 的轻提示，只用在表单把每个可能的字段都映射了的地方（改名、加别名、拆分、新建规则）；表单只映射了部分字段时传字段名列表（如交易编辑、记一笔、订阅表单、草稿行的「确认入账」与「用导入的这条替换」都传 `['categoryId']` 并把分类错误显示在分类下拉下方），没映射的字段错误照常弹，不能整体打开把它们吞掉（工单 12）。字段有服务端报错时，弹窗主按钮禁用，用户改了该字段后清掉报错、按钮恢复（工单 12，`e2e/flows.spec.ts:961`）。两列表单网格加 `items-start`，一侧报错只让自己那格变高，不把另一侧输入框推下。下拉的选中值不在选项里（分类已删除或迁移、收支类型对不上）时，`categoryItems(cats, { selected })` 给出禁用占位「请选择分类」，`Select` 收起时不显示旧名字（`src/components/common.tsx:145`）。输入框报错态边框用 `--warn`（`src/components/ui/input.tsx`，CLI 生成文件，`shadcn add --overwrite` 后要重新套）。字段名与接口一致（`amount`、`toAccountId`、`toAmount`、`cycleEvery`…）。

## Convention: 订阅图标选择器

订阅表单的「图标」区块用 `SubscriptionIconPicker` + `useSubIconState(edit?.icon)`（`src/components/SubscriptionIconPicker.tsx:23`）。三种来源（预设 / 上传 / 链接）各存自己的输入，**当前来源决定预览与要保存的 `icon`**；链接不合法时 `icon` 退回 `''` 并给出 `urlError`，提交前拦下。旧键 `home` / `insurance` 不进网格，选中时高亮对应的 `semantic:*`；库里无法解析的旧值原样留在预设状态里，不动图标只改别的字段时照原值提交。上传走 `useLedgerAction(…, { silent: true, fieldErrors: ['file'] })`，超限在本机先挡，类型只由服务端按内容判断；报错放在上传面板内（`--warn` 橙色），成功只经 `role="status"` 读屏播报。手机上网格每项与模式按钮点击区 ≥ 44×44（`Segmented` 传 `max-md:[&>button]:min-h-11`），由 `.atw/tasks/12-11-sub-filter-views-icons/capture-02.mjs` 测量；预设 / 上传 / 链接三种来源保存后在列表渲染由 e2e `e2e/flows.spec.ts:595` 覆盖（工单 05）。

## Convention: 动效

- 时长 160 / 240 / 320ms，曲线 `--ease-out`；只改 transform / opacity；不阻塞点击。
- 已有：导航高亮滑动（layoutId）、页面切换轻微淡入、弹出层弹性进入（Animate UI）、钱包扇形展开、数字滚动（`useRolling`）、确认草稿后金额小胶囊飞向草稿箱页头「已入账 N 条」（`lib/fly.ts` 的 `flyChip`，原「飞向导航『交易』」已去掉）、开场过场（`components/Intro.tsx`）、记一笔刷卡（`components/QuickAdd.tsx`）、统计图表生长与换位（`lib/motion.ts` 的 `useGrow`、`RankBars`）、首次进入总览的一次出场。
- 「减少动态效果」：`html.rm`（应用内开关）或系统设置时，CSS 动效降为 1ms，motion 用 `MotionConfig reducedMotion="always"`；减少动效一律用 `src/lib/motion.ts` 的 `reduced()` 判断（`useRolling` 内部判断；`fly.ts` 的 `flyChip` 由调用方如 `Drafts.tsx` 先判断），曲线与时长也从 `motion.ts` 导入，不经 `fly.ts` 转手。
