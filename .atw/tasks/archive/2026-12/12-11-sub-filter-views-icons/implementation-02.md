# 工单 02 实施与取证记录

## 边界与实现

- 只实施 `02-custom-icon-upload-and-picker.md`。筛选、多视图、预览抽屉与 e2e 属于工单 03–05。
- 存储：新表 `subscription_icons`（迁移 `0016_subscription_icons.sql`），BLOB 存库、按账本隔离、账本删除级联；新建订阅要先上传再保存，所以不挂订阅外键。
- 接口：`POST /api/subscription-icons`（multipart `file`，从 64 KB JSON 上限豁免，路由上限 512 KB + 16 KB），按文件魔数只收 PNG / JPEG / WebP；`GET /api/subscription-icons/:id` 只读本账本，`Cache-Control: private, max-age=604800, immutable`。全局中间件改为只在路由没设缓存头时写 `no-store`。
- `icon` 校验：`shared/subscription-icons.ts` 的 `parseSubscriptionIcon` 成为唯一解析（`resolveSubscriptionIcon` 也改用它），服务端 `assertIcon` 另查上传归属。入口：`validateSub`（编辑时值没变不校验，与分类同一做法）、`submitSubscriptionDraft`。MCP 原本就拒收未知参数 `icon`，提议修改不收 `icon`。
- 范围外的延伸（实现判断）：导出 / 恢复带上 `subscriptionIcons`，恢复改写 `upload:<id>`，并把不合法的 icon 恢复为 `''`。理由是质量规范「删后导出再恢复能成功」与「不出现绕过入口」。
- 前端：`SubscriptionIconPicker` + `useSubIconState`。三种来源各存输入，当前来源决定预览与保存值；上传超限在本机先挡，类型只由服务端判断。

## TDD 与验证

- 后端 11 条契约测试先写，空壳首跑 11 条均在自身断言失败（`/tmp/billing-02-red.log`）。之后按项目 `Result` 惯例把取值从 `data.icon` 改成 `data.data.icon`。
- 审查后补 1 条恢复用例：临时撤掉修复时它失败（`url:javascript:…` 原样恢复），修复后通过。
- `tests/mcp.test.ts` 新增的 MCP 守护用例一开始就通过，因为它守的是 MCP 原有行为（未知参数拒收、提议丢弃未知字段），不证明本次改动。
- 最终 `pnpm build && pnpm test:all` 通过：Vitest 35 个文件 688 条，Playwright 43 条（`/tmp/billing-02-final-tests.log`）。没有安装提交钩子（`.git/hooks` 只有 sample，`core.hooksPath` 未设）。
- `capture-02.mjs`（取证兼交互检查）修复后连续 3 次全部 6/6 PASS。检查内容：上传图标加载、失效外链回退、保存后列表显示上传图、编辑回显、报错为橙色、无横向溢出，以及手机 26 个可点项都 ≥ 44×44。

## UI 证据（`screenshots/`，不入 git）

- `02-form-icon-preset-grid-light-{1440x900,390x844}.png`：预设网格，选中 Spotify
- `02-form-icon-upload-done-light-{1440x900,390x844}.png`：上传成功预览
- `02-form-icon-upload-too-large-light-{1440x900,390x844}.png`、`02-form-icon-upload-bad-type-light-1440x900.png`：上传报错，橙色
- `02-form-icon-url-invalid-light-{1440x900,390x844}.png`：链接非 https，橙色
- `02-form-icon-edit-echo-upload-light-1440x900.png`：编辑回显
- `02-subs-list-upload-and-broken-link-light-1440x900.png`：精炼列表
- `02-list-compare-out/page-compare.png`：对照「订阅页 · 精炼列表」。输入是已渲染页面的静态快照（样式内联、图片转 data URL），截图工具报的 manifest / favicon 404 是快照本身的产物。
- 审查修复后由同一脚本全部重截，没有沿用旧图。

### 逐元素对照（订阅页 · 精炼列表，仅图标）

| 元素 | 原型 | 实际 | 状态 |
| --- | --- | --- | --- |
| 上传图标 | 原型无上传示例 | 图片铺满、同款圆角 + 顶部高光 + 投影 | 延伸：沿用工单 01 的 `SubIcon` 外壳 |
| 失效外链 | 原型无 | 回退为自动匹配的矢量徽章，无裂图 | 一致的降级规则 |
| 右下分类小角标 | 有 | 无 | 沿用工单 01 的决定 |
| 页面结构（筛选、动态总览、视图切换） | 有 | 无 | 属于工单 03/04 |

新建订阅弹窗没有基线行，按 PRD「UI and Design」与设计规范验收。动效：没有新增，选中态只改描边，不做过渡（质量规范：过渡只改 transform / opacity）。零件库查了 432（上传区），借了两处：本机先挡超限、`role="status"` 播报结果；样子没借。手机方面只核对了 390 模拟器与代码，真机渲染待确认。

## 证据重截（2026-12-11，工单 03 期间）

- 原截图被误删，已用 `capture-02.mjs` 在工单 03 的代码上重截（6/6 PASS）：表单相关图不受影响；`02-subs-list-upload-and-broken-link-light-1440x900.png` 现在显示的是工单 03 新版订阅页。`02-list-compare-out/` 对比图未重出。详见 `implementation-03.md`「取证事故」。
