# 设计说明：界面动效（液态玻璃开场卡与六处页面动画）

## 1. 方向

- 方向来自现有设计规范：`.atw/spec/frontend/design-system.md`（Apple 原生质感，颜色、字号、圆角、动效令牌全部沿用）。参照的现有页面：总览（钱包叠放卡片 `src/components/Wallet.tsx`）、草稿箱、统计、导入账单、订阅详情、记一笔（`QuickAdd`）。
- 用户的取舍（2026-12-08 对话）：
  - 不做来源详情页；卡片上不显示卡号、持卡人、CVV 等信息，只显示产品名「账单订阅」，一张卡做动画即可。
  - 卡片用液态玻璃效果。
  - 卡片出现的位置：登录后的开场过场（用户在三个选项里选的）。
  - 范围：卡片 + 其他页面的动画点子一起做原型。
  - 参考过一段外部 3D 圆柱轮播提示词（纯黑背景、视频卡面、自动轮播、卡背卡号 CVV），只借鉴了指针倾斜阻尼、正反面、厚度三点；视频背景、外链 CDN、卡号 CVV、自动轮播都不采用。
- 原型结论：用户看过 OpenDesign 原型后点头，原话「我觉得都可以」（2026-12-08）。七个演示区全部保留，没有提修改意见。

## 2. 页面清单（要改的地方）

| # | 位置 | 动效 |
|---|---|---|
| 1 | 登录后开场（新增的过场，不是新路由） | 光斑淡入 → 液态玻璃卡带 3D 角度弹性升起、回弹 → 高光扫过 → 「账单订阅」逐字浮现 → 卡片缩小飞进总览左上角品牌位，总览卡片按 40ms 依次升起；点任意处 / 跳过 / Esc 结束；减少动效时 200ms 淡入淡出 |
| 2 | 卡片交互（开场卡本身） | 指针倾斜（最大约 14°，带阻尼惯性）、高光与折射跟随指针、点击翻到背面（只有一句产品话术）；触屏改为按压缩放；色调清透 / 蓝 / 暖灰（原型里用来对比，正式用哪种见第 4 节待定项） |
| 3 | 草稿箱批量确认 | 选中行按 50ms 依次收拢，金额小胶囊飞向「已入账」计数，计数逐位滚动，胶囊弹一下并出现绿色对勾；其余行平滑上移 |
| 4 | 统计图表 | 进入视口时条形与金额从 0 长出；切换月份时条形平滑变长变短，排序变化用 FLIP 换位，数字滚动过渡 |
| 5 | 导入账单 | 小票从出票口逐行吐出，结束后「新增 / 跳过 / 疑似重复」三个数字依次滚出（疑似重复用 `--warn` 加图标） |
| 6 | 订阅期次 | 进入视口时期次格子从左到右依次点亮；跳过某期时格子翻面、落下灰色「已跳过」印章；撤销翻回 |
| 7 | 记一笔 | 保存后迷你玻璃来源卡做约 300ms 刷卡动作，轻提示「已记一笔」，金额清空并保持焦点，不阻塞下一次输入 |

## 3. 视觉基线

原型源：OpenDesign 项目 `project-2521`（账单订阅 · 动效原型），入口 `index.html`（同目录 `styles.css`、`app.js`）；本地副本 `references/prototype/src/`。截图由无头 Chromium 在 2026-12-08 截取，存于 `references/prototype/`，按忽略规则只在本机。

| 页面 | 状态 | 视口 | 文件位置 | 类型 | 用户看过 | 页面的源 |
|---|---|---|---|---|---|---|
| 开场 | 卡片升起中（浅色） | 1440×900，演示区 | `references/prototype/intro-card-light-1440x900.png` | 原型页面 | 是，2026-12-08 点头（原话："我觉得都可以"） | OpenDesign 项目 `project-2521` 入口 `index.html`；本地副本 `references/prototype/src/index.html` |
| 开场 | 卡片升起中（深色） | 1440×900，演示区 | `references/prototype/intro-card-dark-1440x900.png` | 原型页面 | 同上 | 同上 |
| 开场 | 结束后落到总览（浅色） | 1440×900，演示区 | `references/prototype/intro-overview-light-1440x900.png` | 原型页面 | 同上 | 同上 |
| 开场 | 结束后落到总览（深色） | 1440×900，演示区 | `references/prototype/intro-overview-dark-1440x900.png` | 原型页面 | 同上 | 同上 |
| 开场 | 卡片升起中（浅色，手机） | 390×844，单屏 | `references/prototype/intro-card-light-390x844.png` | 原型页面 | 同上 | 同上 |
| 开场 | 结束后落到总览（浅色，手机） | 390×844，单屏 | `references/prototype/intro-overview-light-390x844.png` | 原型页面 | 同上 | 同上 |
| 卡片交互 | 指针在右上角时倾斜（浅色） | 1440×900，演示区 | `references/prototype/playground-tilt-light-1440x900.png` | 原型页面 | 同上 | 同上 |
| 卡片交互 | 指针在右上角时倾斜（深色） | 1440×900，演示区 | `references/prototype/playground-tilt-dark-1440x900.png` | 原型页面 | 同上 | 同上 |
| 卡片交互 | 翻到背面（浅色） | 1440×900，演示区 | `references/prototype/playground-back-light-1440x900.png` | 原型页面 | 同上 | 同上 |
| 卡片交互 | 翻到背面（深色） | 1440×900，演示区 | `references/prototype/playground-back-dark-1440x900.png` | 原型页面 | 同上 | 同上 |
| 草稿箱 | 确认前 6 条（浅色） | 1440×900，演示区 | `references/prototype/drafts-before-light-1440x900.png` | 原型页面 | 同上 | 同上 |
| 草稿箱 | 确认前 6 条（深色） | 1440×900，演示区 | `references/prototype/drafts-before-dark-1440x900.png` | 原型页面 | 同上 | 同上 |
| 草稿箱 | 全部确认后，已入账 6 条（浅色） | 1440×900，演示区 | `references/prototype/drafts-confirmed-light-1440x900.png` | 原型页面 | 同上 | 同上 |
| 草稿箱 | 全部确认后，已入账 6 条（深色） | 1440×900，演示区 | `references/prototype/drafts-confirmed-dark-1440x900.png` | 原型页面 | 同上 | 同上 |
| 统计 | 12 月（浅色） | 1440×900，演示区 | `references/prototype/charts-dec-light-1440x900.png` | 原型页面 | 同上 | 同上 |
| 统计 | 12 月（深色） | 1440×900，演示区 | `references/prototype/charts-dec-dark-1440x900.png` | 原型页面 | 同上 | 同上 |
| 统计 | 切到 11 月、换位后（浅色） | 1440×900，演示区 | `references/prototype/charts-nov-light-1440x900.png` | 原型页面 | 同上 | 同上 |
| 统计 | 切到 11 月、换位后（深色） | 1440×900，演示区 | `references/prototype/charts-nov-dark-1440x900.png` | 原型页面 | 同上 | 同上 |
| 导入账单 | 小票打印完成（浅色） | 1440×900，演示区 | `references/prototype/receipt-done-light-1440x900.png` | 原型页面 | 同上 | 同上 |
| 导入账单 | 小票打印完成（深色） | 1440×900，演示区 | `references/prototype/receipt-done-dark-1440x900.png` | 原型页面 | 同上 | 同上 |
| 订阅期次 | 依次点亮后（浅色） | 1440×900，演示区 | `references/prototype/periods-light-1440x900.png` | 原型页面 | 同上 | 同上 |
| 订阅期次 | 依次点亮后（深色） | 1440×900，演示区 | `references/prototype/periods-dark-1440x900.png` | 原型页面 | 同上 | 同上 |
| 订阅期次 | 第 6 期已跳过盖章（浅色） | 1440×900，演示区 | `references/prototype/periods-skipped-light-1440x900.png` | 原型页面 | 同上 | 同上 |
| 订阅期次 | 第 6 期已跳过盖章（深色） | 1440×900，演示区 | `references/prototype/periods-skipped-dark-1440x900.png` | 原型页面 | 同上 | 同上 |
| 记一笔 | 保存后刷卡动作中（浅色） | 1440×900，演示区 | `references/prototype/quickadd-swipe-light-1440x900.png` | 原型页面 | 同上 | 同上 |
| 记一笔 | 保存后刷卡动作中（深色） | 1440×900，演示区 | `references/prototype/quickadd-swipe-dark-1440x900.png` | 原型页面 | 同上 | 同上 |

## 4. 验收重点与待定项

- 「减少动态效果」（系统设置或应用内开关）打开时，所有动效降为直接切换或 ≤200ms 淡入淡出，功能照常。
- 动画不挡点击：开场可随时跳过，记一笔刷卡期间可以立刻输入下一笔。
- 浅色、深色下液态玻璃都成立；不支持 `backdrop-filter: url()` 的浏览器（Safari、Firefox）降级为模糊加饱和的毛玻璃。
- 原型里发现、正式实现时要处理的：手机宽度下原型页面横向多出约 10px；原型主按钮白字配 `#0A84FF`（3.65:1），正式实现沿用规范里的处理方式。
- 用户 2026-12-08 的决定：
  - 液态玻璃卡与设计规范「毛玻璃只用于顶部胶囊、底部标签栏和弹出层」冲突：**放宽规定**，其他卡片以后也可以用液态玻璃。已改写 `.atw/spec/frontend/design-system.md` 的「Common Mistakes」对应条目并加入「液态玻璃卡」规格。
  - 卡片色调：**做成设置项**，清透 / 蓝 / 暖灰三种都保留，由用户在设置页选。
  - 开场时机：**每次打开应用都播**（包括已登录状态下新开标签页）；刷新页面不播。
  - 原型去留：**只留任务目录里的副本**（`references/prototype/src/`），主分支不加 `prototypes/` 目录，原型随任务归档。
