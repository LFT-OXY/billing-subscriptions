# Design System

> What the UI is made of in this project: the visual rules every screen follows.

---

## Overview

<!--
Document the visual rules your screens actually follow. Code conventions
(how styles are applied, where components live) belong in
component-guidelines.md; this file is about what things look like.

Questions to answer:
- Where are the design tokens defined (theme file, CSS variables, Tailwind config)?
- Which values are allowed, and which are off-limits?
- Which shared components must be used instead of building a new one?
-->

- 视觉方向：**Apple 原生质感**（2026-12-05 经 impeccable 决策页选定）；数值来源：用户 2026-12-06 点头的完整原型（ATW 任务 `12-05-billing-subscriptions`，视觉基线见该任务 `ui-direction.md` 第 5 节，原型源码副本在 `references/prototype/src/index.html`）。
- 组件底座：shadcn/ui（Base UI 底层）+ Tailwind v4；动效层 Animate UI（motion 锁 `^14`）；beUI 只挑展示型组件（数字滚动、迷你趋势线等），弹层类一律用 shadcn + Animate UI。
- 令牌落地：`src/index.css`。浅色写在 `:root`，深色写在 `.dark`（「跟随系统」时由 `useApplyTheme()` 按 `prefers-color-scheme` 加上 `.dark`）；shadcn 主题变量（`--primary`、`--border`…）映射到这些令牌，Tailwind 颜色名为 `bg-card`、`text-text-2`、`bg-warn-soft`、`text-accent-text` 等。
  > **注意**：Tailwind 颜色名 `accent`（`bg-accent`、`border-accent`、`accent-[var(--accent)]`）是 shadcn 的主题变量，在 `.dark`/`:root` 里映射到灰色的 `--fill`（`src/index.css:62`），**不是**设计里的蓝色。要蓝色操作色用 `accent-c`（`--accent-c` #0A84FF，`src/index.css:22`），如 `border-accent-c`、`bg-accent-c`；蓝色文字用 `text-accent-text`。12-06-billing-p3-mcp-notify 工单 01 的档位单选第一版因此写成了灰色。共用组件见 `component-guidelines.md`。
- 主题三种都要：浅色、深色、跟随系统。

---

## Color Roles

<!-- Each color and what it is for: text, background, primary action, selection, status. Hex values or token names. -->

| 令牌 | 浅色 | 深色 | 用途 |
|---|---|---|---|
| `--bg` | #F2F2F7 | #000000 | 窗口底色 |
| `--card` | #FFFFFF | #2C2C2E | 卡片、列表容器 |
| `--inset` | #F2F2F7 | #1C1C1E | 卡片内凹区、分组底 |
| `--wcard` | #FFFFFF | #3A3A3C | 钱包叠放卡片 |
| `--text` | #1C1C1E | #F5F5F7 | 主文字 |
| `--text-2` | #6E6E73 | #98989D | 次文字、说明、标签 |
| `--sep` | rgba(60,60,67,.12) | rgba(84,84,88,.55) | 分隔线、发丝边框 |
| `--fill` | rgba(118,118,128,.12) | rgba(118,118,128,.24) | 次级按钮底、分段控件底 |
| `--seg-on` | #FFFFFF | #636366 | 分段控件（`Segmented`）选中块。深色下原来用 `--card`（#2C2C2E），放在弹窗毛玻璃上与 `--fill` 轨道几乎分不出（记一笔支出 / 收入），改为比轨道亮一档的实色；12-07-flow-and-subscriptions 工单 03 审查加 |
| `--ctl-off` | #86868B | #8E8E93 | **只用于**开关（`src/components/ui/switch.tsx`）关闭态轨道：实色，与所在背景的对比度 ≥3:1（实测：设置页 `--card` 上浅色 3.62、深色 4.27；账户弹窗 `--inset` 上浅色 3.25、深色 5.22）。原来的半透明 `--input` 做轨道时浅色只有 1.42:1。开关及其祖先不要整体降透明度（渠道停用只淡化文字标签），降到 65% 时浅色只剩 2.16:1；禁用态（`disabled`，50%）不可操作，不在此列。由 `e2e/flows.spec.ts`「设置：配置 Bark」用例检查。12-06-billing-p3-mcp-notify 工单 13 加 |
| `--glass` | rgba(244,244,249,.72) | rgba(28,28,30,.74) | **只用于**背后垫着渐隐底衬的两条导航：桌面顶部胶囊、手机底部标签栏；不支持 `backdrop-filter` 时用 `--glass-solid`（#F4F4F9 / #1C1C1E） |
| `--glass-pop` | rgba(244,244,249,.95) | rgba(28,28,30,.95) | 其余所有毛玻璃面板（`.glass.glass-pop`，模糊 28px）：对话框与手机底部弹层、确认框、弹层（`Popover`，含提醒中心、日期、筛选、来源）、下拉选择、菜单、悬停提示、轻提示、手机顶栏滚动后。`--glass` 的 72%/74% 让后面的按钮和小字透出来（92% 仍隐约可见，定为 95%）。12-07-flow-and-subscriptions 工单 01 先用于下拉与日历，工单 10 统一到全部面板（手机来源表单、筛选面板透出底栏「+」的蓝光、手机顶栏与提醒中心透字）；由 `tests/conventions.test.ts`「毛玻璃面板一律用…glass-pop」检查 |
| `--seg-off` | #5E5E62 | #ABABAF | 分段控件（`Segmented`）未选项文字。原来用 `--text-2`，叠在 `--fill` 底槽上浅色 4.40:1、深色 3.72:1，13px 副标签（AI 接入「Codex」）不到 4.5:1；改为比 `--text-2` 深一档（混入约 20% `--text`），实测浅色 5.6:1、深色 4.67:1。分段里的数量（草稿箱「有问题 9」）跟随所在分段的文字色，不另写 `text-text-2`（深色选中块 `--seg-on` 上只有 2.09:1）。12-07-flow-and-subscriptions 工单 10 加 |
| `--accent` | #0A84FF | #0A84FF | 唯一操作色：主按钮、选中、链接、当前导航高亮、草稿箱角标 |
| `--accent-text` | #0062CC | #8CC6FF | 蓝色用作正文文字时（保证对比度） |
| `--warn` / `--warn-text` | #FF9F0A / #9A5600 | #FF9F0A / #FFB340 | 试用结束（试用中、N 天后试用结束）、疑似重复等「需要看一下」 |
| `--danger` / `--danger-text` | #FF453A / #C4251A | #FF453A / #FF8A80 | **只用于**危险操作（删除、退订）；订阅期不再有红色状态，「已到期」是中性灰 |
| `--ok` / `--ok-text` | #30D158 / #1B7A38 | #30D158 / #30D158 | **只用于**已记账、已入账等成功状态 |

- 状态色各配一个 `*-soft` 底色（12–22% 透明度）做标签和横幅底。
- `--accent-strong` #0071E3（浅深相同）：**只用于小号白字压在蓝底上**的地方（草稿箱角标、提醒角标、引导步骤圆点），因为 #0A84FF 上的 12px 白字只有 3.65:1；白字压 #0071E3 为 4.6:1。2026-12-06 P1 取证时加。
- 深色下用作文字的两个颜色比原表提亮一档：`--accent-text` #8CC6FF（原 #4DA3FF）、`--danger-text` #FF8A80（原 #FF6961）。原值在 `*-soft` 底叠在 `--wcard` 上时，13px 标签只有 3.5–4.2:1；提亮后达到 4.5:1。填充与图标仍用 `--accent` / `--danger` 原值。
- 错误与失败：**表单字段报错、操作被拒、加载失败、备份失败都用 `--warn`（橙）**，必填星号用 `--text-2`；红色只留给危险操作按钮（删除、退订、丢弃、撤销导入）。由 `tests/conventions.test.ts` 检查。
- 支出金额用 `--text`，不用红色；收入、退款可用 `+` 号区分，不靠红绿。不得出现炒股式满屏红绿。
- 状态不能只靠颜色表达，必须同时有文字或图标。

---

## Typography Scale

<!-- Font families, the size and weight for each text role (title, body, caption, label, data), line heights -->

- 字体：`-apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif`；不加载网络字体。
- 所有金额、日期、数量一律 `font-variant-numeric: tabular-nums`。

| 角色 | 字号 | 字重 |
|---|---|---|
| 页面大标题 | 34px | 700 |
| 关键金额（如未来 30 天合计、本月支出） | clamp(28px, 2.6vw, 36px) | 700 |
| 区块标题 | 19px | 600 |
| 正文 | 16px | 400 |
| 次要文字、表单标签 | 14px | 400–500 |
| 辅助说明、标签 | 13px | 400–500 |
| 顶部胶囊导航项 | 15px | 600 |

---

## Spacing, Radius and Elevation

<!-- The spacing scale, corner radii, shadow levels, and when each is used -->

- 圆角：卡片 `--r-card` 18px；卡片内元素 `--r-inner` 14px；控件 `--r-ctl` 10px；胶囊导航、标签、圆形按钮 999px。
- 阴影：
  - `--shadow-card`（浅色）`0 1px 2px rgba(0,0,0,.04), 0 8px 24px rgba(0,0,0,.05)`；深色只用 1px 内高光。
  - `--shadow-wcard` 钱包卡片专用，比普通卡片略重。
  - `--shadow-pop` 弹出层、对话框、收缩后的浮动胶囊。
- 内容区：桌面居中，最大宽度约 1200px（顶部栏内框 1264px，左右内边距 32px）；不使用左侧侧栏。
- 动效令牌：时长 `--dur-s` 160ms / `--dur-m` 240ms / `--dur-l` 320ms；曲线 `--ease-out` cubic-bezier(.2,.8,.2,1)，弹性 `--ease-spring` cubic-bezier(.34,1.4,.64,1)。动效只改 transform / opacity，不阻塞点击；系统「减少动态效果」或应用内开关打开时降为直接切换或淡入淡出。

---

## Key Components

<!-- How buttons, inputs, tables, dialogs and other shared components look, with their variants and states -->

- **顶部悬浮胶囊导航（桌面）**：左侧小号品牌；居中毛玻璃胶囊，放 5 项「总览 · 订阅 · 草稿箱（内嵌蓝色角标）· 交易 · 统计」（「统计」为 P2 加入，用户 2026-12-06 确认；手机底部标签栏仍是 4 项加中间「＋」，统计从头像菜单进），当前项有滑动高亮胶囊，项高约 40px、左右内边距 22px；右侧搜索按钮（42px 圆形）、圆形主按钮「＋ 记一笔」、头像。账户、导入账单、分类与商户、设置收在头像菜单里。
  - 页面在顶部时：顶部栏透明、胶囊底色很淡，大标题在内容区左上方。
  - 向下滚动超过约 24px：顶部栏收紧，胶囊变为带 `--glass` 与 `--shadow-pop` 的浮动胶囊，大标题淡出上移，页面名以 15px 小字出现在品牌旁（左侧竖线分隔）；向上滚动或回到顶部平滑恢复。
  - 滚动后顶栏背后出现渐隐底衬（`.scrim-top`，`data-scrim="top"`）：页面底色 96% → 90%（62% 处）→ 透明，向下多延伸 28px，不接收点击，回到顶部消失。没有它时内容（输入框、下拉）会直接压在胶囊和按钮下面。数值取自原型 `.topbar::before`。由 `e2e/flows.spec.ts`「桌面顶部胶囊」用例检查。2026-12-06 加。
- **底部悬浮胶囊标签栏（手机）**：总览 · 订阅 · 中间蓝色圆形「＋」（记一笔）· 草稿箱（角标）· 交易；毛玻璃；顶部大标题滚动时折叠为居中小标题。
  - 标签栏背后从屏幕底边往上垫渐隐底衬（`.scrim-bottom`，`data-scrim="bottom"`）：底边处为不透明的页面底色，向上渐隐，高度 100px 加底部安全区，层级低于标签栏、高于正文，只在手机宽度出现。没有它时正文会从标签栏与屏幕底边之间的空隙透出来。正文底部留白（`pb-32`）保证最后一块内容能滚到标签栏上方。由 `e2e/flows.spec.ts`「手机：底部标签栏」用例检查。2026-12-06 加。
- **步骤条**（导入账单）：圆角胶囊；当前步骤 `--accent-soft` 底、带 `aria-current="step"`；已完成步骤 `--ok-soft` 底，序号换成对勾图标并带读屏文字「已完成」；未开始 `--fill` 底。由 `e2e/flows.spec.ts`「导入账单」用例检查。
- **钱包式叠放卡片**：总览「即将扣费」的标志组件。下一笔在最上面，后面的卡片错层露出名称、日期、金额和状态标签；悬停或横向滑动扇形展开；点击以共享元素方式展开为订阅详情。超过 6 笔只露出前 5 张并显示「还有 N 个」。已到期未付的期排在最前（12-09 工单 03）；最上面一张可标记已支付时，金额与状态标签下方多一个主按钮「已支付」（`Check` 图标，`size="sm"`），其余卡不出按钮；右侧「未来 30 天」合计与笔数不算已到期的期。
- **月历**（`src/components/ui/calendar.tsx`，react-day-picker）：周一开头；选中日 `--accent` 实心圆白字；今天用 `--accent-text` 加粗并在数字下方加 4px 圆点（选中时圆点变白），不只靠颜色；范围中间段 `--accent-soft` 底。
- **按钮**：主按钮系统蓝实心白字；次按钮 `--fill` 底；危险操作红色文字，需二次确认。
- **状态标签**：圆角胶囊 + 图标 + 文字，底色用对应 `*-soft`，文字用 `*-text`。
- **弹出层**：记一笔、详情、对话框用毛玻璃面板，桌面居中或侧边、手机从底部滑出，弹性进入。
  - 对话框标题统一用默认 `DialogTitle`，不另设字号；同一页的同类弹窗主按钮行为一致（输入不合法或有报错时禁用）。
  - 毛玻璃底上的小字（字段报错等）要加深一档：`Field` 在 `data-slot=dialog-content` 内把报错色混入 15% `--text`（`src/components/common.tsx:136`），保证 ≥4.5:1。
  - 弹窗顶边在桌面上固定，内容变化（报错出现、预览加载）只向下长，不上下跳（合并、拆分弹窗）。
- **手机点击区**：手机上可点的小控件（「…」、勾选框、别名「×」、行内删除）点击区至少 44×44px，视觉大小不变：外包 `max-md:size-11` 并用负外边距抵消，或用伪元素扩大；只在手机上放大，桌面不变。由 `e2e/flows.spec.ts` 手机用例检查。
- **选中行底色**：深色主题下选中行的蓝色底不超过 5% 透明度，保证行内 13px 次要文字 ≥4.5:1。
- **订阅图标**：圆角方块 + 接近品牌的底色 + 名称首字或简化字形（如「iC」「腾」「G」「阿」）。
  - **2026-12-11 升级规格（工单 01，覆盖上行旧外观）**：`SubIcon` 保持原调用参数与 `layoutId`，使用尺寸 28% 的连续圆角、145° 品牌双色微渐变、1px 顶部高光内描边与轻投影，内部为居中的内联 SVG；生活语义图形以半透明填充和描边形成双色，未知项用几何徽章。`categoryName` 可补充名称以外的语义匹配。上传图标与 HTTPS 图片沿用相同边框；加载完成前保留矢量底图，失败即移除图片，防止裂图闪现。

- **数据图表**（P2 统计页，原型 2026-12-06 点头，基线见任务 `12-06-billing-p2-reports` 的 `ui-direction.md`）：
  - 系列色：支出 `#0A84FF`（浅深相同），收入浅色 `#1baf7a` / 深色 `#199e70`；2026-12-06 用 dataviz 校验脚本验证通过（浅色收入色对白底 2.82:1，所以图表必须带图例、悬停数值，并可切换表格视图）。单一系列（分类占比、订阅成本条）只用 `#0A84FF`，子类用它 55% 透明度。收支不用红绿，红绿状态色不进图表。
  - 月度柱：收入、支出成对柱，柱宽不超过 14px，只有顶端 4px 圆角、底部贴基线；只有一条纵轴，刻度用「万」简写；网格线用 `--sep`。选中月份整列垫 `--fill` 圆角底、柱子不透明，其他月份 55% 透明度。整列都是点击和悬停区；悬停提示用 `--card` 底加 `--shadow-pop`。
  - 占比与排行用横向条形（高 8–10px，全圆角），不用饼图、环形图。
  - 文字、数值一律用文字色令牌，不用系列色。
  - 横向条形排行用共用组件 `RankBars`（单根条 `RankBar`），非零值最短 20px、零值不画；占比大于 0 不到 0.1% 写「<0.1%」。
  - 负值（退款大于支出的月份）：纵轴刻度延伸到负数，负的柱子从零线往下画，圆角在远离零线的一端；刻度每格至少 ¥25（`MIN_STEP`），刻度文字不重复；悬停提示放在该列旁边（左半边月份放右侧，右半边放左侧）且不超出图表边缘。刻度、柱路径、提示位置都在纯函数 `src/lib/trend-scale.ts`，由 `tests/trend-scale.test.ts` 覆盖；`TrendChart` 组件本身尚无渲染测试（工单 15，等你处理第 1 条）。
  - 统计页整本账没有交易（且没选来源）时，空状态只占月度收支与分类占比的位置；订阅成本卡片在加载中、出错（骨架、ErrorState + 重试）或有订阅项时照常显示，只有加载成功且没有订阅项时才只留空状态（`src/pages/Reports.tsx:47`，e2e `e2e/flows.spec.ts:41`）。
  - 来源筛选（12-07 工单 07）：页头时间范围左侧一个次要按钮（钱包图标 + 来源摘要 + 下箭头），点开是弹层，里面直接放与交易页相同的分组勾选列表 `SourceList`（`src/components/filters.tsx`），勾选立刻生效、写进地址（`accountId` 可重复）。只作用于月度收支与分类占比，点分类跳交易页时带上来源。所选来源在月度范围内没有交易时，只把月度收支卡换成带「月度收支」标题的空状态卡（写「所选来源在这段时间没有交易」并给「清空来源」），其余沿用有数据时的布局：分类占比照常挂载、按自己的时间段取数、空了显示它自己的空状态，订阅成本卡照常（没订阅时显示自身空状态）；页头的来源按钮与时间范围都留着（页头不跳动）。不要拿月度收支的 `empty` 去藏分类占比——两张卡时间范围互相独立（12-07 工单 11；e2e `e2e/flows.spec.ts:496`、`:488`）。加载中按钮也留着，勾选时弹层不收起。
  - 柱状图的坐标轴文字不能放在会降到 55% 透明度的柱子分组里，刻度文字用 `--text-2`，浅深都 ≥4.5:1（工单 11）。

- **设置页分组布局**（任务 `12-07-flow-and-subscriptions` 原型方案 D，2026-12-07 用户点头，基线见该任务 `ui-direction.md`）：
  - 桌面：左侧分组导航宽约 208px、吸顶；项高 40px、`rounded-ctl`、18px 图标 + 15px 中字重文字；当前项 `--card` 底加轻阴影、图标用 `--accent-text`，其余 `--text-2`，悬停 `--fill` 底。右侧内容单列、最宽约 720px，一次只显示一个分组。
  - 手机：单列长页，顶部吸附一排横向可滑的分组锚点（高 32px 全圆角、`--fill` 底、14px 文字加 16px 图标），背后用 `--bg` 85% 加毛玻璃；卡片自带标题的分组不再加分组小标题，避免重复；「分类与商户」卡片的行标题就是组名，它的分组小标题只给读屏（`sr-only`），工单 10 审查修。当前锚点随滚动更新（锚点条下方一段视口里最靠上的分组），用 `--accent-soft` 底 + `--accent-text` 字高亮并带 `aria-current`；基线没有这一项，工单 08 审查时编排方决定加上（2026-12-08）。
  - 当前分组写在网址 `section` 参数（`personal`…`admin`；没有或不认识时取第一组，非管理员没有 `admin`）。分组 id 与设置页链接只在 `shared/settings.ts` 定义（`SETTINGS_SECTIONS`、`settingsLink`），前端导航与服务端提醒、推送共用（汇率拉取失败 `fx`、备份失败 `admin`、渠道类 `notify`），`tests/settings-sections.test.ts` 检查服务端不手写 `/settings` 地址。手机上网址里的分组一变（进入、点锚点、从提醒跳到同页别的组）就滚到该组。
  - 两种布局是同一棵树，只靠 `md:` 断点切换（桌面把非当前组 `md:hidden`），切组或改窗口宽度都不重挂载、各组输入不丢（`src/pages/Settings.tsx:84`；e2e：桌面切到「管理」再回「通知」时 Bark 已填的 key 还在 `e2e/flows.spec.ts:1622`，汇率翻到上个月后切到手机宽度仍停在该月 `:1091`；分组导航与锚点 `:935`、`:973`）。
- **筛选收拢**（同上，交易页方案 B）：
  - 一行常驻：搜索框（手机占满一行）、日期按钮（日历图标 + 当前范围 + 下箭头，弹层里是常用范围加自选）、「筛选」按钮（有条件时变主按钮，内嵌白色 25% 底的数量角标）。手机上日期与筛选两个按钮各占半行。
  - 其余条件进面板：桌面 `Popover` 宽约 380px，手机用底部滑出的 `Dialog`；底部「清除条件」（幽灵按钮）与「完成」（主按钮）。面板限高（不超出视口），条件区在面板内部滚动，底部两个按钮固定不随内容滚走（`src/pages/Transactions.tsx:228`，12-07 工单 06：来源多于 6 个时「完成」曾被挤出视口）。「全部清除」「清除条件」与「筛选」按钮上的数字只管面板条件，不动搜索词与日期（用户 2026-12-07 拍板，e2e `e2e/flows.spec.ts` 交易筛选用例检查）。
  - 单选或少量多选用切换小标签：高 32px 全圆角，未选 `--fill` 底，选中 `--accent` 底白字。
  - 选项可能很多的（来源）不平铺：收起时一行摘要框（「全部来源」/ 名称 / 「已选 N 个」），展开为 `--inset` 底的分组勾选列表，组名 12px `--text-2`、行高 36px、选中项右侧对勾；超过 6 项出现搜索框；列表限高约 288px 内部滚动；有已选来源时列表下方（限高区之外）出现「清空来源」文字链接（`--accent-text` 14px），点后清空来源选择。
  - 已选条件在列表上方排成可删标签：高 28px、`--accent-soft` 底、`--accent-text` 13px 文字、右侧 × 按钮；末尾「全部清除」文字链接。

- **液态玻璃卡**（任务 `12-08-ui-motion-liquid-glass` 动效原型，2026-12-08 用户点头；数值取自原型 `references/prototype/src/styles.css`、`app.js`）：
  - 用途：登录后开场卡、记一笔里的来源迷你卡；用户 2026-12-08 决定放宽毛玻璃限制，其他卡片以后也可以用液态玻璃（见「Common Mistakes」对应条目）。
  - 卡面：银行卡比例 1.586:1，桌面宽约 340px、手机约 280px；只放产品名「账单订阅」、小号 `billing-subscriptions`、抽象芯片与自绘几何标识；不放卡号、持卡人、有效期、CVV，不用视频和外链素材。
  - 质感：半透明玻璃（浅色 `--g-tint` rgba(255,255,255,.16)、深色 .05）；边缘折射用 SVG `feTurbulence`（fractalNoise，baseFrequency 0.010 0.014）+ `feDisplacementMap`（开场卡 scale 52、交互卡 64、记一笔迷你卡与设置页预览档 40——40 取自原型记一笔卡；实现 `src/components/GlassCard.tsx` 顶部按档位取值）经 `backdrop-filter: url()`，不支持的浏览器降级为 `blur(20px) saturate(180%)`；亮边高光、缓慢流动的光泽、2–3 层错开边缘加阴影表现厚度。背后要有可被折射的内容：以 `#0A84FF` 为主、少量青紫的柔和光斑，深色下更深。
  - 色调：清透 / 蓝 / 暖灰三种做成用户设置项（用户 2026-12-08 决定），写在 `<html data-glass-tint>`，组件只读 `--g-tint`；切换色调直接换色，**不加 `background-color` 过渡**（动效只改 transform / opacity 同样管色调，工单 01 审查硬违规）。蓝：浅 rgba(10,132,255,.17)、深 .26；暖灰：浅 rgba(176,164,150,.28)、深 rgba(160,148,134,.24)。
  - 交互：有鼠标时按指针 3D 倾斜，最大 14°，弹簧阻尼（刚度 0.08、衰减 0.8），高光点跟随（插值 0.14）；点击沿 Y 轴翻到背面，背面只有一句产品话术；触屏改为按压缩放。
  - 开场（每次打开应用都播，包括已登录状态下新开标签页；刷新页面不播；用户 2026-12-08 决定）：光斑淡入 480ms → 卡片带 3D 角度以 `--ease-spring` 升起 760ms → 高光扫过 680ms → 「账单订阅」逐字浮现（每字 70ms）→ 卡片缩小飞进总览品牌位 560ms，总览卡片 40ms 间隔升起；点任意处、「跳过」或 Esc 立即结束；减少动态效果时只做 200ms 淡入淡出。
  - 开场时间线细节（取自原型，用户 2026-12-08 确认原样写入；常量在 `src/components/Intro.tsx` 顶部，曲线在 `src/lib/motion.ts`）：光斑淡入 `BACK_IN_MS` 480；卡片 `RISE_AT` 140 起升 `RISE_MS` 760；高光 `SWEEP_AT` 740 起扫 `SWEEP_MS` 680（`EASE_SWEEP_CSS` cubic-bezier(.4,0,.2,1)）；逐字 `CHARS_AT` 880 起、每字间隔 `CHAR_STEP` 70、每字 `CHAR_MS` 420，副标题晚 `CAPTION_AFTER` 80、时长 320；名称出完停 `HOLD_MS` 600 再飞；飞行 `FLY_DUR` 560（`EASE_INTRO_FLY_CSS` cubic-bezier(.55,0,.2,1)）；卡面淡出 `FRONT_OUT_MS` 220（`EASE_IN_CSS` cubic-bezier(.4,0,1,1)），卡片晚 `CARD_OUT_AFTER` 420 淡出 160，品牌位晚 `TARGET_IN_AFTER` 440 落定 240，再过 `FINISH_AFTER` 700 结束，全程约 2.5 秒。**例外**：开场落地时总览卡片每张 240ms（`DUR_M`）、40ms 间隔，比「依次入场」的 400–420ms 短，用户 2026-12-08 决定保留。

- **页面反馈动效**（任务 `12-08-ui-motion-liquid-glass` 动效原型，2026-12-08 用户点头，基线见该任务 `ui-direction.md`；数值取自原型 `references/prototype/src/app.js`）。统一要求：只动 transform / opacity；减少动态效果时降为直接切换或 ≤200ms 淡入淡出；不阻塞下一次操作。减少动效的 ≤200ms 同样管七处之外的共用组件（轻提示、对话框、遮罩、弹层 ≤200ms，下拉选中值直接切换不带位移，加载骨架脉冲停住；工单 08 用户决定一并修）。曲线与共用时长一律引用 `src/lib/motion.ts`（`EASE_*`、`DUR_S/M/L`、`RM_FADE_MS`、`ROLL_MS`），只属于一处的时长写成该文件顶部具名常量；由 `tests/conventions.test.ts`「动效的曲线与时长不手写」强制。「减少动效」账号设置返回前先按本机 localStorage `bs.reduceMotion` 上次的值（`src/lib/theme.ts`），免得首屏先播一段完整动效。
  - 依次入场：同组元素间隔 40ms（总览卡片）到 50ms（草稿行）、90ms（期次格子），单个元素 400–420ms、`--ease-out`（例外：开场落地时总览卡片 240ms，见「液态玻璃卡 · 开场时间线细节」）。
  - 草稿箱批量确认：选中行按 50ms 间隔收拢（260ms），金额小胶囊沿弧线飞向页头「已入账 N 条」计数胶囊（620ms，cubic-bezier(.45,0,.25,1)）；计数逐位滚动，胶囊放大回弹一次（360ms）后出现对勾（计数胶囊淡入 `PILL_FADE_MS` 200；普通丢弃收起 240ms，用户 2026-12-08 确认原样写入）（`ok-soft` 底配 `text-ok-text`，`--ok` 在浅色下作文字对比度不够）；剩余行用 FLIP 平滑上移（320ms）。没有确认过时胶囊不显示：第一枚金额落地前只有透明、读屏隐藏的落点。只认领本次确认请求真正入账的行——同批里被丢弃的行先标记、走原有丢弃效果，不飞不计；修改/删除提议不计数。飞行中的金额小胶囊白字用 `--accent-strong` 底。实现 `src/pages/Drafts.tsx`。
  - 统计图表：进入视口时条形从 0 长出、金额从 0 滚动到目标值；切换月份时条形长度过渡，排序变化用 FLIP 换位，数字滚动过渡，不整块重绘。实现：`src/lib/motion.ts` 的 `useGrow`（只改 scaleX/scaleY，`GROW_MS` 640ms；负值柱 transform-origin 在零线向下长；值归零再出现时从 0 长）与 `useRolling`（`Money rolling="appear"`：进入视口后才滚，滚动数字 `aria-hidden`、旁边放读屏专用最终值）；RankBars 换位用 motion `layout="position"`（`SWAP_S` 0.46s），月度柱按 50ms 错开。统计页的 `useTrend` / `useCategoryShare` 用 `placeholderData: keepPreviousData`：切换范围、来源时保留上一份数据平滑过渡，只有第一次加载显示骨架；图表组件不要用依赖范围的 `key` 强制重挂。顶部四个总额不从 0 滚。
  - 导入解析：结果以小票形式逐行打出（每行纸条下推 280ms、文字淡入 200ms），打完后「新增 / 跳过 / 疑似重复」三个数字依次滚出（320ms），疑似重复用 `--warn` 加图标（出纸 `PAPER_MS` 420、首行 `FIRST_LINE_AT` 460、行间隔 `LINE_GAP` 300、纸条下推 `LINE_PUSH_MS` 280、文字晚 `LINE_FADE_AT` 60 淡入 200、统计晚 `STATS_AFTER` 360 起、间隔 `STAT_GAP` 180、每格 320，用户 2026-12-08 确认原样写入；实现里「之前导入过，跳过」大于 0 时 `--warn` 加三角图标）。实现 `src/pages/Import.tsx`：数据来自预览接口 `sample`（最多 8 条、只含将进草稿箱的交易、账单原顺序；超过 8 条末行写「前 8 条 · 共 N 条」）；DOM 与读屏保持账单原顺序、表头在前，视觉上「新行在出票口下方」用 `flex-col-reverse`；用隐形 `aria-hidden` 完整小票占住最终高度防跳动；原有 6 个统计格保留，数字用 `Money rolling="appear"`（滚 500ms，每格淡入上移 320ms）；锯齿下缘到舞台底 ≥24px。小票令牌：`--paper`、`--paper-ink-2`（浅 #6e6e73 / 深 #aeaeb2，12px 字 ≥4.5:1）、`--paper-sep`、`--printer`、`--slit`（`src/index.css`，浅色约 :100、深色约 :158）。
  - 订阅期次：进入视口时格子从左到右点亮（90ms 间隔）；「今天扣费」格子的蓝色描边脉冲两次（900ms，该行开始入场后 `PULSE_AFTER` 280ms 起）；跳过某期时格子翻面（160ms + 300ms），灰色圆形「已跳过」印章带轻微旋转以 `--ease-spring` 落下（460ms，延迟 160ms），撤销翻回；印章不用红色。实现 `src/pages/SubscriptionDetail.tsx`：真实页面是竖向期次列表（各行按 90ms 依次淡入点亮）；所有已跳过的期都显示印章（持续状态），只在请求成功后播放；印章绝对定位、下面垫隐形同款标签占位，跳过前后行高不变（e2e 在 1440 与 390 断言）；桌面印章约 48–60px，手机 390 缩到 44px、字号 11px、下沿可越过分隔线约 4px——**印章字号低于 13px 是用户 2026-12-08 接受的例外**（装饰图形，状态文字读屏照读）；印章文字 `--text-2`（浅 5.07:1、深 4.85:1）。读屏靠印章文字与轻提示：跳过「已跳过 … 这一期」、撤销「已撤销跳过 <订阅名> <日期> 这一期」（`t.result.unskipped`）。跳过与撤销共用一个按钮位置，焦点不丢。已到期或进入提醒范围的期在「跳过」前多一个主按钮「已支付」（`Check` 图标），标记后同一位置换成次按钮「撤销」（`Undo2`）；手机上这两类按钮换到该行第二行，见前端 quality-guidelines 规则表（12-09 工单 01）。
  - 记一笔保存：来源迷你卡（写当前来源名称，没有来源时用默认名称；换来源时名称淡出淡入）点「保存」立即向右滑过并回位（300ms）带一道高光，与请求并行；成功后对话框照常立即关闭、用原有的「已记一笔…」轻提示，**不做连续记账**（不清空金额、不保持对话框，PRD 决定）；失败时卡片回位、照常报错。卡后小舞台垫一层低透明度蓝色光晕（#0A84FF 为主）供折射，不是整屏光斑（用户 2026-12-08 决定）；卡上说明字 ≥13px 用主文字色并垫淡暗光（`--text-2` 在三种色调下实测浅色最低 3.30、深色最低 1.68:1，不够 4.5:1；工单 08 实测改后浅 11.06、深 4.58:1）。换来源时名称淡出 `NAME_OUT_MS` 120、淡入 240；刷卡 `SWIPE_MS` 300，刷卡高光用 `EASE_OUT_KEYWORD`。设置页预览卡背后垫同样的蓝色光晕。手机 390 上卡片缩到约 136px 宽、与来源和商户并排，卡片区约 100px 高，默认状态「保存」「取消」在首屏（e2e 断言）。实现 `src/components/QuickAdd.tsx`。
- **订阅页筛选与多形态视图**（任务 `12-11-sub-filter-views-icons` 原型，2026-12-11 用户点头，基线见该任务 `ui-direction.md` 与 `references/prototype/index.html`）：
  - **动态总览卡**：月均 / 年化 / 条数 + 分类支出迷你比例条随当前筛选实时联动；筛选生效时标注占全部月均百分比；已取消订阅默认隐藏、开启后可查但不计入总览支出。
  - **渐进收拢筛选栏**：即时搜索 + 智能视角胶囊（`ToggleChips`）+「更多筛选」毛玻璃弹层（`.glass.glass-pop`，含分类、付款来源、周期、币种、包含已取消）+ 已选条件可删标签行（`FilterTags`）+ 排序与分组。
  - **4 种视图形态**（顶部分段控件一键切换，共享同一份筛选结果）：
    1. **精炼列表**：子网格对齐，支持按状态 / 分类 / 付款来源 / 周期分组、折叠与组内月均小计，行内展示周期进度与「已支付 / 撤销」。
    2. **成本 Bento 墙**：按 `monthlyCNY` 权重大小错落排布（高月费项占 2 列、中等占 1 列），配大尺寸图标、极淡品牌氛围微光、占总月均百分比进度条、倒计时与快捷「已支付」。
    3. **续费日历 & 年付节奏**：周一开头月历格内落迷你图标堆叠与当日总额，点选日期展开当日明细；配全年 12 个月扣费节奏条高亮大额年付月份。
    4. **付款来源泳道**：按付款来源分区，每组顶部以迷你账户/卡面头展示名称、尾号、绑定数量、月均合计与占比。

---

## Icons and Imagery

<!-- Which icon set, stroke width and size; rules for illustrations and photos -->

- 图标：lucide 风格线性图标（正式实现用 lucide-react），常规 20px。
- 不使用苹果商标、SF Symbols、任何品牌 logo；头像用首字圆形。
  - **2026-12-11 用户确认放宽（订阅图标升级，任务 `12-11-sub-filter-views-icons`）**：`SubIcon` 升级为「精致新图标」——iOS 连续曲率大圆角 + 柔和双色微渐变底 + 1px 顶部微高光内描边 + 轻盈投影，内置常见订阅品牌感内联 SVG 矢量图形与生活/自定义类双色语义矢量图形（全离线内联 SVG，不外链图片）；头像仍用首字圆形。
- 不用插画和照片充当装饰；空状态用图标 + 一句话 + 一个主操作。

---

## Common Mistakes

<!-- Visual inconsistencies your team has shipped: off-scale colors, one-off buttons, cramped mobile layouts -->

- 用左侧侧栏做主导航：用户明确认为像后台管理系统（2026-12-05），已改为顶部悬浮胶囊。
- 把红色用于支出或草稿角标：红色只留给危险操作。
- 导航背后的渐隐底衬做成毛玻璃：底衬只用页面底色渐变（`.scrim-top` / `.scrim-bottom`），不加 `backdrop-filter`，毛玻璃仍只用于下一条列出的地方。
- 到处使用毛玻璃：普通毛玻璃（`--glass` / `glass-pop`）只用于顶部胶囊、底部标签栏和弹出层（含对话框、下拉菜单、轻提示）；手机顶栏滚动后变毛玻璃，来自已点头的原型说明（PROTOTYPE-NOTES「手机」一节）。除两条导航外都叠 `glass-pop`，见色表。卡片想要玻璃质感时用「液态玻璃卡」规格（Key Components），这一放宽由用户 2026-12-08 决定（原规定是卡片一律不用玻璃）。
- 同一张卡片里多列的列表行各自算列宽：列宽随行内标签长短变，「扣款来源」「下次扣费」等列上下错开（订阅列表，工单 10 修）。卡片里的 `ul` 定列模板，行用 `grid-cols-subgrid` 共用列宽。
- 草稿行的字段标签写法不一：来源下拉前只有图标、分类下拉前是文字「分类」，两个下拉宽度也不同。统一为文字标签 + 168px 等宽下拉（`src/pages/Drafts.tsx`）。同类卡片的按钮顺序也统一：主操作在前、「丢弃」在后（修改 / 删除提议与普通草稿一致）。
- 试用状态颜色不一：订阅期「N 天后试用结束」曾是蓝色，统计页「试用中 · 按正价」是橙色。试用相关一律 `warning`（`--warn-soft` 底、`--warn-text` 字），由 `server/domain/periods.test.ts` 检查。
- 状态只靠颜色或小圆点：提醒中心未读除蓝点和加粗外，标题前带读屏文字「未读，」（`src/components/Shell.tsx`）。
- 把表单报错、失败提示做成红色（P1 评审）：改用 `--warn`。
- 动效阻塞操作或忽略「减少动态效果」。
- 分类路径分隔符不统一：服务端 `categoryPath` 与 CSV 导出用「/」，视觉基线与规则行下拉用「·」。用户 2026-12-07 决定保持现状，新界面沿用服务端的「/」，规则行下拉例外。
