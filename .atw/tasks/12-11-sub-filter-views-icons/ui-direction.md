# UI 方向说明：订阅页筛选、多形态视图与图标升级

## 1. 方向来源与用户确认结论

- 沿用项目既有视觉方向：**Apple 原生质感**（`.atw/spec/frontend/design-system.md`）。
- 参照现有页面：`src/pages/Subscriptions.tsx`、`src/components/filters.tsx`、`src/components/Shell.tsx`、`src/components/common.tsx`。
- **2026-12-11 用户确认结论**（看过 OpenDesign 原型 `sub-filter-views-icons-proto` 后点头）：
  - **视图形态**：4 种视图形态全部保留（精炼列表 / 成本 Bento 墙 / 续费日历 & 年付节奏 / 付款来源泳道），通过顶部分段控件无缝切换，共享同一套筛选结果与动态总览卡。
  - **订阅图标**：采用**精致新图标**方案（iOS 连续曲率大圆角 + 柔和双色渐变底 + 1px 顶部玻璃高光内描边 + 居中高辨识度内联 SVG 品牌感矢量 / 语义双色图形），替代旧版纯平单色首字方块。
  - **筛选与联动**：即时搜索 + 智能视角胶囊 +「更多筛选」毛玻璃弹层（分类、付款来源、周期、币种、包含已取消）+ 已选条件可删标签行 + 排序/分组 + 顶部总览动态联动小计与占比。

## 2. 页面清单

- **订阅页（`/subscriptions`）整体改版**：
  - 顶部动态总览卡（月均 / 年化 / 条数 + 分类支出迷你比例条，随筛选联动并标注占全部月均百分比；已取消项可查但不计入支出）。
  - 筛选控制栏（搜索、智能视角胶囊、更多筛选 Popover、FilterTags、排序、列表分组方式）。
  - 4 种主视图：精炼列表（List）、成本 Bento 墙（Bento）、续费日历 & 年付节奏（Calendar）、付款来源泳道（By Source）。
  - 交互细节：行内/卡内「已支付 / 撤销」、分组折叠与组内月均小计、点击订阅项进入详情（正式实现沿用现有 `/subscriptions/:id` 详情页或快捷预览，具体在 `prd.md` 明确）。
  - 双端与双主题：桌面（1440×900）与手机（390×844），浅色与深色模式。

## 3. 视觉基线

| 名称 | 状态 | 视口 | 文件位置 | 类型 | 用户看过 | 页面的源 |
|---|---|---|---|---|---|---|
| 订阅页 · 精炼列表 | 默认 / 浅色 / 精致新图标 | 1440×900（首屏） | `.atw/tasks/12-11-sub-filter-views-icons/references/subs-list-1440x900.png` | 原型页面 (prototype page) | 已看过并点头（2026-12-11） | OpenDesign `sub-filter-views-icons-proto` (`index.html`)；本地副本 `.atw/tasks/12-11-sub-filter-views-icons/references/prototype/index.html` |
| 订阅页 · 成本 Bento 墙 | Bento 视图 / 浅色 | 1440×900（首屏） | `.atw/tasks/12-11-sub-filter-views-icons/references/subs-bento-1440x900.png` | 原型页面 (prototype page) | 已看过并点头（2026-12-11） | OpenDesign `sub-filter-views-icons-proto` (`index.html`)；本地副本 `.atw/tasks/12-11-sub-filter-views-icons/references/prototype/index.html` |
| 订阅页 · 续费日历 & 年付节奏 | 日历视图 / 浅色 | 1440×900（首屏） | `.atw/tasks/12-11-sub-filter-views-icons/references/subs-calendar-1440x900.png` | 原型页面 (prototype page) | 已看过并点头（2026-12-11） | OpenDesign `sub-filter-views-icons-proto` (`index.html`)；本地副本 `.atw/tasks/12-11-sub-filter-views-icons/references/prototype/index.html` |
| 订阅页 · 付款来源泳道 | 来源泳道 / 浅色 | 1440×900（首屏） | `.atw/tasks/12-11-sub-filter-views-icons/references/subs-source-1440x900.png` | 原型页面 (prototype page) | 已看过并点头（2026-12-11） | OpenDesign `sub-filter-views-icons-proto` (`index.html`)；本地副本 `.atw/tasks/12-11-sub-filter-views-icons/references/prototype/index.html` |
| 订阅页 · 成本 Bento 墙（深色） | Bento 视图 / 深色 | 1440×900（首屏） | `.atw/tasks/12-11-sub-filter-views-icons/references/subs-bento-dark-1440x900.png` | 原型页面 (prototype page) | 已看过并点头（2026-12-11） | OpenDesign `sub-filter-views-icons-proto` (`index.html`)；本地副本 `.atw/tasks/12-11-sub-filter-views-icons/references/prototype/index.html` |
| 订阅页 · 手机端 | 默认 / 浅色 | 390×844（首屏） | `.atw/tasks/12-11-sub-filter-views-icons/references/subs-mobile-390x844.png` | 原型页面 (prototype page) | 已看过并点头（2026-12-11） | OpenDesign `sub-filter-views-icons-proto` (`index.html`)；本地副本 `.atw/tasks/12-11-sub-filter-views-icons/references/prototype/index.html` |

## 4. 验收重点

- 筛选条件与顶部动态总览卡（月均、年化、条数、占全部比例、分类占比条）联动准确；已取消订阅默认隐藏、开启后可查但不计入总览支出。
- 4 种视图切换流畅、状态共享（筛选/搜索/已支付操作在各视图间即时同步），手机 390px 布局无横向溢出或遮挡。
- 精致新订阅图标在所有引用 `SubIcon` 的页面（总览、订阅页、详情页、统计页、表单）保持一致且浅/深色下对比度与质感良好。
- 严格遵守项目现有设计规范：系统蓝唯一操作色、不用红绿表达支出、毛玻璃仅用于导航与弹层（`.glass.glass-pop`）、数字 `tabular-nums`、支持减少动效。
