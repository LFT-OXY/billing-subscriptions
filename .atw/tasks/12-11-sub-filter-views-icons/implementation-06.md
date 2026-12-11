# 工单 06 实施与取证记录

## 边界与实现

- 只实施 `06-mobile-overview-hint-wrap.md`：手机总览卡三列说明不在词中间断开。
- 做法：五条说明在消息目录 `shared/i18n/zh-CN-ui.ts:53` 改为词块数组（`['不含', '已取消']` 等），`src/pages/Subscriptions.tsx:120` 每块渲染成 `whitespace-nowrap` 的 span，块与块之间照常可换行。字号仍为 13px，列宽比例（条数列 0.62 份）不变，桌面不受影响。
- 没选的做法：只放宽条数列。「符合当前筛选条件」（约 104px）和「当前筛选范围内的月均」（约 130px）在 390 下哪一列都排不下一行，光改列宽仍会在词中间断开，还会挤压金额列。
- 连带：`capture-03.mjs:119` 的 `getByText('全部订阅', exact)` 现在会同时命中口径胶囊和新的词块 span，所以改成 `.first()`。

## 测试（缺陷修复，先复现）

- 自动检查：`e2e/flows.spec.ts:40` `expectOverviewHintsWhole`，在「订阅页改版」用例的 390 轮里，默认和搜索筛选两种状态各调用一次。它逐字量出换行位置，对照 `:31` 按文案手工切出的词界，同时断言字号不低于 13px、三列同一行、无横向溢出。
- 红灯（修复前，`pnpm exec playwright test -g "首次部署|订阅页改版"`）：`「不含已取消」在词中间断行`，Expected `[]`，Received `[4]`，即「不含已取 / 消」。
- 绿灯（修复后，同一命令）：2 passed。

## 取证（`capture-06.mjs`，沿用工单 03 的造数）

- 390 默认：全部订阅折算月均｜按 12 个月累计｜不含 / 已取消（均为 13px），无溢出。
- 390 筛选（7 天内扣费）：当前筛选范围内的 / 月均｜按 12 个月累计｜符合 / 当前筛选 / 条件，无溢出。
- 1440 默认：三列说明各占一行。整屏与 `03-subs-list-default-light-1440x900.png` 逐像素比对，差异为零。
- 截图：`screenshots/06-subs-overview-{default,filtered}-light-390x844.png`、`06-subs-overview-card-*`、`06-subs-overview-default-light-1440x900.png`；对比图 `screenshots/06-overview-{default,filtered}-compare-390/page-compare.png`，对照的是视觉基线「订阅页 · 手机端」。基线自身的条数列说明也是两行，而且断在词中间（「有效订 / 阅」）。

## 审查

- 三个维度都没有硬违规。已修：capture-06 开头从 capture-03 复制来的错误用法行；`var page` 改成按参数传入。
- 有意不改：e2e 切词比实现的词块细。期望值来自文案本身的词界，不取自实现，避免测试变成同义反复。
- 交用户定：筛选态条数列的说明占 3 行，三列底边不齐（视觉审查认为是品味问题，不是缺陷）。
