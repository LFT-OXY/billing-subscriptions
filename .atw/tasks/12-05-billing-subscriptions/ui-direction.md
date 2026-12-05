# 界面方向：账单订阅

## 1. 来源

- 方向由 impeccable 的 shape 选出，impeccable 版本 4.13.1，日期 2026-12-05。
- 产品简介：项目根目录 `PRODUCT.md`（本轮由 impeccable init 写入，用户回答了受众、使用节奏、不想要的感觉三问）。
- 决策页共两轮：第一轮用户选择"重抽"并指定"更稳妥"；第二轮选中「Apple 原生质感」。两轮中用户都把"草图 / 效果图"开关切到效果图（只对本次会话有效，本项目应用页面仍按直接写代码实现）。

## 2. 设计简报（用户 2026-12-05 确认，原话："没什么问题"）

**1. 给谁用，在什么场景用**
- 使用者：会自己在 NAS/VPS 上部署开源工具、日常用支付宝和微信付款的个人。
- 平时打开主要看订阅：接下来哪天扣多少、上一期有没有对上。
- 每次消费随手记一笔，每周或每月集中导入一次账单，再到草稿箱批量确认。
- 余额是次要信息。
- 桌面上做导入和管理，手机上看订阅、确认草稿、随手记。

**2. 要达成什么**
- 打开总览，3 秒内知道三件事：下一笔扣费是什么、哪几期需要处理（金额变化、宽限期、可能漏扣）、草稿箱还剩多少条。
- 首页最常用的两个动作要一步就能开始：记一笔、去确认草稿。

**3. 选定的方向**
- **气质来源**：macOS / iOS 系统自带应用和 Apple 钱包。毛玻璃侧栏、大标题、白色连续曲率圆角卡片、系统蓝做操作色，每个订阅用自己的圆角图标识别。
- **结构**：总览以订阅为先。第一屏左边是"即将扣费"，右边是草稿箱和本月支出，下方是最近核对。
- **标志性设计**：即将扣费的订阅像钱包里的卡一样叠放，下一笔在最上面。悬停或滑动时卡片展开，点一张卡会平滑展开成订阅详情。
- **实现上的影响**：毛玻璃只用在侧栏和弹出层，用 `backdrop-filter` 实现，不支持时退回纯色。字体用系统中文字体（苹方，没有时用 Noto Sans SC），数字用表格数字。动效用 Animate UI，钱包叠放、数字滚动等展示型组件从 beUI 里挑。

**4. 范围和边界**
- 第一阶段的页面：总览、订阅（列表、详情、扣费核对）、草稿箱、交易、账户、导入账单、设置；外加首次部署、登录和首次导入的引导，因为项目要开源。
- 桌面和手机都要做，浅色、深色、跟随系统三种主题都要。
- 明确不要：
  - 做成苹果仿品（不用苹果商标、SF Symbols 或系统截图元素，图标用 lucide 这类开源图标）。
  - 理财/炒股式的满屏红绿。
  - 游戏化激励。
  - 冷冰冰的后台表格。
  - 到处滥用毛玻璃。

**5. 需要设计的状态和数据量**
- 订阅数量：
  - 0 个：首次使用，要有空状态引导。
  - 1–3 个：叠放仍然好看。
  - 30 个以上：叠放只显示最近几张，其余收成"还有 N 个"。
- 草稿：一次导入可能有几百条，需要批量确认，还要处理疑似重复、退款关联、未知商户、修改前后对比、冲突提示。
- 金额：人民币、美元、日元，金额最大到几十万。
- 需要考虑的状态：加载中、为空、解析失败、确认成功、操作被拒（例如冲突），以及深色模式下的同一套界面。

**6. 交互和布局**
- **桌面端**：~~左侧毛玻璃侧栏~~ → 顶部悬浮胶囊导航（2026-12-05 修订，见下方「修订记录」）。
- **手机端**：大标题；~~底部标签栏 + 浮动「记一笔」~~ → 底部悬浮胶囊标签栏，「记一笔」是中间的加号（2026-12-05 修订）。
- **反馈**：
  - 确认草稿时，这一行被收进账本的动画。
  - 数字变化时滚动过渡。
  - 页面切换和弹出层用连贯的弹性动画。
  - 所有动效都不挡操作，系统开启"减少动态效果"时退回淡入淡出，设置里也提供开关。

**7. 约束和待定项**
- **已定**：React 19 + Tailwind v4；shadcn/ui（底层 Base UI）；Animate UI（motion 锁在 ^14）；beUI 只挑展示型组件。
- **待定，原型阶段决定**：
  - 产品标志。
  - 主色是直接用系统蓝，还是换一个自己的品牌色。
  - 深色模式的具体做法。
  - 手机上叠放卡片的形态。

### 修订记录

- **2026-12-05 导航改为顶部悬浮胶囊。** 用户看完整原型后说："没有问题，但我想的是左边侧边栏。这样的话就很像后台管理系统了，能不能设计得没那么像？……可以把左边侧边栏的菜单改到上方，做成胶囊按钮，然后随页面滑动改变样式什么的。"AI 给出三种做法（A 顶部悬浮胶囊、B 底部 Dock、C 无常驻导航以总览为首页），用户选 A。具体：
  - 桌面顶部居中一条毛玻璃胶囊：总览 · 订阅 · 草稿箱（带待确认数）· 交易，当前页有滑动高亮。
  - 随滚动变化：页面顶部时胶囊宽、背景透明、左侧是大标题；向下滚动时大标题收起，胶囊收缩为紧凑的浮动毛玻璃胶囊并带阴影；向上滚动恢复。
  - 账户、导入账单、设置收进右上角头像菜单（AI 推荐的默认，用户未提出异议）；「导入账单」在草稿箱等处另有入口。
  - 胶囊右侧是圆形「＋ 记一笔」主按钮。
  - 手机：底部悬浮胶囊标签栏，「记一笔」是中间的加号。

## 3. 选中的方向

**Apple 原生质感**（kind: grounded，第二轮"更稳妥"手牌，kicker"稳妥 · 一"）

- 来源：macOS / iOS 系统应用与 Apple 钱包
- 论点：像一个系统自带的应用：柔和通透，订阅像钱包里叠放的卡片。
- 色板：#F2F2F7、#FFFFFF、#1C1C1E、#0A84FF、#FF9F0A
- 材质：毛玻璃侧栏、连续曲率圆角卡片、系统色
- 首屏：半透明侧栏；大标题「总览」；主区左侧是钱包式叠放的即将扣费订阅卡，最上面是明天的 iCloud+；右侧是草稿箱和本月支出，下方是最近核对。
- 风险：最容易做成苹果系统的仿品；毛玻璃用多了会糊，也会拖慢低端设备。
- 效果图：见第 5 节视觉基线。

同轮未选：
- 效率工具式暖白清单：首页是按日期分组的「即将」清单，确认草稿像勾掉待办。
- 扣费日历：首页是 12 月月历，扣费日放带颜色的订阅标签。
- 品类标准（对标 Sure、Actual Budget、钱迹）：余额优先的常规仪表盘。

第一轮（被用户以"更稳妥"重抽淘汰）：
- 车站出发屏（抽到的方向）：订阅排成发车表。
- 发票与印章（AI 推荐）：确认入账即盖章。
- 单色中性刻度（Linear 式）、午夜地铁线路图（竞争挑战者）。
- 同人展场刊、十九世纪辞典页、网格字体样张、可变字体样张（被淘汰的挑战者）。
- 品类标准。

用户在决策页上没有写调整意见。

## 4. ATW 补充

- **北极星**：打开就知道下一笔扣什么、哪几期要处理、草稿还剩几条；像系统自带应用一样安静可信。（出处：设计简报第 2、3 节）
- **记忆点**：即将扣费的钱包式叠放卡片，下一笔在最上面，点开平滑展开成订阅详情。（出处：选中方向的论点与简报第 3 节）
- **用户的喜欢与不喜欢**：喜欢丰富动效、精致组件，喜欢 shadcn/ui、beui.dev、animate-ui.com；不要理财/炒股感、游戏化、冷冰冰的企业后台（出处：用户初始需求与 2026-12-05 问答）。对这张效果图本身，用户没有提出具体喜欢或不喜欢（原话："没什么问题"）。看完整原型后：**不喜欢左侧侧栏，觉得像后台管理系统**，改为顶部悬浮胶囊导航（2026-12-05）。
- **控件语法**：标准 Web 控件（shadcn/ui + Base UI），系统蓝为操作与选中色；连续曲率圆角卡片；毛玻璃只用于顶部胶囊、底部标签栏和弹出层；图标用开源图标库，不用 SF Symbols。尺寸与层级已按点头的原型写入 `.atw/spec/frontend/design-system.md`。（出处：简报第 3、4、7 节与 2026-12-06 点头的原型）
- **动效**：确认草稿时行被收进账本；数字滚动过渡；页面切换与弹出层用连贯的弹性动画；钱包卡片悬停/滑动展开；动效不挡操作，尊重"减少动态效果"并提供应用内开关。另有顶部胶囊随滚动收缩、导航高亮滑动。时长与曲线已写入设计规范（160/240/320ms）。（出处：简报第 3、6 节与 2026-12-06 点头的原型）

## 5. 视觉基线

| 页面 | 状态 | 视口 | 文件位置 | 类型 | 用户看过 | 页面的源 |
|---|---|---|---|---|---|---|
| 总览 | 主状态（浅色） | 1536×1024，单屏 | `references/overview-apple-comp-1536x1024.png`（提示词见同名 `.json`） | 效果图 | 是，2026-12-05 在决策页选中 | 无（生成图，模型 chinhae-2/gpt-image-2.6） |
| 总览 | 页面顶部（浅色） | 1440×900，单屏 | `references/prototype/overview-top-light-1440x900.png` | 原型页面 | 是，2026-12-06 看过完整原型并点头（原话："没问题"） | 主分支 `prototypes/billing-subscriptions/index.html`；OpenDesign 项目 `billing-subscriptions-prototype` 入口 `index.html`；本地副本 `references/prototype/src/index.html` |
| 总览 | 向下滚动后，顶部胶囊收缩（浅色） | 1440×900，单屏 | `references/prototype/overview-scrolled-light-1440x900.png` | 原型页面 | 是，2026-12-06 看过完整原型并点头（原话："没问题"） | 主分支 `prototypes/billing-subscriptions/index.html`；OpenDesign 项目 `billing-subscriptions-prototype` 入口 `index.html`；本地副本 `references/prototype/src/index.html` |
| 总览 | 页面顶部（深色） | 1440×900，单屏 | `references/prototype/overview-top-dark-1440x900.png` | 原型页面 | 是，2026-12-06 看过完整原型并点头（原话："没问题"） | 主分支 `prototypes/billing-subscriptions/index.html`；OpenDesign 项目 `billing-subscriptions-prototype` 入口 `index.html`；本地副本 `references/prototype/src/index.html` |
| 订阅列表 | 主状态（浅色） | 1440×900，单屏 | `references/prototype/subscriptions-light-1440x900.png` | 原型页面 | 是，2026-12-06 看过完整原型并点头（原话："没问题"） | 主分支 `prototypes/billing-subscriptions/index.html`；OpenDesign 项目 `billing-subscriptions-prototype` 入口 `index.html`；本地副本 `references/prototype/src/index.html` |
| 订阅详情 | 哔哩哔哩大会员，含金额变化（浅色） | 1440×900，单屏 | `references/prototype/subscription-detail-bilibili-light-1440x900.png` | 原型页面 | 是，2026-12-06 看过完整原型并点头（原话："没问题"） | 主分支 `prototypes/billing-subscriptions/index.html`；OpenDesign 项目 `billing-subscriptions-prototype` 入口 `index.html`；本地副本 `references/prototype/src/index.html` |
| 草稿箱 | 全部，23 条待确认（浅色） | 1440×900，单屏 | `references/prototype/drafts-light-1440x900.png` | 原型页面 | 是，2026-12-06 看过完整原型并点头（原话："没问题"） | 主分支 `prototypes/billing-subscriptions/index.html`；OpenDesign 项目 `billing-subscriptions-prototype` 入口 `index.html`；本地副本 `references/prototype/src/index.html` |
| 草稿箱 | 全部，23 条待确认（深色） | 1440×900，单屏 | `references/prototype/drafts-dark-1440x900.png` | 原型页面 | 是，2026-12-06 看过完整原型并点头（原话："没问题"） | 主分支 `prototypes/billing-subscriptions/index.html`；OpenDesign 项目 `billing-subscriptions-prototype` 入口 `index.html`；本地副本 `references/prototype/src/index.html` |
| 交易 | 列表（浅色） | 1440×900，单屏 | `references/prototype/transactions-light-1440x900.png` | 原型页面 | 是，2026-12-06 看过完整原型并点头（原话："没问题"） | 主分支 `prototypes/billing-subscriptions/index.html`；OpenDesign 项目 `billing-subscriptions-prototype` 入口 `index.html`；本地副本 `references/prototype/src/index.html` |
| 记一笔 | 弹出面板，支出（浅色） | 1440×900，单屏 | `references/prototype/quick-add-light-1440x900.png` | 原型页面 | 是，2026-12-06 看过完整原型并点头（原话："没问题"） | 主分支 `prototypes/billing-subscriptions/index.html`；OpenDesign 项目 `billing-subscriptions-prototype` 入口 `index.html`；本地副本 `references/prototype/src/index.html` |
| 账户 | 主状态（浅色） | 1440×900，单屏 | `references/prototype/accounts-light-1440x900.png` | 原型页面 | 是，2026-12-06 看过完整原型并点头（原话："没问题"） | 主分支 `prototypes/billing-subscriptions/index.html`；OpenDesign 项目 `billing-subscriptions-prototype` 入口 `index.html`；本地副本 `references/prototype/src/index.html` |
| 导入账单 | 第 1 步与导入批次列表（浅色） | 1440×900，单屏 | `references/prototype/import-light-1440x900.png` | 原型页面 | 是，2026-12-06 看过完整原型并点头（原话："没问题"） | 主分支 `prototypes/billing-subscriptions/index.html`；OpenDesign 项目 `billing-subscriptions-prototype` 入口 `index.html`；本地副本 `references/prototype/src/index.html` |
| 设置 | 主状态（浅色） | 1440×900，单屏 | `references/prototype/settings-light-1440x900.png` | 原型页面 | 是，2026-12-06 看过完整原型并点头（原话："没问题"） | 主分支 `prototypes/billing-subscriptions/index.html`；OpenDesign 项目 `billing-subscriptions-prototype` 入口 `index.html`；本地副本 `references/prototype/src/index.html` |
| 首次使用引导 | 空数据，欢迎第 1 步（浅色） | 1440×900，单屏 | `references/prototype/onboarding-empty-light-1440x900.png` | 原型页面 | 是，2026-12-06 看过完整原型并点头（原话："没问题"） | 主分支 `prototypes/billing-subscriptions/index.html`；OpenDesign 项目 `billing-subscriptions-prototype` 入口 `index.html`；本地副本 `references/prototype/src/index.html` |
| 总览（手机） | 页面顶部（浅色） | 390×844，单屏 | `references/prototype/overview-phone-light-390x844.png` | 原型页面 | 是，2026-12-06 看过完整原型并点头（原话："没问题"） | 主分支 `prototypes/billing-subscriptions/index.html`；OpenDesign 项目 `billing-subscriptions-prototype` 入口 `index.html`；本地副本 `references/prototype/src/index.html` |
| 总览（手机） | 页面顶部（深色） | 390×844，单屏 | `references/prototype/overview-phone-dark-390x844.png` | 原型页面 | 是，2026-12-06 看过完整原型并点头（原话："没问题"） | 主分支 `prototypes/billing-subscriptions/index.html`；OpenDesign 项目 `billing-subscriptions-prototype` 入口 `index.html`；本地副本 `references/prototype/src/index.html` |
| 草稿箱（手机） | 全部（浅色） | 390×844，单屏 | `references/prototype/drafts-phone-light-390x844.png` | 原型页面 | 是，2026-12-06 看过完整原型并点头（原话："没问题"） | 主分支 `prototypes/billing-subscriptions/index.html`；OpenDesign 项目 `billing-subscriptions-prototype` 入口 `index.html`；本地副本 `references/prototype/src/index.html` |
| 记一笔（手机） | 底部弹出面板（浅色） | 390×844，单屏 | `references/prototype/quick-add-phone-light-390x844.png` | 原型页面 | 是，2026-12-06 看过完整原型并点头（原话："没问题"） | 主分支 `prototypes/billing-subscriptions/index.html`；OpenDesign 项目 `billing-subscriptions-prototype` 入口 `index.html`；本地副本 `references/prototype/src/index.html` |

注：效果图里部分账户数据与共用数据不一致（例如草稿箱只列了三类构成），以 `PRODUCT.md` 与需求文档为准；效果图只代表方向。

- 同一页既有效果图又有原型页面时，**以原型页面为准**，效果图留作来历（效果图仍是左侧侧栏，导航已于 2026-12-05 改为顶部悬浮胶囊）。
- 截图于 2026-12-06 用 playwright 对点头版本拍摄（截图时隐藏了原型工具条）；截图按忽略规则不进版本记录，图片丢失时可从「页面的源」重新截取。
- 业务规则模块副本：`references/prototype/src/billing-logic.prototype.js`；OpenDesign 制作说明与原型说明：同目录 `opendesign-brief.md`、`PROTOTYPE-NOTES.md`。

## 原型

- 2026-12-05 用户选择**完整原型**，画面由 OpenDesign 制作（原话："B，用OpenDesign 来做画面"）。
- 业务规则由 ATW 单独维护为纯逻辑模块 `prototypes/billing-subscriptions/billing-logic.prototype.js`（草稿确认、导入去重与撤销、AI 修改冲突、订阅各期核对、余额校准、统计口径），附 6 个引导演练场景；OpenDesign 只制作界面外壳，所有数据操作经过该模块。
- 发给 OpenDesign 的制作说明：`prototypes/billing-subscriptions/opendesign-brief.md`；OpenDesign 项目 `billing-subscriptions-prototype`。
- 2026-12-05 第一轮完整原型用户看过：其余满意，要求去掉左侧侧栏（见第 2 节「修订记录」）；OpenDesign 按 A 方案增量修改。
- 2026-12-06 用户看过修订版并点头（原话："没问题"）；截图与源已记入第 5 节视觉基线，样式已写入 `.atw/spec/frontend/design-system.md`。
- 2026-12-06 原型存放：ATW 默认把原型收进一次性分支、主分支不留原型代码；用户决定**原型保留在主分支**（原话："不需要，保留在主分支就行。"），目录 `prototypes/billing-subscriptions/`。正式实现时不得直接把原型页面当生产代码；逻辑模块按规则搬进正式代码后，原型目录是否删除届时再定。

## 6. 验收重点

- 总览第一屏：订阅区面积最大、最先被读到；下一笔扣费、需要处理的几期、草稿数量三件事一眼可见。
- "记一笔"和"去确认草稿"一步可达。
- 钱包叠放在 0 / 1–3 / 30+ 个订阅时都成立。
- 浅色、深色、跟随系统三种主题完整；毛玻璃有纯色回退。
- 动效丰富但不阻塞操作；"减少动态效果"开启时退化为淡入淡出。
- 不出现苹果商标或 SF Symbols；不出现炒股式红绿、游戏化激励。
- 桌面与手机两套布局都可用（桌面：顶部悬浮胶囊导航，滚动时收缩；手机：大标题 + 底部悬浮胶囊标签栏，中间「＋」记一笔）。
- 不使用左侧侧栏做主导航。
