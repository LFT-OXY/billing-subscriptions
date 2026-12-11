# Journal - autuhae (Part 1)

> AI development session journal
> Started: 2026-12-05

---



## Session 1: billing-p1-defects：删除分类引用检查与编辑转账到账金额
<!-- atw-session: v=2 fp=e6a5689d2d2a1254 -->

**Date**: 2026-12-06
**Task**: billing-p1-defects：删除分类引用检查与编辑转账到账金额
**Branch**: `main`

### Summary

工单 01：删除分类时交易/子分类/订阅引用就拒绝（提示列出数量），商户分类清空、分类规则删除（用户实现时选定），规范补删除检查约定。工单 02：修改转账拒绝改到已归档账户（含修改提议确认），交易编辑表单对跨币种转账显示并提交到账金额。两张工单各审一次；验收通过，「先失败」一条因既有行为无法先失败而未勾，用户整体验收；任务已归档。遗留：归档校验重复、确认框与轻提示等共用组件问题、建议跨模型审查。

### Git Commits

| Hash | Message |
|------|---------|
| `e6f6afe` | fix(ledger): 删除仍被交易、子分类或订阅使用的分类时拒绝并列出数量 fix(ledger): 删除分类时清空商户分类并删除指向它的分类规则 docs(spec): 补充新增指向分类的列时同步删除检查的约定 docs(task): 按用户决定改写工单 01 与需求中商户和规则的处理 Task: billing-p1-defects #01 |
| `a739614` | fix(ledger): 修改转账时拒绝把转出或转入账户改成已归档账户 feat(web): 编辑跨币种转账时显示并提交到账金额 docs(spec): 规则表补修改转账的归档账户与到账金额规则 Task: billing-p1-defects #02 |

### Status

[OK] **Completed**


## Session 2: 账单订阅 P1 界面遗留问题
<!-- atw-session: v=2 fp=742f94d09f5bcbc9 -->

**Date**: 2026-12-06
**Task**: 账单订阅 P1 界面遗留问题
**Branch**: `main`

### Summary

完成 12-06-billing-p1-ui-polish：桌面顶栏滚动后加渐隐底衬（照原型），手机底部标签栏背后加渐隐底衬，导入步骤条已完成步骤加对勾与读屏「已完成」；错误提示对比度实测达标（浅色 5.67、深色 7.81），未改颜色。端到端断言先红后绿，整套 181 单元 + 6 端到端通过；三维审查后修 3 条规格发现并复查；17 张基线重截除预期改动外无新差异。用户验收通过并归档（分支校验按先例跳过，仓库只有 main）。后续可另开：顶栏遮罩在顶栏高度内做成不透明；错误提示重复显示、手机步骤条换行两个旧问题。

### Git Commits

| Hash | Message |
|------|---------|
| `9757093` | fix(web): 滚动后顶栏和手机底部标签栏背后加渐隐底衬，内容不再压在导航下 feat(web): 导入步骤条已完成步骤显示对勾并带读屏「已完成」 test(e2e): 断言顶栏底衬、手机底部底衬与最底内容、步骤条完成标记 docs(spec): 设计规范补导航底衬与步骤条写法，规则表加两行 Task: billing-p1-ui-polish |

### Status

[OK] **Completed**


## Session 3: 账单订阅 P2：统计报表与分类商户管理（实现、跨模型复查、修复与验收归档）
<!-- atw-session: v=2 fp=0b41f5beaa4d7071 -->

**Date**: 2026-12-07
**Task**: 账单订阅 P2：统计报表与分类商户管理（实现、跨模型复查、修复与验收归档）
**Branch**: `billing-p2-reports`

### Summary

逐张审查做完 P2 工单 01–11 并验收；跨模型复查（pi gpt-6-astra）后按用户决定改 prd 并开工单 12–18，无人值守逐张审查修完（分类引用校验、撤销合并查重、删规则清默认分类、统计页空态与负值、汇率区块加载失败、拆出预览门控、e2e 加固）；二次验收通过并归档。日志复查因 magpie 接口 400 没做成，留作等你处理。

### Git Commits

| Hash | Message |
|------|---------|
| `e3f7f70` | feat(web): 图表系列色设计变量与共用横向条形排行组件 RankBars test(web): 系列色令牌、条长与排行组件测试，约定测试禁系列色上文字 build: vitest 加路径别名，开发承载页 dev/rank-bars.html 供截图 Task: billing-p2-reports #01 |
| `59457ca` | fix(web): RankBars 金额改用 Money，最短条不小于 12px test(web): 排行组件补最小条长测试 build: tsconfig.server.json 注明排除 rank-bars 测试的原因 Task: billing-p2-reports #01 |
| `a5e916a` | feat(server): 按时间段汇总与月度趋势接口，本月汇总改为复用 feat(web): 统计页月度收支与每月明细，胶囊第 5 项、头像菜单与总览入口 feat(web): RankBars 不显示百分比时窄屏保持名称、条、金额同一行 test: 统计领域函数、趋势接口与本月汇总改造前后对照，统计页 e2e test(e2e): 手机标签栏用例每次检查前重新滚到底，避免异步加载变长 Task: billing-p2-reports #02 |
| `3851f8b` | fix(server): 月均支出从首笔交易所在月份算起，仍不含未结束的当月 fix(web): 统计页月均下方注明按几个月平均，金额改用 Money fix(web): RankBars 加小号名称供月度明细用，非零最短条放到 20px test: 月均新口径、账本中途开始、小号名称与最短条长 Task: billing-p2-reports #02 |
| `c75ee5d` | feat(server): 分类占比两级汇总与接口，起止或收支不合法时返回可读错误 fix(server): 交易按分类筛选时退款按原支出的分类，与统计口径一致 feat(web): 统计页分类占比卡片，选时段、切收支、展开子类、点子类跳交易页 test: 两级分类汇总、分类占比服务与接口、退款对账、子分类移动、e2e Task: billing-p2-reports #03 |
| `327a336` | feat(server): 交易列表给关联原支出的退款带上原支出的分类路径 feat(web): 交易页退款注明按原支出分类；分类占比展开后可进整个大类 fix(web): 「（未细分）」不再可点；RankBars 不到 0.1% 的占比写 <0.1% test: 退款分类提示、大类入口、<0.1% 格式与 e2e 键盘进入大类 Task: billing-p2-reports #03 |
| `eb40a80` | feat(server): 订阅成本按周期折算月均与年均，外币按最新汇率，缺汇率不计入合计 feat(web): 统计页订阅成本卡片，按月均或年均排序，勾选临时排除，点订阅进详情 test: 订阅成本折算与计入规则、服务与接口用户隔离、e2e 排序排除与进详情 Task: billing-p2-reports #04 |
| `da34220` | refactor(web): 抽出单根条 RankBar，RankBars 与订阅成本行共用条形写法 fix(web): 订阅成本合计下方改写「N 个计入的订阅」，不与「扣费中」状态混淆 test: RankBar 的等比、最短长度、零值、子项与变淡 Task: billing-p2-reports #04 |
| `1e998a2` | feat(server): 分类调整顺序、子分类移到同类型大类，删除在用分类先迁到目标再删 feat(web): 头像菜单进入分类与商户页，分类标签可折叠、改名、排序、迁移删除 refactor(web): 设置页的分类区块改为指向分类与商户页的入口 test: 分类排序、移动、迁移删除与拒绝、接口隔离，e2e 分类管理全流程 Task: billing-p2-reports #05 |
| `8e5d510` | fix(server): 迁移分类不改版本号，修改提议的 before 同步改指目标 fix(server): 分类列表支出在前、收入在后，调整收入顺序不再插进支出 fix(web): 删除确认写明会清空商户默认分类和草稿分类，手机上笔数总能看到 style(web): 分类行手柄缩窄、子类缩进按基线对齐 test: 迁移不改版本号、撤销导入、提议不冲突、收支顺序与草稿分类置空 Task: billing-p2-reports #05 |
| `d1cba46` | feat(server): 商户列表带别名、默认分类、笔数与最近日期，可改名、增删别名、删无交易商户 feat(web): 分类与商户页的商户标签：搜索与空状态、别名胶囊、改名、删除确认 test: 商户改名同步、别名识别导入、删除拒绝与连带删除、接口隔离，e2e 商户管理 Task: billing-p2-reports #06 |
| `15aa2e4` | fix(server): 商户改名查重不分大小写，撞上别的商户名称或别名都提示合并 fix(server): 商户列表分开给出存的分类与自动选的分类，恢复按建立顺序返回 fix(web): 商户改名、加别名的拒绝原因显示在输入框下方，最近日期排序只在商户标签 style(web): 没有别名胶囊时「+ 别名」与商户名左对齐 test: 改名查重、自动分类字段、列表顺序，e2e 改名冲突显示在字段旁 Task: billing-p2-reports #06 |
| `eadad61` | feat(server): 新增商户合并记录表，合并与撤销合并各在一个事务里完成 feat(server): 合并迁交易与草稿、并入别名、按规则取舍，撤销只许最近一次 feat(web): 商户标签启用「合并 N 个商户」弹窗与预览，「最近合并」可撤销 docs(web): 导出与恢复说明写明合并历史不随导出迁移 test: 合并与撤销、撤销顺序、中途出错回滚、导出不含记录、接口隔离与 e2e Task: billing-p2-reports #07 |
| `8ee5da0` | fix(server): 撤销合并按名称与别名查重，撞上别的商户时拒绝并说明是哪个 fix(server): 合并后改写过的规则撤销时留在保留商户，被并入商户恢复原规则 fix(web): 合并弹窗顶边与标题字号对齐基线，设置页合并历史说明单独成行 test: 撤销查重、合并后学到的规则、删分类无目标时快照清空 Task: billing-p2-reports #07 |
| `2e722ba` | feat(server): 拆出别名在一个事务里新建商户、移走别名，可选迁走匹配的导入交易 feat(server): 拆分预览给出将迁走的笔数，新商户名重名时拒绝并写在名称字段上 feat(web): 商户更多操作加「拆出别名…」弹窗，选别名、填名称、勾选迁移与笔数 test: 只迁导入交易、重名拒绝、中途出错回滚、可再合并、撤销旧合并、接口隔离与 e2e Task: billing-p2-reports #08 |
| `1c0bfbe` | fix(server): 拆分只按对方名称匹配，勾选迁移时匹配的待确认导入草稿一起迁 fix(server): 商户识别先取完全相等的名字，其次取包含的名字最长的，同长按建立顺序 fix(web): 拆分预览与弹窗显示草稿数，桌面弹窗顶边固定，报错时只往下长 fix(web): 输入框无效状态改用橙色，商户改名、加别名、拆分的字段报错不再弹轻提示 test: 原文匹配、草稿迁移、识别优先级，e2e 查报错颜色、无轻提示与弹窗顶边 Task: billing-p2-reports #08 |
| `32e6e51` | feat(server): 规则接口：列表、新建（已有规则时拒绝并提示去修改）、改分类、删除 feat(server): 改分类时来源变手动、日期为今天，不回写已入账交易的分类 fix(server): 确认草稿时的学习只覆盖学到的规则，手动规则不再被改掉 feat(web): 规则标签：来源筛选、行内改分类、删除确认、新建规则弹窗与空状态 test: 规则增删改、学习不覆盖手动规则、与撤销合并的交互、接口隔离与 e2e Task: billing-p2-reports #09 |
| `d5f25b6` | fix(server): 自动填分类只取与交易收支类型对得上的规则或商户默认分类 fix(web): 规则行分类下拉收起时写出「父类 · 子类」，手机删除按钮点击区 44px test: 收入规则不填支出草稿与记一笔、收入照常填、默认分类兜底，e2e 查下拉与按钮 Task: billing-p2-reports #09 |
| `4196393` | feat(server): 汇率月视图：按币种与月份给出每天的汇率与来源（自动、手动、缺失） feat(server): 批量写手动汇率：日期范围或日期列表，上限 366 条，无效整批拒绝并逐行报错 feat(server): 批量删除手动汇率，删后按原规则改用自动汇率 feat(web): 设置页汇率区块：月视图、逐日编辑、范围填写、粘贴预览与勾选删除 test: 月视图、批量写删、统计随新汇率变化、导出恢复、接口隔离、粘贴解析与 e2e Task: billing-p2-reports #10 |
| `f82bc77` | fix(server): 月视图带最晚一条手动汇率日期，删掉已无调用方的单条删除与覆盖列表 fix(web): 能翻到有手动汇率的以后月份并勾选删除，非表单字段的拒绝原因显示在按钮旁 fix(web): 删除提示按替代规则写明取哪天的汇率，手机汇率不折行，编辑与勾选点击区 44px test: 订阅成本随批量汇率变化、以后月份手动汇率、拒绝原因归位、手机点击区与 e2e Task: billing-p2-reports #10 |
| `f50f32c` | fix(web): 分类页移动与迁移弹窗标题与合并、拆分弹窗一致，深色选中行对比度达标 fix(web): 手机上商户勾选框、分类与商户「…」、订阅成本勾选框点击区 44px fix(web): 弹窗里字段报错文字加深一档，玻璃底上对比度达到 4.5:1 test: 手机头像菜单进入分类与商户，勾选框与「…」点击区不小于 44px Task: billing-p2-reports #11 |
| `0f028f5` | fix(web): 拆出弹窗名称报错时禁用「拆出」，改名清掉报错后恢复 fix(web): 柱状图月份文字不随柱子变淡，浅深色对比度达到 4.5:1 fix(web): 手机上别名「×」点击区补到 44px，商户勾选框只在手机上放大 test: 拆出按钮随报错禁用、月份文字不透明、别名「×」点击区 Task: billing-p2-reports #11 |
| `d12cbdf` | fix(ledger): 写入交易与订阅时校验分类存在、属于本账本、收支对得上 feat(ui): 记一笔、交易编辑、订阅表单与草稿确认把分类错误显示在分类旁 test(categories): 补迁移后旧表单保存被拒的复现与各写路径校验测试 Task: billing-p2-reports #12 |
| `e1c680a` | fix(ledger): 分类不合法的草稿算阻止项，批量确认跳过它；草稿写入校验分类 fix(ui): 分类报错不重复弹提示、失效分类显示占位、报错时禁用主按钮 style(ui): 两列表单格子顶端对齐，一侧报错不再推下另一侧 Task: billing-p2-reports #12 |
| `3b93ed8` | fix(ledger): 撤销合并时恢复的名字也与保留商户撤销后的名称与别名查重 test(merchants): 补保留商户改名撞上被并入别名的撤销复现测试 Task: billing-p2-reports #13 |
| `e7e8df5` | fix(ledger): 撤销合并撞上商户名称时提示先改名再去掉旧名留下的别名 test(merchants): 撤销被拒测试点出撞上的商户并比对规则不变 Task: billing-p2-reports #13 |
| `98096bb` | fix(ledger): 删除规则时同一事务清空该商户默认分类，之后不再自动填分类 fix(ui): 规则删除确认写明会同时清空商户默认分类 test(rules): 删除规则后导入草稿、记一笔与商户列表都不再带默认分类 Task: billing-p2-reports #14 |
| `f277ca6` | fix(ui): 统计页无交易时空状态旁照常显示订阅成本，负支出柱画在零线以下 test(reports): 纵轴刻度含负值的单测，补只有订阅没有交易的端到端用例 Task: billing-p2-reports #15 |
| `0807d3e` | fix(ui): 订阅成本加载或出错时照常显示卡片，悬停提示不盖住该月柱子 fix(reports): 纵轴负值分支每格至少 ¥25，小金额刻度不再重复 test(reports): 补柱子方向、提示位置与负支出金额在表格提示读屏一致 Task: billing-p2-reports #15 |
| `c8e4f4f` | fix(ui): 设置页当前汇率加载中显示骨架，失败显示原因与重试 fix(ui): 月视图与批量填写改用账本今天，不再依赖当前汇率请求 test(e2e): 拦截汇率接口，断言骨架、失败重试与其间月视图可用 Task: billing-p2-reports #16 |
| `d79cb25` | fix(ui): 当前汇率出错标题写明来源，重试按钮带读屏上下文 fix(ui): 月视图请求失败时显示具体原因与重试 feat(ui): 出错提示组件可选传入标题和重试按钮读屏名，默认不变 test(e2e): 月视图失败后重试恢复；当前汇率失败时批量填写能保存 Task: billing-p2-reports #16 |
| `92da256` | fix(ui): 拆出别名勾选迁移时，笔数算出前「拆出」不可用 fix(ui): 拆出别名算笔数失败时显示原因与重试 feat(ui): 出错提示组件可选传入样式类，默认不变 test(e2e): 拦截拆分预览，断言挂起与失败时按钮禁用、重试后可用 Task: billing-p2-reports #17 |
| `c921f68` | fix(ui): 拆出别名不勾选迁移时不显示算笔数失败的提示 fix(ui): 拆出别名勾选框旁加载中写明在计算，失败时不再显示「…」 test(e2e): 断言计算中文案、失败时无「…」、不勾选时无失败提示 Task: billing-p2-reports #17 |
| `679e8f4` | test(e2e): 统计用例先切到 2026 自然年再选 12 月，不依赖近 12 个月 test(e2e): 订阅成本排除用例只在合计区断言金额，验证排除与全部计入 test(e2e): 上海时区的今天收成一个 helper feat(ui): 订阅成本合计区加测试钩子 data-cost-total Task: billing-p2-reports #18 |

### Testing

- [OK] pnpm test 410/410
- [OK] pnpm build && pnpm test:e2e 23/23

### Status

[OK] **Completed**

### Next Steps

- 决定是否把分支 billing-p2-reports 合入 main
- 需要时补做 /atw-cross-model-review 日志复查


## Session 4: 账单订阅 P3：MCP 接入与 Telegram/Bark 通知（实现、补完与验收）
<!-- atw-session: v=2 fp=cc39197cf14aef1b -->

**Date**: 2026-12-07
**Task**: 账单订阅 P3：MCP 接入与 Telegram/Bark 通知（实现、补完与验收）
**Branch**: `main`

### Summary

逐张审查实现工单 01–09（MCP 令牌与工具、AI 草稿与确认、附件、Bark/Telegram 通知与草稿汇总）；首次验收后按用户要求补开 10–15（README 部署说明、Bark 出站锁定 IP 防 DNS 重绑定、草稿可处理判断与通知常量单一来源、开关关闭态对比度、早期 MCP 工具中文错误、补 390 截图）并逐张审查关单；第二次验收 prd 44 条满足，prd 三处改为恢复时保留已有渠道；任务已归档。后续待办：补 ADR、conventions 测试加 useMutation 与 accent 两条检查。

### Git Commits

| Hash | Message |
|------|---------|
| `431671f` | feat(mcp): 新增 MCP 令牌服务与 /mcp 只读查询端点 feat(settings): 设置页新增「AI 接入」令牌管理与接入配置示例 test(mcp): 覆盖令牌接口、鉴权、限流、档位与查询工具 Task: billing-p3-mcp-notify #01 |
| `2f6f49b` | fix(mcp): 配置部署地址时校验 Host，被限流的请求不再记最后使用时间 fix(settings): AI 接入改用 useApiMutation，示例折行并写明 pi 要求 test(mcp): 补 Host 校验与限流不记最后使用时间的用例 Task: billing-p3-mcp-notify #01 |
| `54b36b3` | feat(mcp): 新增交易分页查询与订阅各期核对状态两个只读工具 test(mcp): 覆盖交易筛选、分页上限、参数错误、订阅状态与网页一致 Task: billing-p3-mcp-notify #02 |
| `eb31caf` | fix(mcp): 交易与订阅工具参数类型不对或参数名不认识时返回中文错误 test(mcp): 补参数类型错误、未知参数的可读错误与参数说明类型用例 Task: billing-p3-mcp-notify #02 |
| `ae3936b` | feat(mcp): 提交档 AI 可批量提交交易、订阅草稿并查询 AI 草稿状态 feat(drafts): 幂等键防重复提交，草稿记令牌名快照、来源说明与批次 feat(drafts): 草稿箱显示「AI · 令牌名 · 来源说明」并可整批确认或丢弃 test(mcp): 覆盖提交上限、参数错误、幂等、档位、批次处理与导出恢复 Task: billing-p3-mcp-notify #03 |
| `9de48ff` | fix(drafts): 批次行按整批计数，丢弃整批二次确认，同批草稿浅底分组 fix(drafts): 批次确认改次级样式，手机按钮点击区 44px，分隔点不孤立 fix(mcp): AI 提交转账时转入账户已归档则拒绝 test(mcp): 补转入账户归档、筛选下整批计数与整批丢弃确认的用例 Task: billing-p3-mcp-notify #03 |
| `271fc0f` | feat(mcp): 提交档 AI 可对交易或订阅提议修改、对交易提议删除 feat(drafts): AI 提议遵守幂等键、来源说明、令牌名快照与批次 feat(drafts): 订阅修改提议按版本号确认，冲突时拒绝并可重新生成对比 feat(drafts): 提议对比显示账户名、原币种金额与订阅周期字段 test(mcp): 覆盖提议的对比、冲突、幂等、目标不存在与订阅不可删 Task: billing-p3-mcp-notify #04 |
| `db983c1` | fix(mcp): 修改与删除提议返回各自的说明，不再说「入账」 fix(drafts): 删除提议改为红色「确认删除」并经二次确认，表头改为将删除的记录 fix(drafts): 修改提议的确认按钮改为「确认修改」 test(mcp): 补修改、删除提议返回说明的用例 Task: billing-p3-mcp-notify #04 |
| `23c68b4` | feat(mcp): 提交档 AI 可给待处理草稿上传截图或 PDF，按内容识别类型 feat(drafts): 附件以 BLOB 存库，确认后转挂到生成或被修改的交易、订阅 feat(drafts): 丢弃草稿、确认删除提议、删除交易时附件一并删除 feat(drafts): 草稿、交易、订阅详情显示附件缩略图与 PDF 下载 feat(export): 全量导出带附件 base64，恢复时校验内容与类型 test(mcp): 覆盖附件上限、类型、幂等、转挂、隔离、导出备份与日志 test(e2e): 经 MCP 上传附件后在草稿详情查看与下载 Task: billing-p3-mcp-notify #05 |
| `bac7e3a` | fix(export): 恢复上限随上传上限放大，超限时返回中文 JSON 错误 fix(mcp): 校验 base64 改用不回溯的写法，几 MB 的附件不再栈溢出 fix(drafts): 缩略图加描边与底色并从顶部裁切，附件大小文字加深 fix(drafts): 附件预览用不透明底盖住手机标签栏，下载按钮手机 44px test(mcp): 补大附件导出能恢复、恢复超限返回中文错误的用例 test(e2e): 补手机附件点击区与预览不透明底的检查 Task: billing-p3-mcp-notify #05 |
| `62a83b6` | feat(mcp): 确认档 AI 可一次确认最多 50 条无阻碍项的交易、订阅草稿 feat(mcp): 提议、有阻碍项、已处理或不存在的草稿逐条拒绝并说明原因 test(mcp): 对比网页确认结果，覆盖档位、逐条拒绝、缺汇率、上限与附件 Task: billing-p3-mcp-notify #06 |
| `93b25d9` | fix(mcp): AI 确认只收 AI 或手动来源的草稿，导入草稿逐条拒绝并提示去网页 fix(mcp): 确认工具执行时按本次请求的令牌档位再核对一次 test(mcp): 补导入草稿被拒、手动草稿照常确认的用例 Task: billing-p3-mcp-notify #06 |
| `8344db6` | feat(notify): 用户可配置 Bark 服务器与 device key，key 不回显、不进日志 feat(notify): 发送测试消息当场返回成功或可读原因，不计入连续失败 feat(notify): 新提醒按渠道和类型开关推送一次，失败重试 3 次后记提醒 feat(notify): 连续失败 5 次自动停用渠道，成功或重新启用时清零计数 feat(export): 导出带渠道类型开关不含 key，恢复后 Bark 停用待重填 test(notify): 用假 Bark 服务器与调度器覆盖配置、投递、重试、导出 Task: billing-p3-mcp-notify #07 |
| `72f13c9` | feat(settings): 设置页新增「通知渠道」Bark 卡片，含四种状态与类型开关 feat(settings): 测试消息在按钮旁显示发送中、成功或失败原因 test(e2e): 用假 Bark 服务器配置并发送测试消息，检查 key 不回显 Task: billing-p3-mcp-notify #07 |
| `a2a6230` | fix(notify): 不补推的水位改用不复用的提醒序号，删账号后新提醒照常推送 fix(notify): 发送异常按一次失败处理并记日志，一个渠道出错不影响整轮 fix(notify): Bark 服务器默认拒绝内网地址，保存与每次发送前按 IP 检查 fix(export): 恢复时已有 Bark 只合并类型开关，保留 key、地址与状态 feat(settings): 管理区新增「允许内网 Bark 服务器」开关，默认关 feat(settings): Bark 卡片注明不支持 Basic Auth，停用时类型开关淡化 test(notify): 补内网拦截、DNS 重绑定、序号复用、发送异常与恢复合并用例 Task: billing-p3-mcp-notify #07 |
| `8f47247` | feat(notify): 管理员可保存 Telegram bot token，用 getMe 校验，不回显不记日志 feat(notify): 清空 token 停用所有 Telegram 渠道；换 bot 作废绑定并提醒重绑 feat(notify): 用户生成 10 分钟一次性绑定码，私聊 /start 绑定，可解绑 feat(notify): 长轮询 getUpdates 持久化 offset，重启不重复处理更新 feat(notify): Telegram 接入投递核心，HTML 转义、≤4096 字符、遇 429 等待 feat(export): 导出不含 bot token 与绑定，恢复后 Telegram 未绑定并提示 test(notify): 用假 Telegram 服务器覆盖配置、绑定、轮询、推送与导出 Task: billing-p3-mcp-notify #08 |
| `0a89488` | feat(settings): 管理区新增「Telegram 机器人」卡片，可测试连接与清空 feat(settings): 通知渠道新增 Telegram 卡片，覆盖未配置到自动停用各状态 refactor(settings): Bark 与 Telegram 共用测试结果与类型开关组件 test(e2e): 未配置 bot 时管理区显示未配置，用户卡片没有绑定按钮 Task: billing-p3-mcp-notify #08 |
| `8443a4c` | fix(notify): getUpdates 与绑定回复遇 429 按 retry_after 等待后重试 fix(notify): retry_after 超过 60 秒不等待，这次推送或轮询按失败处理 fix(notify): 处理一批更新时每条先核对 bot，中途换 bot 就停，不写旧 offset fix(notify): 换 bot 或恢复作废的绑定标记需重绑，与自己解绑区分 fix(notify): 私聊 /start 不带码时提示到网页生成绑定链接 fix(settings): 自己解绑后显示普通未绑定说明，解绑改为灰底次级按钮 fix(settings): 保存 bot token 后只刷新 Telegram 管理与通知渠道数据 test(notify): 补 429 重试、等待上限、中途换 bot、解绑原因与无码回复用例 Task: billing-p3-mcp-notify #08 |
| `2b4e9d8` | feat(notify): 绑定 Telegram 的用户可设每日草稿汇总时间与开关，默认 20:00 feat(notify): 调度器按用户时区到点发汇总，有待处理草稿才发，每天最多一条 feat(notify): 汇总列各来源条数与最多 10 条可按钮处理的草稿，其余附草稿箱链接 feat(notify): 按钮回调按发送者绑定校验归属，重新检查后走网页同一确认路径 feat(notify): 按钮执行后应答回调并编辑原消息，逐行显示已确认、已丢弃或原因 refactor(ledger): AI 确认的可处理检查抽成 aiDraftProblem，供按钮复用 test(notify): 用假 Telegram 覆盖汇总设置、调度、内容、按钮回调与归属拒绝 Task: billing-p3-mcp-notify #09 |
| `5e7d4d8` | feat(settings): Telegram 已绑定时显示每日草稿汇总的开关与发送时间 Task: billing-p3-mcp-notify #09 |
| `dba81a8` | fix(notify): 汇总处理出错时日志先抹掉 bot token 再记 fix(notify): 汇总记录补 ledger_id，解绑、换 bot、账号被接走时删除 fix(notify): 调度器清理超过 7 天的汇总记录 fix(settings): 保存汇总时间后按钮旁显示已保存与发送时间 fix(settings): Telegram 停用时汇总区块降一档并说明暂不发送 test(notify): 补汇总日志脱敏、记录清理与删除账号级联用例 Task: billing-p3-mcp-notify #09 |
| `1b4f2d0` | docs(readme): 补 MCP 接入、通知与导出秘密的部署说明 Task: billing-p3-mcp-notify #10 |
| `de32600` | docs(readme): 更正 MCP 档位工具、确认范围与 Host 校验说明 Task: billing-p3-mcp-notify #10 |
| `f8ac419` | fix(notify): Bark 发送时连接锁定到检查通过的 IP，封住 DNS 重绑定间隙 test(notify): 补重绑定间隙、锁定地址连接、SNI 与跳转超时用例 docs(spec): 出站地址校验一行去掉重绑定剩余风险并指向新测试 Task: billing-p3-mcp-notify #11 |
| `d4d54ec` | fix(notify): Bark 出站改用单独的 barkFetch 注入点，不再从 fetchImpl 回退 test(notify): 补生产默认接线的重绑定组合用例与允许内网时不锁定地址断言 docs(spec): 出站地址校验一行更新注入点说明与测试行号 Task: billing-p3-mcp-notify #11 |
| `c35f290` | refactor(drafts): 草稿汇总列出范围改为复用 AI 确认的同一判断 refactor(notify): 重试与自动停用次数、9 类提醒标签前后端各只定义一处 test(notify): 补汇总与 AI 确认范围一致用例，断言推送失败文案次数 docs(spec): 目录结构补 shared/notify.ts Task: billing-p3-mcp-notify #12 |
| `e56e150` | refactor(notify): 重试次数由延迟表长度推出，不再另写一份 refactor(i18n): 9 类提醒名移到前后端共用的 zh-CN-notify.ts docs(spec): 目录结构补 zh-CN-notify.ts 与重试延迟说明 Task: billing-p3-mcp-notify #12 |
| `d17f67a` | fix(ui): 开关关闭态轨道改用实色令牌，浅深主题对比度均达 3:1 test(e2e): 设置页断言关闭态开关轨道与卡片底对比度不低于 3:1 docs(spec): 色表新增 --ctl-off，规则表开关对比度一行改为已修复 Task: billing-p3-mcp-notify #13 |
| `3209adf` | fix(settings): 渠道停用时只淡化类型标签，开关不降透明度，关闭态仍达 3:1 test(e2e): 开关对比度计入祖先透明度并覆盖渠道停用态 docs(spec): 开关令牌说明只留实测对比度，规则表补停用态 Task: billing-p3-mcp-notify #13 |
| `5a5070b` | fix(mcp): 账户、分类、商户、汇率查询工具参数出错也回中文并指明参数名 test(mcp): 四个早期查询工具补类型错误、未知参数与参数说明的用例 docs(spec): 规则表 MCP 工具参数一行改为查询工具已全部覆盖 Task: billing-p3-mcp-notify #14 |
| `80c4808` | fix(mcp): 必填参数传了但不合法时报类型或可选值错误，不再说必填 test(mcp): 补币种非法值与缺参区分、包含已归档账户的用例 docs(spec): 规则表 MCP 工具参数一行补 toolArgs 约定并更新行号 Task: billing-p3-mcp-notify #14 |

### Status

[OK] **Completed**


## Session 5: 流水派加订阅派：14 张工单逐张审查完成并验收归档
<!-- atw-session: v=2 fp=a93d4121d02ad47d -->

**Date**: 2026-12-08
**Task**: 流水派加订阅派：14 张工单逐张审查完成并验收归档
**Branch**: `flow-and-subscriptions`

### Summary

去余额、去核对、来源降为标签：工单 01–10 逐张审查完成；跨模型复查后新增 11–14（统计页空状态、草稿箱订阅设置、撤销跳过与 MCP 混合报错、PRODUCT.md 说法），无人值守在分支 flow-and-subscriptions 上逐张审查完成；日志复查（pi gpt-6.2-astra）要改 5 条已更正或留作等你处理（部署前查 0010/0012 迁移）；用户验收后归档。分支未推送、未合入 main。

### Git Commits

| Hash | Message |
|------|---------|
| `2bd957e` | feat(ui): 组件库补下拉、日期、范围、复选、单选与悬停提示，页面全部换上 feat(filters): 新增切换小标签、可删条件标签与来源分组勾选列表共用组件 test(conventions): src 不出现原生日期、下拉、复选、单选与 title 提示 docs(spec): 组件约定写明这几类控件必须用组件库并指向约定测试 Task: flow-and-subscriptions #01 |
| `da384f4` | fix(ui): 交易页恢复开始、结束两个日期框，搜索框改用组件库 Input fix(ui): 下拉与日历弹层改用更不透明的毛玻璃，今天加圆点不只靠颜色 fix(filters): 去掉来源列表里规格没有的「清空来源」，搜索改用 Input docs(spec): 规范改指向 categoryItems 与 Select，补日期范围例外与弹层令牌 Task: flow-and-subscriptions #01 |
| `5bb08f7` | feat(accounts): 账户改称来源，去掉余额、期初、还款日与余额校准 feat(db): 迁移删除来源的期初余额、期初日期、还款日与最近校准日四列 feat(ui): 来源页与表单不再显示余额，总览删除账户余额卡片 feat(mcp): 查询来源只返回名称、类型、币种、卡号后四位与归档 test(migrations): 旧结构库迁移后来源与交易不丢失 test: 删除余额与校准测试，转账改按交易记录断言，种子去掉余额 Task: flow-and-subscriptions #02 |
| `e0f9bb2` | fix(ui): 手机来源行改用「⋯」菜单，无账单导入标签移到副标题行 test: 迁移查列、来源字段全集与来源归属断言，失效时能报错 docs(spec): 目录与质量规范去掉余额影响与余额派生数据 Task: flow-and-subscriptions #02 |
| `6134ebf` | feat(ledger): 交易只剩支出、收入、退款，记一笔只能选支出或收入 feat(db): 迁移删除转账与余额调整及转入来源、金额、币种三列 feat(import): 非消费流水导入时直接跳过，预览与结果显示跳过笔数 feat(mcp): 提交交易草稿只收支出、收入、退款，转账给出原因 feat(ui): 导入页加非消费计数与只导支付宝微信的建议 feat(ui): 记一笔、交易与草稿详情去掉转账，统计去掉余额调整 test: 迁移删转账保留三种交易，统计口径与迁移前对照一致 docs(spec): 统计口径与导入跳过规则写入质量规范 Task: flow-and-subscriptions #03 |
| `f379875` | fix(mcp): 提交交易草稿逐条列出全部不合法条目，查询说明去掉转账 fix(import): 整份非消费流水也能完成导入，导入记录加格式不对计数 fix(db): 迁移只暂存存活交易的附件，新增导入记录格式不对一列 fix(ui): 手机导入记录按钮另起一行，深色分段控件选中块加亮 test: 多条坏草稿全部报出、全非消费导入留记录、临时表已删 docs(spec): AI 提交校验与分段控件选中色写入规范 Task: flow-and-subscriptions #03 |
| `865cb7a` | feat(subscription): 订阅可设到期自动记一笔与提前提醒天数，期不再核对扣款 feat(db): 迁移按来源无账单导入设自动记账，删核对列、价格变化表与来源列 feat(mcp): 订阅草稿与修改提议收自动记账和提醒天数，查询返回新期状态 feat(ui): 订阅表单主区域放开关与提醒天数，详情去掉匹配规则与手动关联 refactor(ledger): 删除自动匹配、手动关联与按实际扣费更新价格 test: 迁移映射、自动记账、已到期、删改自动那笔、跳过与撤销 docs(spec): 期的派生状态与红色用途按提醒清单改写 Task: flow-and-subscriptions #04 |
| `061ec2e` | fix(subscription): 重新打开自动记账只记今天及以后到期的期，不补记已到期的 fix(db): 迁移只保留自动记账那笔的关联，原对上与手动关联的期解除关联 fix(ui): 手机每期收成一行，已到期期的跳过改文字按钮，跳过按钮名带日期 fix(ui): 订阅表单自动记账与提醒天数做成等高并排的两张设置卡 test: 重新打开不补记、撤销跳过立刻再记、迁移后删导入交易期仍已记账 docs(spec): 动作接口版本号规则去掉更新价格与关联 Task: flow-and-subscriptions #04 |
| `7900fd6` | feat(reminder): 即将扣费按每个订阅的提前天数提醒，0 天为今天扣费 feat(notify): 推送类型去掉价格变化、宽限期、还款日与余额校准 feat(db): 迁移删除这几类未读提醒，渠道开关去掉对应条目 test: 提前 N 天、今天扣费、跳过不提醒、自动记账后提醒与迁移 docs(spec): 推送类型名的唯一来源说明按新类型改写 Task: flow-and-subscriptions #05 |
| `5dd3700` | fix(reminder): 提醒中心与未读数不含已删类型，自动记账提醒带扣费日期 fix(ui): 推送开关「试用转正」改为「试用结束」 test: 已读旧类型提醒不显示、补记两期各一条且可区分 docs(spec): 测试引用行号随新增用例更新 Task: flow-and-subscriptions #05 |
| `077c78e` | feat(api): 交易查询的来源、类型可传多个，不传为全部 feat(ui): 交易页顶部只留搜索、日期与筛选，其余条件进面板 feat(ui): 来源分组勾选多选，类型多选，已选条件成可删标签 test: 多来源多类型组合查询；来源勾选、标签删除与刷新保留 docs(spec): 测试与实现引用行号随改动更新 Task: flow-and-subscriptions #06 |
| `ff4674d` | fix(ui): 来源列表有已选时显示「清空来源」，面板底部按钮始终可见 fix(ui): 日期与来源按钮的无障碍名改用 i18n 格式函数 test: 「全部清除」后日期与搜索词保留，已选来源时有「清空来源」 docs(spec): 筛选收拢写明「清空来源」，测试引用行号随改动更新 Task: flow-and-subscriptions #06 |
| `ce07762` | feat(api): 月度收支与分类占比可按来源筛选，可传多个，不传为全部 feat(ui): 统计页加来源筛选弹层，选择写进网址，点分类跳交易页带上来源 feat(ui): 所选来源没有交易时显示空状态，订阅成本照常显示 refactor(ui): 来源分组勾选列表拆出 SourceList 与 groupSources 供两页共用 test: 统计按来源筛选的服务层、接口与端到端用例 docs(spec): 写明统计来源筛选口径与样式，引用行号随改动更新 Task: flow-and-subscriptions #07 |
| `74077bc` | fix(api): 选了来源且当前范围内没有交易时月度收支也标记为空 fix(ui): 来源空状态时页头保留时间范围，空状态文案缩短不留孤字 refactor: 多值网址参数读写抽成 getAll、setAll 与服务端 multi test: 范围内无数据、月均按所选来源首笔、退款按自身来源计入 docs(spec): 共用组件表补来源列表与多值参数工具，口径与行号更新 Task: flow-and-subscriptions #07 |
| `67c62aa` | feat(ui): 设置页桌面左侧分组导航加右侧单列，手机单列加吸附锚点 feat(ui): 当前分组写进网址 section 参数，刷新停在同一组 fix(api): 提醒与推送里的设置页链接带上对应分组 test: 桌面切换分组刷新保留、手机点锚点跳转，原设置用例按分组进入 docs(spec): 设置页分组布局补网址参数、深链与同一棵树的写法 Task: flow-and-subscriptions #08 |
| `c4e88fb` | fix(ui): 手机锚点随滚动更新当前分组并高亮，网址分组变了就滚过去 fix(ui): 首次定位在上方内容加载撑高时重新对齐，Bark 说明不留孤字 refactor: 设置分组与设置页链接抽到 shared/settings，前后端共用 test: 提醒链接用共享分组，切组输入不丢，锚点不盖住分组标题 docs(spec): 设置页分组布局补高亮、共享定义与测试引用，修正过期行号 Task: flow-and-subscriptions #08 |
| `9a109c4` | feat(mcp): 新增分类与商户工具，新建、改名、移动分类，设商户分类、加别名 feat(db): 新增 ai_catalog_ops 表记下分类商户工具的幂等键与首次结果 test: 各档位工具清单、五个工具的成功与拒绝、幂等与账本隔离 docs(adr): 0001 补分类与商户直接生效的例外，修正过期行号 docs(spec): 规则表补 AI 管理分类与商户一行 Task: flow-and-subscriptions #09 |
| `28399c0` | fix(api): 分类同一层不能重名，新建、改名、移动时拒绝并给原因 fix(api): 分类名最多 20 字、别名最多 60 字，网页与 MCP 共用 fix(mcp): 新建子分类给了与大类相反的收支类型时拒绝 test: 重名、名称与别名长度、子分类收支类型、恢复后清空幂等记录 docs(spec): 规则表补重名与长度规则、注明档位再核对不可达 docs(spec): 数据库约定补幂等结果里的 id 不随删除同步 Task: flow-and-subscriptions #09 |
| `49277e9` | fix(ui): 弹窗、弹层、菜单、提示与手机顶栏统一用不透明一档的毛玻璃 fix(ui): 试用转正统一叫试用结束，手机汇率数字不再被标签挤成省略号 fix(ui): 分段控件未选项文字加深到 4.5:1，提醒未读带读屏文字 fix(ui): 订阅列表桌面各列上下对齐，手机两个标签上下叠放 test: 消息目录禁用旧说法、毛玻璃面板约定，手机汇率不截断 docs: PRODUCT 与 README 改为流水统计加订阅提醒清单 docs(spec): 毛玻璃分工、未选项文字令牌、列表对齐与未读读屏 Task: flow-and-subscriptions #10 |
| `9cebc2b` | fix(ui): 试用状态统一用橙色，草稿行标签与按钮顺序一致，分段数量不写死灰色 fix(ui): 设置页分类与商户的分组小标题只给读屏，不与卡片标题重复 refactor: 试用结束那期的字段与消息键改叫 endsTrial、trialEndsIn test: 手机汇率断言补量数字本身，设置分组小标题只给读屏 docs: PRODUCT 注明分类商户整理例外、统计以支出为主、转给他人的消费 docs(spec): 同步试用叫法、两条约定测试与未读读屏，补页面间统一规则 Task: flow-and-subscriptions #10 |
| `652ae72` | feat(pwa): 加应用图标与 manifest，可添加到主屏幕独立打开 |
| `fd97f7a` | fix(reports): 月度收支为空时只换掉月度收支卡，分类占比照常按自己的时段显示 test(e2e): 所选来源只在今年有交易、月度范围切到去年时分类占比仍显示数据 Task: flow-and-subscriptions #11 |
| `0de7b5a` | fix(drafts): 订阅草稿与修改提议显示到期自动记一笔、提前几天提醒 refactor(subs): 订阅这两项的默认值改由共享常量定义，服务端与草稿箱共用 test(e2e): 草稿箱订阅设置显示中文名与值，不露英文键与布尔值 Task: flow-and-subscriptions #12 |
| `2f96386` | refactor(drafts): 提醒天数沿用通用文案「N 天」，不另加重复的消息 Task: flow-and-subscriptions #12 |
| `a2a705e` | fix(drafts): 订阅卡设置行与标题列左缘对齐，冒号文案改走消息目录 refactor(subs): 订阅表单的自动记账与提醒天数初始值改用共享默认值 Task: flow-and-subscriptions #12 |
| `1107b69` | fix(subs): 用户撤销跳过的那一期立刻记账，不受重开自动记账日期限制 fix(mcp): 提交交易草稿把参数类型错与规则错误一起逐条报出 test(subs): 重开自动记账后撤销跳过立刻记一笔 test(mcp): 一批里转账与金额类型错同时报出且一条不写 docs(spec): 规则表更新订阅自动记账与 AI 提交校验两行 Task: flow-and-subscriptions #13 |
| `540834d` | fix(subs): 撤销跳过只豁免原为已跳过的那一期，缺汇率时拒绝并保持已跳过 refactor(ai): 合并提交交易草稿上方的两段注释 test(subs): 从未跳过的期撤销跳过不补记；外币缺汇率撤销跳过被拒 docs(spec): 规则表订阅自动记账一行补豁免条件与缺汇率拒绝 Task: flow-and-subscriptions #13 |
| `7b69f52` | docs(product): 退款改为导入时关联原支出，交易币种跟随来源币种 Task: flow-and-subscriptions #14 |

### Status

[OK] **Completed**


## Session 6: 界面动效：液态玻璃开场卡与六处页面动画
<!-- atw-session: v=2 fp=7e631e4526ee8784 -->

**Date**: 2026-12-08
**Task**: 界面动效：液态玻璃开场卡与六处页面动画
**Branch**: `main`

### Summary

OpenDesign 原型定稿后，按 8 张工单逐张审查做完：液态玻璃卡与色调设置、开场过场（约 2.5 秒，刷新不播）、记一笔迷你卡刷卡、草稿箱飞入已入账计数、统计图表生长换位、导入小票、订阅期次盖章、跨页面一致性（曲线与时长收口到 motion.ts，减少动效全站 ≤200ms）。用户决定：开场时长按原型、记一笔卡后光晕与手机并排布局、手机印章 11px 例外、原型数值写入规范、总览入场 240ms 例外。验收通过并归档。

### Git Commits

| Hash | Message |
|------|---------|
| `576ca5d` | docs(spec): 设计规范加入液态玻璃卡与页面反馈动效，放宽卡片玻璃限制 chore(task): 动效任务需求、设计说明、8 张工单与原型副本 Task: ui-motion-liquid-glass |
| `5cdb2f1` | feat(settings): 个人设置加玻璃色调（清透 / 蓝 / 暖灰），存账号并随备份恢复 feat(web): 共用液态玻璃卡组件，三档尺寸，不支持 url 滤镜时降级模糊 test: 色调迁移、设置接口、备份恢复、约定测试与设置页端到端用例 Task: ui-motion-liquid-glass #01 |
| `67310fb` | fix(web): 液态玻璃卡色调直接切换，去掉背景色过渡，动效只改 transform / opacity Task: ui-motion-liquid-glass #01 |
| `58b9f63` | docs(spec): 液态玻璃卡补记迷你卡与预览档折射 scale 40，色调切换不做颜色过渡 chore(task): 工单 01 审查通过并关单 Task: ui-motion-liquid-glass #01 |
| `bb3c07e` | feat(web): 打开应用播放液态玻璃开场，卡片飞进品牌位，刷新不重播 feat(web): 开场不拦截点击，点任意处、跳过或 Esc 结束，减少动效只淡出 test: 开场的标签页标记、点击穿透、跳过、深层地址、引导页与减少动效用例 Task: ui-motion-liquid-glass #02 |
| `549ccf3` | fix(web): 开场中正文设 inert，卡片下补一块蓝色光斑，手机跳过点击区补足 fix(web): 开场标记读写只接住存储抛出的 DOMException，不再空 catch test: 开场跳过、Esc、点记一笔与点正文只等 300ms，补点击区与 inert 检查 Task: ui-motion-liquid-glass #02 |
| `3958a86` | docs(spec): 状态规范补开场阶段与会话标记，目录规范补 intro.ts，规则表加过场 e2e 只等 300ms docs(task): 开场时长按原型改为约 2.5 秒（用户确认），工单 02 审查通过并关单 Task: ui-motion-liquid-glass #02 |
| `1fe7821` | feat(web): 记一笔来源处加迷你液态玻璃卡，写当前来源名，换来源时淡出淡入 feat(web): 点保存时迷你卡与请求并行刷卡 300ms，减少动效只做 160ms 淡入 test: 迷你卡名称跟随来源、保存刷卡、失败回位、减少动效不位移与手机用例 Task: ui-motion-liquid-glass #03 |
| `f0d4d52` | fix(web): 手机上迷你卡缩小并排在来源左边，卡片区约 100px，保存留在首屏 fix(web): 迷你卡舞台垫蓝色光晕，小字改 13px 次文字色，无来源时回退默认名 fix(web): 名称淡出被取消时只吞 AbortError，其他异常照常抛出 test: 手机默认状态下「保存」「取消」在视口内 Task: ui-motion-liquid-glass #03 |
| `660b177` | docs(spec): 记一笔刷卡规范对齐需求：不做连续记账、卡后光晕、手机并排布局 docs(task): 记一笔卡后光晕按用户决定写进需求，工单 03 审查通过并关单 Task: ui-motion-liquid-glass #03 |
| `50a2b72` | feat(web): 草稿箱页头加「已入账 N 条」计数，只记本次停留期间确认成功的条数 feat(web): 确认成功后被移除的行依次收拢，金额小胶囊飞向计数，计数滚动并回弹 refactor(web): 草稿确认不再飞向导航「交易」，删去不再使用的 flyToTransactions test: 单条、整批、确认全部累加计数，失败不飞不计数，离开清零与减少动效 Task: ui-motion-liquid-glass #04 |
| `9e28ad0` | fix(web): 只认领请求前要确认且未被丢弃的行，同批丢弃的那条照原样收起 fix(web): 计数胶囊首枚金额落地前只是透明落点，回弹结束后才出现对勾 fix(web): 计数胶囊底色直接切换；金额小胶囊白字改压 --accent-strong test: 确认全部进行中丢弃其中一条，被丢弃的不飞小胶囊、不计数 Task: ui-motion-liquid-glass #04 |
| `f344c16` | docs(spec): 草稿箱飞入计数规范补对勾颜色、透明落点与丢弃行不认领，组件规范去掉飞向交易 chore(task): 工单 04 审查通过并关单 Task: ui-motion-liquid-glass #04 |
| `e592dfb` | feat(web): 统计柱状图与排行条形出现时从 0 长出，长度变化只用缩放过渡 feat(web): 排行名次变化时条形平滑换位，图表金额首次出现从 0 滚到目标值 refactor(web): 减少动效判断与缓动曲线移到 motion.ts，fly.ts 照旧导出 test: 起始缩放比例；切换月份时条形过渡、换位且不重叠，减少动效直接到位 Task: ui-motion-liquid-glass #05 |
| `43e173a` | fix(web): 统计页切换范围或来源时保留上一份数据，图表从旧值过渡不重新长出 fix(web): 图表金额进入视口后才从 0 滚动，读屏另读最终值；总额不再从 0 滚 fix(web): 柱子归零后再出现时从 0 长出，不从消失前的长度过渡 test: 切换来源时条形不重挂、从旧长度过渡；归零的柱子再出现时从 0 长出 Task: ui-motion-liquid-glass #05 |
| `7060b80` | docs(spec): 统计图表动效规范补生长与换位时长、读屏最终值、切换时保留上一份数据 chore(task): 工单 05 审查通过并关单 Task: ui-motion-liquid-glass #05 |
| `922bb00` | feat(server): 导入预览返回 sample，最多 8 条将进草稿箱的交易，按账单原顺序 feat(web): 导入预览加锯齿边小票逐行打印交易，打完后统计数字依次滚出 feat(web): 之前导入过、格式不对、需人工处理大于 0 时用 --warn 色加图标 test: 预览 sample 的条数、顺序、只含进草稿箱的行，全部跳过时为空 test: e2e 小票内容与空提示、打印中可点换文件、减少动效直接完整显示 Task: ui-motion-liquid-glass #06 |
| `cc504a1` | fix(web): 小票列表 DOM 按账单原顺序、表头在前，视觉倒序改用 CSS fix(web): 小票舞台底部加 24px 内边距，锯齿下的阴影不再被裁 test: e2e 超过 8 条只打前 8 条并写明共几条，解析失败不出现小票 Task: ui-motion-liquid-glass #06 |
| `6aa86f3` | docs(spec): 导入小票规范补 sample 来源、读屏顺序、小票令牌与时长 chore(task): 工单 06 审查通过并关单 Task: ui-motion-liquid-glass #06 |
| `c279af8` | feat(web): 订阅期次进入视口时各行按 90ms 依次淡入点亮 feat(web): 今天扣费一期的状态标签外加蓝色描边，进入时向外脉冲两次 feat(web): 跳过成功后状态处翻面落下灰色圆形「已跳过」印章，撤销翻回 fix(web): 跳过与撤销共用一个按钮位置，请求成功后焦点不丢 test: e2e 跳过失败不盖章、跳过出现印章与撤销、减少动效时直接切换 test: e2e 统计用例在页面内点月度柱前先等柱子出现，去掉加载竞态 Task: ui-motion-liquid-glass #07 |
| `95b84d4` | fix(web): 印章悬在原标签位上，不撑高所在行；手机上缩小一号不压金额 fix(server): 撤销跳过返回「已撤销跳过 订阅名 日期 这一期」，读屏听得出 test: 撤销跳过的返回消息写明订阅名与哪一期 test: e2e 恢复「已跳过」原断言，加跳过前后行高不变与撤销提示断言 test: e2e 统计用例点 12 月柱子前同样先等柱子出现 Task: ui-motion-liquid-glass #07 |
| `d515954` | docs(spec): 订阅期次印章规范补占位不撑行、读屏文案与手机字号例外，规则表加 e2e 点数据元素前先等出现 chore(task): 工单 07 审查通过并关单 Task: ui-motion-liquid-glass #07 |
| `a7144cf` | refactor(web): 动效曲线与时长令牌集中到 motion.ts，七处改为引用具名常量 refactor(web): 去掉 fly.ts 对 reduced 与曲线的转手导出，改从 motion.ts 导入 refactor(web): 数字滚动的减少动效判断统一用 reduced()，翻面函数改名 TURN fix(web): 减少动效时总览卡片不再依次错开，只做 200ms 淡入 fix(web): 减少动效时草稿箱处理完的对勾淡入不超过 200ms fix(web): 导入页手机单列改用 minmax(0,1fr)，小票不再撑出横向滚动 test: 约定检查七处动效不手写曲线与时长，不从 fly.ts 导入 Task: ui-motion-liquid-glass #08 |
| `7afa846` | fix(web): 减少动效时轻提示、对话框、遮罩、下拉与弹层都不超过 200ms fix(web): 减少动效时下拉选中值直接切换，加载骨架的脉冲停住 fix(web): 本机记住减少动效设置，账号设置返回前就生效 fix(web): 记一笔迷你卡说明字改用主文字色，深色加淡暗光，对比度达 4.5:1 feat(web): 设置页色调预览卡背后垫一层蓝色光晕，看得出折射 refactor(web): 顶栏、轻提示、钱包卡等的曲线与时长改为引用动效令牌 test: 约定检查扫描 src 全部文件，补关键字曲线、Tailwind 任意时长与 ./fly 导入 Task: ui-motion-liquid-glass #08 |
| `7dac915` | docs(spec): 动效规范追加原型时间线与各处时长、总览入场例外、共用组件减少动效与曲线收口规则 chore(task): 工单 08 审查通过并关单 Task: ui-motion-liquid-glass #08 |
| `fdba533` | chore(task): 动效任务 8 张工单全部完成，转入验收 Task: ui-motion-liquid-glass |
| `c54dfe5` | chore(task): ui-motion-liquid-glass 验收检查 Task: ui-motion-liquid-glass |

### Status

[OK] **Completed**


## Session 7: 订阅标记已支付：工单 04 导入疑似重复与整任务验收归档
<!-- atw-session: v=2 fp=1c2b9d13c012f4dd -->

**Date**: 2026-12-09
**Task**: 订阅标记已支付：工单 04 导入疑似重复与整任务验收归档
**Branch**: `feat/sub-mark-paid`

### Summary

完成工单 04：导入支出与订阅记的那笔（同来源、3 天内、金额相等或换算过币种 ±5%）标疑似重复，新增「用导入的这条替换」（期仍为已记账、改关联导入交易）；按用户决定，替换后撤销导入期回到未付；后对应来源时重判，提示与 canReplace 按现状算。三维审查后修复，单测 652、e2e 42 通过。整任务验收 32 条全部满足（撤销按钮位置经用户认可），任务 12-09-sub-mark-paid-and-sort 已归档；分支 feat/sub-mark-paid 未合并。

### Git Commits

| Hash | Message |
|------|---------|
| `9a2b2d9` | feat(server): 导入支出与订阅记的那笔认作疑似重复，可用导入的这条替换 fix(server): 替换后撤销导入期回到未付，后对应来源时重判疑似重复 feat(web): 草稿箱指向订阅交易的疑似重复加「用导入的这条替换」 test: 3 天与 5% 边界、替换与撤销导入的服务、接口与端到端用例 docs(spec): 规则表补导入疑似重复与替换口径，订阅关联交易口径更新 Task: sub-mark-paid-and-sort #04 |

### Status

[OK] **Completed**


## Session 8: 订阅页改版：工单 06 手机总览断字修复与验收归档
<!-- atw-session: v=2 fp=b1fd006fda597217 -->

**Date**: 2026-12-11
**Task**: 订阅页改版：工单 06 手机总览断字修复与验收归档
**Branch**: `main`

### Summary

实施工单 06：总览卡说明文案改为词块数组并逐块不换行，手机 390 下不再断成「不含已取 / 消」；e2e 新增逐字测换行位置的断字检查（先红后绿），三维审查无硬违规，规范写回规则表与 design-system。全量 vitest 707、e2e 44 通过。第二次验收：PRD 10 条与工单 06 四条满足，工单 05 lint 条目（项目无 lint 工具）经用户认可勾选；任务 sub-filter-views-icons 收下并归档（分支字段均为 main，按未走 PR 跳过分支校验）。

### Git Commits

| Hash | Message |
|------|---------|
| `c4b2985` | fix(subscriptions): 手机总览卡三列说明按词块换行，不再断成「不含已取 / 消」 test(e2e): 390 下逐字量总览卡说明换行位置，断在词中间即报错 docs(spec): 写回总览卡说明按词块换行规则与取值 Task: sub-filter-views-icons #06 |
| `ecffb42` | chore(task): 全部工单完成，任务转入验收 (sub-filter-views-icons) |
| `de78911` | chore(task): 验收勾选工单 06 四条 (sub-filter-views-icons) |
| `ec289c6` | chore(task): 验收收下，工单 05 的 lint 条目经用户认可后勾选 (sub-filter-views-icons) |

### Status

[OK] **Completed**
