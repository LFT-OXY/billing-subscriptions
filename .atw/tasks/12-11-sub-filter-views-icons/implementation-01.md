# 工单 01 实施与取证记录

## 边界与实现

- 只实施 `01-design-foundation.md`。新图标全局生效；筛选、总览、排序、分组、Bento、日历、全年节奏与 URL 只交付纯函数。工单 02 的上传接口、选择器和工单 03–05 的界面不在本次实现中。
- 图标清单唯一来源：`shared/subscription-icons.ts`；旧 `home`、`insurance` 键保留。`SubIcon` 增加可选 `categoryName`，旧参数与共享元素容器兼容；图形离线内联。图片加载前显示底图，失败移除图片。
- `src/lib/subscription-view.ts` 复用 `server/domain/cycle.ts` 与 `shared/dates.ts`，不复制周期算法；所有输入来自显式参数，不读当前时间或存储。
- 实现判断：季付单列为 month.every 为 3 的倍数，12 的倍数优先归年付；年付智能视角没有未约定的金额门槛。Bento 按非取消月均降序，前两张非零项用大卡。7 天范围为今天到今天 +7，含两端。
- 日历是预估：外币按服务端正价月均折回单期成本，再按试用比例换算；不预测未来汇率。免费试用不使用 `next.expected` 作除数。不续费从 `endsOn` 当天起不再计费。
- 图片真实加载：提交前发现生产 CSP 拒绝跨站图片，用户明确选择本票修复；`server/http/app.ts` 只给 `img-src` 增加 `https:`，其他指令保持原样。`tests/http.test.ts` 安全头断言先红后绿；`e2e/flows.spec.ts` 新增生产页面成功加载与失败回退验证，最终全套通过。
- 本任务没有 `decision-log.md`，按技能不新建。

## TDD 与验证

- 纯计算 16 个用例，空壳首跑 16 个均在自身断言失败，记录 `/tmp/subscription-view-red.log`；筛选判断的反向分支另外用 true 空壳验证失败。断言失败原因：筛选/排序返回空列表；总览/分组为零；Bento、月份和全年结果为空；URL 默认空参数不能恢复非默认状态。
- 图标 5 个用例，首跑 5 个均在自身断言失败，记录 `/tmp/subscription-icons-red.log`；分别是预设不存在、自动匹配空 key、编码解析错误、旧首字不含 SVG、不渲染图片。
- 聚焦验证：`pnpm exec vitest run tests/subscription-view.test.ts tests/subscription-icons.test.ts tests/conventions.test.ts`，33/33 通过。
- `pnpm typecheck` 通过；`pnpm build` 通过，构建保留大 chunk 的既有提示。
- 最终 `pnpm build && pnpm test:all` 通过：34 个 Vitest 文件、675 个用例；43 个 Playwright 用例全部通过。日志 `/tmp/billing-01-final-tests.log`。CSP 补充修复前一轮为 42 个 e2e，最终以 43 个为准。没有实际安装的提交钩子，本次全量套件由主会话直接运行。
- 两个审查修复的回归测试先红后绿，红灯日志 `/tmp/billing-01-fix-red.log`；最终测试包含这两项。
- `node .atw/tasks/12-11-sub-filter-views-icons/verify-icons.mjs` 连续三次 PASS，验证三种失败图标均剩 3 个 SVG、0 个 img。
- `.git/hooks` 只有 sample，`core.hooksPath` 未设置，没有可替代全量测试的实际提交钩子。

## UI 证据

正式画面位于本任务 `screenshots/`，图片不入 git。截图只覆盖受影响页面和图标承载页。

- `01-subscriptions-light-1440x900.png` / `01-subscriptions-light-390x844.png`
- `01-subscriptions-dark-1440x900.png`
- `01-overview-light-1440x900.png` / `01-overview-light-390x844.png`
- `01-detail-light-1440x900.png` / `01-detail-light-390x844.png`
- `01-reports-light-1440x900.png` / `01-reports-light-390x844.png`（滚动到订阅成本）
- `01-drafts-light-1440x900.png` / `01-drafts-light-390x844.png`（订阅草稿，额外的共享组件调用方）
- `01-before-{overview,detail,reports}-light-{1440x900,390x844}.png` 是 HEAD `a550720` 独立临时副本构建的改造前画面，使用同一份合成数据。
- `01-icon-grid-light-fix/page.png`、`01-icon-grid-dark-fix/page.png` 是区分网易云音乐/Apple Music、阿里云/百度网盘后的最终网格；其他更新后的应用截图覆盖同名文件。改造前截图沿用。没有新增图标动画，仍用原共享元素过渡。
- `01-list-compare-fix/page-compare.png` 对应「订阅页 · 精炼列表」。
- `01-dark-compare-fix/page-compare.png` 对应「订阅页 · 成本 Bento 墙（深色）」的图标样式。本票尚不实现 Bento，整页结构差异属于后续工单 03/04 的范围。
- 对比图输入是测试浏览器已渲染页面的 HTML 静态快照，内联同一构建 CSS，供截图工具越过认证重开限制；实际应用截图另有上面的原始 PNG。两份最终对比报告均无渲染提示。

已自行打开并查看正式图、图标全清单、对比图。10 张应用视口截图均无横向溢出（`capture-results.json`）。图标失败场景检查：3 个 SVG、0 个 img；HTTPS 地址失效与缺失上传接口是故意构造，截图工具会记网络失败，不当作已提供上传能力。取证工具因认证步骤重放而留下的登录页与失败尝试目录不列为正式画面。

### 图标逐元素对照

| 元素 | 原型 | 实际 | 状态 |
| --- | --- | --- | --- |
| 品牌双色底 | ChatGPT #27B59B → #0A7A65 等品牌色 | 共享清单同色 | 一致 |
| 轮廓 | 大圆角方形 | 尺寸 × 0.28 圆角 | 延伸：沿用旧各调用方尺寸 |
| 主图形 | 居中内联 SVG 品牌/语义图形 | 24×24 viewBox，64% 内部尺寸 | 一致的视觉构成 |
| 高光与阴影 | 顶部 1px 高光与轻投影 | 顶部 1px 内高光、外投影 | 一致的视觉构成 |
| 语义双色 | 房屋、健身、保险 | 半透明填充 + 白描边 | 一致的视觉构成 |
| 右下分类小角标 | 原型图标含分类角标 | 本票按 PRD 图标规格不增加分类小角标 | 延伸：保留全局最小尺寸的辨识空间 |
| 页面结构 | 原型包括后续筛选与四视图 | 本票只换共享图标 | 按工单范围保留，后续 03/04 实施 |

设计方向沿用已确认 Apple 原生质感；没有引入新 UI 套路、正文或装饰文字，没有删产品文案。零件库已搜索 avatar，结果为头像菜单、裁切和轮播，和静态订阅图标不匹配，未借用。手机方面本票只改图标，不改视口高度、输入控件、安全区或手势；390 模拟通过，真实手机系统渲染仍需真机确认。

## 证据丢失（2026-12-11，工单 03 期间）

- 本文所列 `screenshots/` 下的图片、对比图与 `capture-01.mjs`、`capture-before-01.mjs` 被误删，无法恢复，详见 `implementation-03.md`「取证事故」。验收时由全应用截图覆盖。
