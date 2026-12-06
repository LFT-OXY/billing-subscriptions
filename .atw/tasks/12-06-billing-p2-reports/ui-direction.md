# P2 界面设计说明（短版）

## 1. 方向来源

不另选方向，沿用现有设计：

- 设计规范：`.atw/spec/frontend/design-system.md`（Apple 原生质感、顶部悬浮胶囊导航、系统蓝唯一操作色、红色只用于可能漏扣与危险操作）。
- 参照的现有页面：总览（卡片两栏布局、本月卡片）、交易（列表与筛选）、设置（分类区块、汇率区块）。父任务视觉基线见 `12-05-billing-subscriptions/ui-direction.md` 第 5 节。
- 图表配色（2026-12-06 用 dataviz 校验脚本验证）：支出 `#0A84FF`（系统蓝，浅深相同），收入浅色 `#1baf7a` / 深色 `#199e70`。浅色下收入色对白底 2.82:1，低于 3:1，必须同时有图例和数值标签。分类占比是单一系列，只用系统蓝。不用红绿表示收支。

## 2. 页面清单

| 页面 | 新增还是改动 | 入口 |
|---|---|---|
| 统计 | 新增页面 | 桌面顶部胶囊第 5 项；手机头像菜单（底部标签栏不变）；总览「本月」卡片「查看统计」 |
| 分类与商户（分类 / 商户 / 规则三个标签，含商户合并、拆分弹窗） | 新增页面；设置页的分类区块迁入 | 头像菜单 |
| 汇率管理（历史与批量维护） | 设置页现有汇率区块增强（不单独成页） | 设置 |

## 3. 视觉基线

| 页面 | 状态 | 视口 | 文件位置 | 类型 | 用户看过 | 页面的源 |
|---|---|---|---|---|---|---|
| 统计 | 主状态，近 12 个月，选中 11 月（浅色，整页） | 1440×900，整页 | `references/reports-light-1440x900.png` | 原型页面 | 是，2026-12-06 点头（原话："都没问题，按你推荐的来"） | 一次性分支 `prototype/billing-p2-reports`（提交 3ccd31f） `src/pages/prototype/`，地址 `/prototype/reports` |
| 统计 | 月度收支切到表格视图（浅色） | 1440×900，单屏 | `references/reports-table-light-1440x900.png` | 原型页面 | 是，2026-12-06 点头（原话："都没问题，按你推荐的来"） | 一次性分支 `prototype/billing-p2-reports`（提交 3ccd31f） `src/pages/prototype/`，地址 `/prototype/reports`，点「表格」 |
| 统计 | 空状态（浅色） | 1440×900，单屏 | `references/reports-empty-light-1440x900.png` | 原型页面 | 是，2026-12-06 点头（原话："都没问题，按你推荐的来"） | 一次性分支 `prototype/billing-p2-reports`（提交 3ccd31f） `src/pages/prototype/`，地址 `/prototype/reports?state=empty` |
| 统计 | 主状态（浅色，整页） | 390×844，整页 | `references/reports-light-390x844.png` | 原型页面 | 是，2026-12-06 点头（原话："都没问题，按你推荐的来"） | 一次性分支 `prototype/billing-p2-reports`（提交 3ccd31f） `src/pages/prototype/`，地址 `/prototype/reports` |
| 分类与商户 | 分类标签（浅色） | 1440×900，单屏 | `references/catalog-categories-light-1440x900.png` | 原型页面 | 是，2026-12-06 点头（原话："都没问题，按你推荐的来"） | 一次性分支 `prototype/billing-p2-reports`（提交 3ccd31f） `src/pages/prototype/`，地址 `/prototype/catalog?tab=categories` |
| 分类与商户 | 商户标签，勾选 2 个（浅色） | 1440×900，单屏 | `references/catalog-merchants-light-1440x900.png` | 原型页面 | 是，2026-12-06 点头（原话："都没问题，按你推荐的来"） | 一次性分支 `prototype/billing-p2-reports`（提交 3ccd31f） `src/pages/prototype/`，地址 `/prototype/catalog?tab=merchants` |
| 分类与商户 | 合并 2 个商户弹窗（浅色） | 1440×900，单屏 | `references/catalog-merge-dialog-light-1440x900.png` | 原型页面 | 是，2026-12-06 点头（原话："都没问题，按你推荐的来"） | 一次性分支 `prototype/billing-p2-reports`（提交 3ccd31f） `src/pages/prototype/`，地址 `/prototype/catalog?tab=merchants`，点「合并 2 个商户」 |
| 分类与商户 | 规则标签（浅色） | 1440×900，单屏 | `references/catalog-rules-light-1440x900.png` | 原型页面 | 是，2026-12-06 点头（原话："都没问题，按你推荐的来"） | 一次性分支 `prototype/billing-p2-reports`（提交 3ccd31f） `src/pages/prototype/`，地址 `/prototype/catalog?tab=rules` |
| 分类与商户 | 商户标签（浅色，整页） | 390×844，整页 | `references/catalog-merchants-light-390x844.png` | 原型页面 | 是，2026-12-06 点头（原话："都没问题，按你推荐的来"） | 一次性分支 `prototype/billing-p2-reports`（提交 3ccd31f） `src/pages/prototype/`，地址 `/prototype/catalog?tab=merchants` |
| 分类与商户 | 规则标签（浅色） | 390×844，整页 | `references/catalog-rules-light-390x844.png` | 原型页面 | 是，2026-12-06 点头（原话："都没问题，按你推荐的来"） | 一次性分支 `prototype/billing-p2-reports`（提交 3ccd31f） `src/pages/prototype/`，地址 `/prototype/catalog?tab=rules` |

- 深色主题未截图（主题跟随账号设置，截图脚本未切换）；正式实现时补深色取证。
- 汇率管理没有原型：按决定放在设置页内增强现有汇率区块，属于在现有页面内改动。

## 4. 验收重点

- 统计页图表：每月收入、支出成对柱，图例 + 悬停提示 + 选中月份的数值标签；只有一条纵轴；表格视图可切换。
- 分类占比用横向条形排行，大类可展开到子类；不用饼图。
- 统计口径的说明可见（转账不计、退款冲减、余额调整单列、外币估算标注）。
- 桌面 1440、手机 390 都要可用；手机端不加第 5 个底部标签。
- 空状态：没有交易时统计页显示图标 + 一句话 + 「导入账单」主操作。

## 5. 决定记录

- 2026-12-06 用户同意做关键页面原型（原话："要"），看过原型后全部认可，9 个需求问题均按推荐（原话："都没问题，按你推荐的来"）。
- 原型分支 `prototype/billing-p2-reports` 只作一手资料，不合入主分支；正式界面由 atw-ui 按本说明重新实现。
