# 工单 03 实施与取证记录

## 边界与实现

- 只实施 `03-subs-filter-overview-and-list.md`：动态总览卡、筛选栏、视图分段控件（只接入精炼列表，其余三种禁用，工单 04 接入）、精炼列表。预览抽屉与新增 e2e 属于工单 05。
- 新纯逻辑（`src/lib/subscription-view.ts`）：`readSubView` 第三参 `storedView`、`subFilterTags` / `removeSubFilter` / `clearSubFilters` / `moreFilterCount`、`cycleProgress`，并导出枚举表。
- 页面：`src/pages/Subscriptions.tsx` 重写；网址同步用 `replace`，与交易页一致；视图偏好键 `bs.subView`；未接入的视图按 `list` 处理、不写网址。
- 共用件：交易页的 `FilterPanel` / `useDesktop` 抽到 `src/components/filters.tsx`（范围外改动，交易页行为不变，理由：订阅页「更多筛选」与它是同一个控件）；`Segmented` 选项支持 `disabled`；`common.tsx` 导出 `weekday`。
- 行内「已支付 / 撤销」：新 `MarkPaidToggle`；e2e 原断言「点后按钮消失、焦点回行链接」改为「同位置换成撤销、焦点在撤销上」，依据工单「标记后同位置变为『撤销』，焦点不丢」。`MarkPaidButton` 只剩钱包卡使用，去掉了无人传的 `onDone`。
- 实现判断：分类比例条按设计规范用单一蓝分档透明度，不用原型多色；总览金额字号低于规范「关键金额」上限（三列放不下）；连续多期逾期时，标记后该位置停在「撤销」这一期，下一期要离开页面或刷新后才能在列表标记（单个按钮位置的取舍）；年付等远期订阅接口不返回下一期时「下次扣费」显示「—」（接口现状，未在前端推算）。

## TDD 与验证

- 纯逻辑 7 条新测试先写，空壳首跑 7 条都在自身断言失败（`/tmp/billing-03-red-a.log`）。「URL 显式 view 优先」「无记录为 list」两处断言在空壳上本就成立（沿用原有行为），同一测试的首条断言先红。
- 审查修复的缺陷（自动记账订阅撤销后按钮卡在「撤销」）：先在 `capture-03.mjs` 写复现检查，用审查前版本跑，在自身断言 `1 !== 0` 失败（`/tmp/billing-03-fix-red.log`），修复后通过。
- `capture-03.mjs` 交付前连续 3 次：16/16、16/16、16/16（`/tmp/billing-03-capture-run{1,2,3}.log`）。
- 最终 `pnpm build && pnpm test:all`：Vitest 35 个文件 695 条、Playwright 43 条全部通过（`/tmp/billing-03-final-tests.log`）。没有安装提交钩子，由主会话直接跑全套。

## UI 证据（`screenshots/`，不入 git）

- `03-subs-list-default-light-1440x900.png`（及 `-full`）、`03-subs-list-due7d-source-light-1440x900.png`、`03-subs-list-default-light-390x844.png`（及 `-full`）、`03-subs-row-undo-light-390x844.png`、`03-subs-empty-nomatch-light-{1440x900,390x844}.png`、`03-subs-empty-first-light-{1440x900,390x844}.png`。
- 对比图：`03-list-compare-1440/page-compare.png`、`03-filtered-compare-1440/page-compare.png`（对照「订阅页 · 精炼列表」），`03-mobile-compare-390/page-compare.png`（对照「订阅页 · 手机端」）。输入是已渲染页面的静态快照，manifest / favicon 404 是快照产物。全部在审查修复后重截。

### 逐元素对照（订阅页 · 精炼列表 / 手机端）

| 元素 | 原型 | 实际 | 状态 |
| --- | --- | --- | --- |
| 页头 | 眉题「固定支出」+ 标题 + 副标题 + 右侧「自动续费已开启」 | 标题 + 副标题（总数与最近扣费日 / 筛选条数与月均）+「添加订阅」 | 偏差：去掉眉题与无数据来源的状态点 |
| 总览卡标题 | 眉题「动态总览」+「本月固定支出」 | 只留「本月固定支出」+ 口径胶囊 | 偏差：减法 |
| 总览金额 | 约 40px | `clamp(26px,2.2vw,32px)`，手机 17px | 偏差：三列放不下十位数金额 |
| 分类比例条 | 多色（灰、蓝、橙、绿） | 单一蓝按排名降透明度 | 偏差：设计规范单一系列只用 #0A84FF |
| 筛选栏 | 搜索、6 胶囊、更多筛选；排序 / 分组 / 视图 | 一致；手机排序、分组去掉文字前缀 | 一致；手机偏差为防截断 |
| 列表 | 表头、组头（条数 + 组内月均）、行内进度、状态胶囊 | 一致；状态列只放一个标签 | 一致 |
| 分类小角标 | 图标右下角 | 无 | 沿用工单 01 决定 |
| 原型浮动工具条、假状态栏 | 有 | 无 | 原型演示件，非产品界面 |

动效：没有新增；组头箭头旋转只改 transform，减少动效时由全局 1ms 规则处理。零件库：没有查（只复用项目已有 `ToggleChips`、`FilterTags`、`SourcePicker`、`Segmented`、`Select`、`Switch`），未借零件。手机方面只核对了 390 模拟与代码，真机渲染待确认。

## 取证事故

- 审查前重出对比图时，zsh 不按空格拆分 `set -- $a`，`rm -rf $T/screenshots/$2` 的 `$2` 为空，删掉了整个 `screenshots/`（不在 git，本机无快照）。用户 2026-12-11 选定处理：重跑 `capture-03.mjs` 与 `capture-02.mjs` 重出本票与工单 02 的证据；工单 01 的截图与 `capture-01.mjs`、`capture-before-01.mjs` 无法恢复，留给验收时的全应用截图覆盖。
