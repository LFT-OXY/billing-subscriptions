# 前端组件库调研：shadcn/ui、beUI、Animate UI

调研日期：2026-12-05。只读，未安装任何包（仅 `npm view` 查询）。shadcn 信息经 Context7 与官网 changelog 交叉确认。

## 各库事实

### shadcn/ui（ui.shadcn.com，github.com/shadcn-ui/ui）

- shadcn CLI 从 registry 复制源码，无运行时依赖包。MIT，13 万 star。CLI `shadcn@4.24.1`（2026-12-04），仓库 12-05 仍有提交。
- 底层 primitives 三选一：2026-07 起新项目默认 **Base UI**，Radix 继续完整支持，同月加入 React Aria；`init -b base|radix|aria`（changelog：2026-07-base-ui-default、2026-07-react-aria）。
- 新项目默认 Tailwind v4 + React 19；CLI 模板含 next、vite、start（TanStack Start）、react-router、laravel、astro。
- Chart 基于 **Recharts v3**（官网锁 3.8.0），颜色写 `var(--chart-1)`；表格 TanStack Table；日期 react-day-picker v9；命令面板 cmdk；Toast sonner。选 Base UI 时 Drawer/Sheet/Toast 直接用 `@base-ui/react`。
- 动画为纯 CSS（tw-animate-css）；仅 shimmer、trace 等少数处有 reduced-motion 处理；键盘可达性靠底层 primitives。

### beUI（beui.dev，github.com/starc007/ui-components）

- shadcn registry 安装 `@beui/<名称>`，复制源码，官方声明"没有运行时 beui 包"。MIT（另有付费 Pro，单独授权）。2.1k star，最近提交 2026-12-04；Release 只发到 v0.2.0（2026-06），组件持续更新。
- Tailwind v4 + `motion/react`。弹层与焦点自研（focus-trap、scroll-lock、floating-ui），不依赖 Radix/Base UI。图表自绘 SVG（line-chart 依赖仅 clsx、lucide-react、motion）。组件标 `"use client"`。官网跑在 TanStack Start + Vite。
- 抽查 drawer、command-palette、toast、sortable-list、number-ticker：均用 `useReducedMotion`，有 role/aria 与键盘逻辑；仓库有 jest-axe 测试。文案可经 `labels` 传入，便于汉化。

### Animate UI（animate-ui.com，github.com/imskyleen/animate-ui）

- v2（2026-10-18）改为 npm 包 `@animate-ui/react`（当前 2.4.6）。`@animate-ui/cli animate all` 改写项目中 shadcn 组件的 primitive 引入，并删除被 Motion 取代的 CSS 动画类。背景、图标、按钮仍为 registry 源码。5.3k star，最近提交 2026-11-30。
- **许可证 MIT + Commons Clause，非标准 SPDX**（GitHub 显示 Other）：可作为应用一部分使用（含商用），不能单独出售或再分发组件本身。
- 依赖：React ^19、**motion ^14.0.0**；radix-ui / @base-ui/react / react-aria-components 按底层三选一。
- 文档承诺：系统开启"减少动态效果"时自动改为原地淡入或直接切换；键盘操作不等动画结束；焦点与 ARIA 沿用原库。`AnimateUIProvider` 可统一调节速度（`tempo`）与降级策略（`reducedMotion`）。提供 TanStack Router / React Router 页面转场。

## 兼容性表

| | React | Tailwind | 底层 primitives | 动画 | 许可证 | 分发方式 |
|---|---|---|---|---|---|---|
| shadcn/ui | 19 | v4 | Base UI（默认）/ Radix / React Aria | CSS | MIT | registry 复制源码 |
| beUI | 19（是否兼容 18 未核实） | v4 | 自研 | motion（官网 ^12，registry 不锁版本） | MIT（Pro 另计） | registry 复制源码 |
| Animate UI | ^19 | 包本身无样式；registry 部分 v4（推断） | 为三种底层加动画 | motion ^14 | MIT + Commons Clause | npm 包 + CLI 改写 + registry |

## 按页面归类的可用组件

- **全局框架**：shadcn Sidebar、Command（animate-ui 滑动高亮）；beUI 命令面板（虚拟列表、模糊搜索）、主题切换（View Transition 整页揭开）；animate-ui 页面转场。
- **账户 / 仪表盘**：数字动画 beUI number-ticker / digit-swap / animated-number 或 animate-ui sliding-number / counting-number；beUI sparkline；shadcn Skeleton、Empty。
- **交易列表**：shadcn Data Table 或 dashboard-01 区块（dnd-kit 行拖拽）；beUI Table（虚拟化 1 万行、列宽调整与重排、骨架行、单元格编辑）；详情用 Sheet/Drawer。
- **草稿箱审核**：beUI swipeable-list（左右滑通过/驳回）、hold-action-button（长按确认）、stateful 按钮（加载→成功/失败）、sortable-stack（可撤销）；animate-ui pinned-list。
- **订阅日历 / 扣费核对**：shadcn Calendar、日期范围；beUI date-range-picker（快捷预设）、heat-calendar、timeline、status-icon / animated-badge（同步中→成功/警告/失败形变）。
- **统计图表**：shadcn Chart（Recharts）；beUI line / bar / donut / treemap / **sankey（收支流向）**，换数据平滑形变。
- **设置页**：shadcn 表单经 animate-ui 加动画；beUI 颜色选择、OTP、文件上传（CSV 导入）。

## 推荐组合

- **shadcn 做底座**，并作为设计 token（OKLCH CSS 变量）唯一来源；底层用 Base UI。
- **Animate UI 做动效层**：跑一次 `animate all`，全站节奏与降级一致。
- **beUI 只挑展示型组件**：数字、图表、徽章、列表手势、加载动画。**弹层类（Dialog、Drawer、Popover、Select、Toast）统一用 shadcn + animate-ui**。
- 用 `beui.dev/r/theme.json` 补 shadcn 缺的 success、warning、border-strong、glass（官方称不改已有颜色）。

## 风险点

1. **motion 版本**：motion 15.0.0 于 2026-12-04 发布，animate-ui 要求 ^14，需锁 `motion@^14`；beUI registry 不锁版本，每次加 beUI 组件后检查 package.json。
2. **token 含义冲突**：beUI `--accent` 为青色品牌色，shadcn `--accent` 为悬停浅底；beUI 主题覆盖 Tailwind `--ease-out`，影响全站 ease-out 动画。
3. beUI 自研弹层与 Base UI 嵌套可能争夺焦点/滚动锁定（推断，未实测）。
4. animate-ui CLI 改写 shadcn 源码，之后 `shadcn add --overwrite` 会冲掉改动，需重跑 CLI。
5. beUI 会写入 `@/lib/i18n` 等文件，可能与项目同名文件冲突。
6. 交互组件均为客户端组件；Recharts 容器需给定高度；打包体积未实测。

## 对框架选型的约束

前端必须 **React 19 + Tailwind v4**；**不要求 Next.js**（Vite、TanStack Start 均官方支持）；后端选型不受影响。

## 待定的设计决定（括号内为建议默认）

1. 底层 primitives（Base UI）。
2. 动效强度（"多但克制"：节奏用 animate-ui 默认；炫技组件只放仪表盘与空状态；不引入音效；设置页提供"减少动效"开关）。
3. 主题（浅色 / 深色 / 跟随系统，默认跟随系统）——用户已确认三者都要。
4. 图表（Recharts 为主，beUI sparkline、heat-calendar、sankey 点缀）。
5. 交易表格（shadcn Data Table + 服务端分页；数千行以上再换 beUI Table）。
6. Toast（Base UI Toast + animate-ui 动画，不同时引入 sonner 与 beUI toast）。
7. shadcn 风格预设、品牌色、圆角（八种预设：Vega、Nova、Maia、Lyra、Mira、Luma、Rhea、Sera；由方向效果图决定）。
8. Animate UI 的 Commons Clause（自部署自用无问题）。
