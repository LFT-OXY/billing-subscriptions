# Discover 结论（2026-12-06）

证据截图实际位置（原任务已归档）：`.atw/tasks/archive/2026-12/12-06-billing-p1-core/screenshots/wrapup/`；原型基线 PNG：`.atw/tasks/12-05-billing-subscriptions/references/prototype/`（17 张）。

## 1. 滚动后顶栏透明 —— 属实

- `src/components/Shell.tsx:146` 桌面 `<header>` 只是 `sticky`，滚动后只有中间 `nav` 加 `glass`，整条顶栏背后无底衬。
- 原型做法：`prototypes/billing-subscriptions/index.html:141-143`，`.topbar::before` 绝对定位 `inset: 0 0 -28px 0`，从 `--bg` 96% → 90%（62%）→ 透明的线性渐变，滚动后 `opacity: 1`，过渡 260ms。
- 手机顶栏（`Shell.tsx:166`）滚动后已有 `glass hairline`，不在此问题范围。

## 2. 手机底部标签栏压住正文 —— 原因修正

- `main` 已有 `pb-32`（128px），标签栏高约 64px、离底 12px，理论上最底内容能滚出标签栏（需实测确认）。
- 标签栏本身已是 `glass`（`Shell.tsx:179`）。真正问题：标签栏与屏幕底边之间约 12px 空隙没有底衬，正文从那里透出来（`t12-import-preview-malformed-light-390x844/page.png`）。
- **用户决定**：做「底部渐隐遮罩」——标签栏后面从屏幕底边往上垫一层由 `--bg` 渐隐到透明的遮罩，与顶栏对称；标签栏位置和样式不变。

## 3. 错误提示对比度 —— 令牌已达标

按 WCAG 相对亮度计算：

| 组合 | 对比度 |
|---|---|
| 浅色 `--warn-text #9a5600` / 白卡片 | 5.67 |
| 浅色 `--warn-text` / `--warn-soft` 叠白 | 5.05 |
| 深色 `--warn-text #ffb340` / 卡片 `#2c2c2e` | 7.81 |
| 深色 `--warn-text` / `--warn-soft` 叠卡片 | 5.28 |
| `--danger-text` 浅色白底 / danger-soft；深色卡片 | 5.79 / 4.98；6.10 |

- 表单错误渲染位置：`src/components/common.tsx:135`（13px、`text-warn-text`）。
- **用户决定**：只量不改。验收时在真实页面取色实测浅色、深色各一处并记录数字。

## 4. 导入步骤条只靠颜色 —— 属实

- `src/pages/Import.tsx:74-77`：已完成步骤只换 `bg-ok-soft text-ok-text`，内容仍是数字。
- 拟定做法（合理假设，未单独询问）：已完成步骤的数字换成对勾图标（lucide `Check`），并加读屏隐藏文字「已完成」；当前步骤保留 `aria-current="step"`。
