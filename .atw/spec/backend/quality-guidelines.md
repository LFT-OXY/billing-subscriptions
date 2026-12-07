# 质量规范（后端）

## Rule Table

| Rule | Enforced by | Where | Source | Expires |
|------|-------------|-------|--------|---------|
| 业务规则以原型逻辑模块为准，6 个演练场景结果与原型一致 | test | `tests/scenarios.test.ts` | 12-06-billing-p1-core | — |
| 用户 A 的任何接口拿不到用户 B 的数据；管理员接口只有账号字段 | test | `tests/http.test.ts`「用户隔离」 | 12-06-billing-p1-core | — |
| 订阅自动记账：关联交易只用于自动记的那一笔（迁移解除原对上 / 手动关联）；那笔被删→期转已跳过、系统不再补记，用户撤销跳过→立刻再记；关掉后重新打开只记 `autoPostFrom`（打开当天）及以后到期的期，之前已过扣费日的保持已到期（用户 2026-12-07 拍板） | test | `tests/ledger.test.ts:383`、`:403`；`tests/migrations.test.ts:145`；实现 `server/services/ledger.ts` 自动记账循环的 `autoPostFrom` 判断 | 12-07-flow-and-subscriptions 工单 04 审查 | — |
| 提醒中心列表与未读数不显示已删除的提醒类型（价格变化、宽限期、可能漏扣、还款日、余额校准；迁移 0013 只删未读，已读的历史留在库里）；推送类型开关保留三类订阅提醒与汇率拉取失败、备份失败两个系统告警（用户 2026-12-07 拍板） | test | `tests/ledger.test.ts:512`；实现 `server/services/ledger.ts` 的 `REMOVED_REMINDER_KINDS` | 12-07-flow-and-subscriptions 工单 05 审查 | — |
| 已推送或已部署的迁移文件不修改，另写新迁移 | Docs only | database-guidelines.md「迁移」（迁移器不校验文件内容，无检查） | 12-07-flow-and-subscriptions 工单 03 审查 | — |
| 重建父表的迁移先暂存级联子表行再放回，测试断言子表行保留、临时表已删 | test（按迁移逐个写，无通用检查） | `tests/migrations.test.ts:114`；范例 `server/db/migrations/0010_three_tx_kinds.sql:7` | 12-07-flow-and-subscriptions 工单 03 | — |
| 删列迁移的测试用 `PRAGMA table_info` 查实际列，保留字段测试断言完整键集合 | test（按迁移逐个写，无通用检查） | `tests/migrations.test.ts:39`、`tests/ledger.test.ts`（`SOURCE_KEYS`）；写法见 database-guidelines.md「迁移」 | 12-07-flow-and-subscriptions 工单 02 审查 | — |
| 修改接口必须带版本号，版本不符 409 | test | `tests/http.test.ts`「乐观并发」「修改接口必须带版本号」 | 评审发现（P1） | — |
| 修改接口必须带版本号的范围包括作用于带版本号记录的动作接口（改订阅状态：不续费、退订、恢复）：缺版本号 422、版本不符 409 且记录不变；扣费期、提醒这类没有版本号的记录上的动作（跳过、撤销跳过、标已读等）不要求 | test | `tests/http.test.ts`「订阅的动作接口用旧版本号返回 409，订阅不变」「订阅的动作接口必须带版本号，用当前版本号照常可用」 | 跨模型复查（P1） | — |
| 修改只接受白名单字段 | test | `tests/review-fixes.test.ts`「数据隔离」 | 评审发现（P1） | — |
| 统计口径：交易只有支出、收入、退款三种（转账与余额调整已由迁移 `0010_three_tx_kinds` 删除，月度汇总不再有 `adjustment` 一栏）；退款冲减原支出；月均支出只算已结束的月份，并从首笔交易所在月份算起（没有交易为空）；本月汇总复用同一函数，结果与改造前一致；三种交易的月度收支与分类占比与删除转账前一致；月度收支与分类占比可按来源筛选（`accountId` 可重复，缺省为全部），只算所选来源上的交易（退款按它自己的来源），月均从所选来源的首笔交易算起、选了来源时 `empty` 指所选来源在这段范围内没有交易（不选来源仍指整个账本没有交易），可选年份仍按整个账本；订阅成本不受来源影响 | test | `tests/reports.test.ts`「统计按来源筛选」服务层与接口两组、`server/domain/stats.test.ts`「趋势的合计与月均」（`:70` 账本中途开始）、`tests/reports.test.ts:55`、本月汇总前后对照 `tests/fixtures/month-summary-before.json`、删转账前后对照 `tests/fixtures/stats-before-three-kinds.json`（`tests/reports.test.ts`「统计口径：交易只剩三种后…」） | 12-06-billing-p2-reports 工单 02（月均口径由用户 2026-12-06 拍板）；12-07-flow-and-subscriptions 工单 03 | — |
| 交易按分类筛选时，关联了原支出（`refundOf`）的退款按原支出的分类归集（原支出无分类时用退款自己的），与统计分类占比口径一致；列表另给 `refundCategoryLabel` 注明「按原支出：…」，退款自身分类不变 | test | `tests/reports.test.ts:227`「点分类打开的交易页能对上…」；实现 `server/services/ledger.ts:527`（筛选）、`:560`（提示）。口径另有一份在 `statItems`（`ledger.ts:1333`），改口径两处同改 | 12-06-billing-p2-reports 工单 03（用户 2026-12-06 选「保留并加提示」） | — |
| 订阅成本折算（统计页）：月 = 金额 ÷ 间隔，年 ÷(12×间隔)，周 ×52÷12÷间隔，日 ×365÷12÷间隔，年均 = 月均 × 12；整数分只在每行最终结果取整一次，合计为各行取整后相加；试用按转正价、未到期的不续费计入、已退订已到期不计、从未取到汇率的不计入合计 | test | `server/domain/sub-cost.test.ts`「订阅成本：各周期折算成月均、年均（整数分）」；实现 `server/domain/sub-cost.ts`。已知分歧：订阅列表与总览仍用旧折算 `server/services/ledger.ts` 的 `listSubscriptions` / `subscriptionCosts()`（外币先取整、年均 = 取整月均 × 12、总览只算扣费中），两处数值可差几分到整笔，未统一 | 12-06-billing-p2-reports 工单 04 | — |
| 分类列表（各处分类下拉的数据源）支出在前、收入在后，各自按同层 sort；调整顺序只在同层、同收支类型内重写 sort | test | `tests/categories.test.ts:45`–`:70`；实现 `server/services/ledger.ts:171` | 12-06-billing-p2-reports 工单 05 | — |
| 一个名字只识别一个商户：改名与加别名共用 `merchantsUsingName` 查重（不分大小写，名称与别名都算），撞上别的商户提示改用合并；改名旧名留作别名、同步交易显示名不升版本号；有交易的商户不能删，无交易删除时别名与规则一并删、认到它的待确认草稿改未知商户；商户列表按建立顺序（交易筛选下拉沿用），`autoCategoryId` 由 `categoryForMerchant` 给出 | test | `tests/merchants.test.ts`（:47–:268）；实现 `server/services/ledger.ts:335`、`:425`。识别规则（`merchantFor`）：先找名称或别名完全相等（不分大小写），没有再取包含命中最长的，一样长按建立顺序（`loadMerchants` 按 rowid）；互相包含的别名（「美团」「美团买菜」）可以并存，靠最长匹配区分 | 12-06-billing-p2-reports 工单 06 | — |
| 商户合并与撤销各在一个事务内，中途失败不留部分改动；合并不改交易分类与版本号；撤销只许某保留商户最近一次未撤销的合并，恢复的名称与别名经 `merchantsUsingName` 与其他商户查重，并与保留商户撤销后的名称和剩余别名（去掉合并时加的别名）比对，都不分大小写，撞上就拒绝、什么都不改；撞上的是商户名称时提示先改名再去掉旧名留下的别名（`mergeUndoNameIsMerchant`），撞上别名时提示去掉别名；合并后改写过的规则留在保留商户；合并记录不进导出 | test | `tests/merchant-merge.test.ts`（:59–:496，撤销查重 :293–:339，回滚 :385、:400）；实现 `server/services/ledger.ts:577`–`:580` | 12-06-billing-p2-reports 工单 07；工单 13（跨模型复查要改 2） | — |
| 拆出别名在一个事务内：新建商户、别名换新 ID 移过去；勾选迁移时只迁来源为支付宝 / 微信且对方名称包含该别名的交易与待确认导入草稿，不看商户显示名，手动交易不迁；不写合并记录 | test | `tests/merchant-split.test.ts` | 12-06-billing-p2-reports 工单 08（匹配口径与草稿跟迁由用户 2026-12-06 确认） | — |
| 「商户 → 分类」规则：每个商户最多一条，已有时新建被拒；改分类来源变手动、日期为今天；改或删不回写已入账交易；删除规则在同一事务里清空该商户的默认分类，之后不再自动填分类，直到确认草稿时再次学到（`tests/category-rules.test.ts:116`，实现 `server/services/ledger.ts:740`；撤销合并仍照快照恢复被并入商户的规则与默认分类）；确认草稿时的学习只更新来源为「学到的」规则，手动规则不被覆盖（P1 行为变化）；自动填分类（`categoryForMerchant(merchantId, kind)`）只取与交易收支类型对得上的规则或商户默认分类，退款按支出 | test | `tests/category-rules.test.ts`（:57–:308，学习 :178、按类型匹配 :207）；实现 `server/services/ledger.ts:667` | 12-06-billing-p2-reports 工单 09（按类型匹配由用户 2026-12-06 决定）；工单 14（删除清空默认分类，用户 2026-12-07 确认） | — |
| 汇率批量维护：月视图给每天汇率与来源（手动按账本、自动全站共用）；批量写入单次上限 366、每条校验日期 / 汇率为正 / 币种只 USD 与 JPY，任一条无效整批拒绝并返回逐行错误；批量删除只删本账本手动覆盖；取汇率的替代规则（`rateFor`，之前最近一天，同日手动优先）不变，删除后不一定回到自动汇率 | test | `tests/fx-batch.test.ts`、`tests/fx-paste.test.ts`；实现 `server/services/ledger.ts:769`–`:821`、`server/services/fx.ts:16` | 12-06-billing-p2-reports 工单 10 | — |
| MCP 令牌只存哈希（`hashToken`），明文只在创建响应里出现一次；列表只有名称、档位、创建时间、最后使用时间；管理员接口与导出不含令牌；从导出恢复时在 `restoreAll` 事务内吊销本用户全部令牌 | test | `tests/mcp.test.ts:101`、`:145`、`:169`；实现 `server/services/api-tokens.ts:33`、`server/services/ledger.ts:2070` | 12-06-billing-p3-mcp-notify 工单 01 | — |
| `/mcp` 鉴权顺序：配了 `PUBLIC_ORIGIN` 时先校验 Host（信任代理取 `X-Forwarded-Host`，含端口精确比较）→ Origin 存在时与部署地址精确比较（含端口，不用 SDK 只比主机名的 `originValidationResponse`）→ Bearer 令牌（401 带 `WWW-Authenticate: Bearer`）→ 每令牌每分钟 60 次限流（429）→ 通过后才写 `lastUsedAt`；令牌明文不入日志 | test | `tests/mcp.test.ts:192`–`:268`；实现 `server/mcp/server.ts:120`–`:130`、`server/http/app.ts:479` | 12-06-billing-p3-mcp-notify 工单 01（Host 校验与限流后再记使用时间来自审查） | — |
| MCP 工具参数：类型不对、不认识的参数名都返回中文可读错误（`isError` + `msg.mcp.*`），不让 SDK 回英文校验信息、不悄悄丢弃未知参数——新工具用宽松 schema + `badParam(args, 参数类型表)`（`server/mcp/server.ts:65`；参数对象用 `toolArgs()` 包，`required()` 标的参数才会写进发给客户端的 required；缺失报「必填」，传了但不合法报类型或可选值错误）、错误统一走 `fail()`（`:29`）；分页用 `limit`/`offset`，多取一条判断 `hasMore`，每页上限 200 | test（查询工具全部覆盖，含 `list_accounts`、`list_categories`、`list_merchants`、`get_fx_rate`） | `tests/mcp.test.ts:427`、`:440`、`:469` | 12-06-billing-p3-mcp-notify 工单 02 审查 | — |
| AI 提交幂等：幂等键 + 请求指纹（`requestHash`）只存在批次第一条草稿上，同键同内容按批次 id 返回首次全部结果，同键不同内容拒绝；唯一性靠 `drafts_ledger_idem`（`server/db/schema.ts:242`）。**草稿行从不物理删除**（丢弃、确认只改状态），否则首条一删幂等就失效；恢复导出时 AI 批次换新 id、同批仍归一批 | test（幂等）；Docs only（「草稿不物理删除」未有检查） | `tests/mcp.test.ts:594`；实现 `server/services/ledger.ts:1636`–`:1639` | 12-06-billing-p3-mcp-notify 工单 03 | — |
| AI 提交交易的校验与网页记账一致：来源已归档在提交时拒绝；有多条不合法时整次不提交，逐条列出第几条与原因（转账、余额调整给专门原因） | test | `tests/mcp.test.ts`「参数非法时整次拒绝并返回指明第几条的可读错误」；实现 `server/services/ledger.ts` 的 `submitAiTransactionDrafts` | 12-06-billing-p3-mcp-notify 工单 03 审查；12-07-flow-and-subscriptions 工单 03 审查（逐条列出由用户拍板） | — |
| AI 修改/删除提议：删除提议只针对交易（P1 没有删除订阅，用户 2026-12-07 选方案 A），订阅只能提议修改，确认走 `updateSubscription` 带版本号、冲突规则同 P1；订阅提议负载带 `targetType:'subscription'`，缺省按交易；提议与提交共用幂等键规则；空提议或与原记录相同时拒绝 | test | `tests/mcp.test.ts:742`–`:888`；实现 `server/services/ledger.ts:1756`（订阅不能删除提议）、`:1855`（`confirmSubProposal`）、`:1636`（`aiSubmission`） | 12-06-billing-p3-mcp-notify 工单 04 | — |
| 附件：BLOB 存 SQLite、单一归属（草稿 / 交易 / 订阅之一）外键 `ON DELETE cascade`；随草稿的走向集中在 `resolveDraft`（`server/services/ledger.ts:1526`）：确认转挂到生成或被修改的记录，丢弃与删除提议确认时删除；草稿行仍不物理删除；附件幂等键另建唯一约束（PRD 要求），附件被删后其键可重用（已知，接受）；订阅一半只有外键兜底（无删除订阅入口，工单 04 方案 A） | test（订阅删除一半除外） | `tests/mcp.test.ts:961`–`:1208` | 12-06-billing-p3-mcp-notify 工单 05 | — |
| 自己导出的文件一定能恢复——含附件：恢复接口上限随 `maxUploadBytes` 推算（50 MB + ⌈上传上限×4/3⌉×10，`server/http/app.ts:481`），超限返回中文 JSON 413 | test | `tests/mcp.test.ts:1167` | 12-06-billing-p3-mcp-notify 工单 05 审查 | — |
| 不用分组重复的正则（如 `^(?:[A-Za-z0-9+/]{4})*…$`）校验可能达 MB 级的字符串：会栈溢出导致上传/恢复 500；base64 统一用 `isBase64`（`server/services/ledger.ts:133`） | test | `tests/mcp.test.ts:1167`（20 MB 附件恢复） | 12-06-billing-p3-mcp-notify 工单 05 修复中发现 | — |
| AI 确认（确认档 `confirm_drafts`）：只确认来源为 AI 或手动、类型为交易或订阅、`blockers` 为空的待处理草稿（范围与 Telegram 按钮相同，导入草稿逐条拒绝——用户 2026-12-07 确认）；逐条走网页 `confirmDraft`、每条各自事务，一条失败不影响其余；超 50 条整次拒绝；处理函数执行时再校验档位 | test（执行时档位再校验的拒绝分支经 `/mcp` 不可达，无测试） | `tests/mcp.test.ts:1360` 等工单 06 用例；实现 `server/services/ledger.ts:1792`–`:1802`、`server/mcp/server.ts:346` | 12-06-billing-p3-mcp-notify 工单 06 | — |
| 通知投递：对已启用且开启该类型的渠道每条提醒推一次（提醒+渠道唯一，先插投递记录再发送，宁漏不重）；启用前与停用期间的提醒不补推，水位用提醒 `seq`（自增计数表+触发器，删除不复用，`server/db/migrations/0005_reminder_seq.sql`——不要改回 rowid）；失败重试 3 次后写「推送失败」并计连续失败，连续 5 次自动停用；系统写的推送类提醒不再推送；适配器或读响应抛异常只算这条失败，整轮调度不中断；device key 不进响应、日志、导出 | test | `tests/notify.test.ts:189`–`:321`、`:423`–`:464` | 12-06-billing-p3-mcp-notify 工单 07（seq 与异常隔离来自审查） | — |
| 服务端向用户填写的地址发请求（Bark 服务器）：只收 http/https、不带账号密码/查询/片段、不跟随跳转、10 秒超时、响应只读 4 KB；默认拒绝内网/回环/链路本地等地址（主机名解析后按 IP 判断，含 IPv6 与 IPv4 映射），保存时与发送前各查一次；发送时连接锁定到这次检查通过的 IP（`node:http(s)` 的 `lookup` 换成已检查地址，Host、TLS SNI 与证书校验仍按原主机名，不复用连接池），连接时不再解析主机名，封住 DNS 重绑定间隙；管理员全站开关「允许内网 Bark 服务器」打开后放行、照常解析连接（用户 2026-12-07 决定）。Bark 出站单独经可注入的 `barkFetch`（第三个参数是已检查地址），默认 `pinnedFetch`，不从通用 `fetchImpl` 回退 | test | `tests/notify.test.ts:386`–`:458`（重绑定间隙 `:423`）、`:448`–`:563`（锁定地址、未注入时的生产接线 `:513` 与 SNI）；实现 `server/services/notify-bark.ts:29`、`:95`、`:146` | 12-06-billing-p3-mcp-notify 工单 07 审查、工单 11 | — |
| 恢复导出时通知渠道：用户已有同类渠道只合并类型开关、保留 key 与状态；没有时按文件建停用、待重填 key 的渠道；提示文案按两种情况分开 | test | `tests/notify.test.ts:337`、`:490` | 12-06-billing-p3-mcp-notify 工单 07 审查 | — |
| Telegram：bot token 存 `app_settings`、不回显不入日志；清空 token → 所有 Telegram 渠道停用、轮询停止；换成不同 bot → 绑定全部作废并写只进提醒中心的「需重新绑定」（渠道配置带 `rebind` 标记，用户自己解绑不显示该句）；重填同一 bot 不影响绑定；绑定码只存哈希、10 分钟、一次性，群聊不绑定；同一 Telegram 账号后绑接走 | test | `tests/notify-telegram.test.ts:168`–`:361` | 12-06-billing-p3-mcp-notify 工单 08 | — |
| Telegram 长轮询：offset 先写再处理（宁漏不重），处理每条前核对 token，中途换/清 bot 停止这批且不写 offset；遇 429 按 `retry_after` 等待重试，等待上限 `MAX_RETRY_AFTER_MS`=60 秒（`server/services/notify.ts:35`），超过按失败处理，避免拖住整轮调度 | test | `tests/notify-telegram.test.ts:285`、`:497`–`:530` | 12-06-billing-p3-mcp-notify 工单 08 审查 | — |
| Telegram 草稿汇总：用户时区到点且有待处理草稿才发，每天最多一条（先记当天已处理再发送，失败当天不重发、不计渠道连续失败）；汇总列出范围、按钮范围与 AI 确认相同（三处共用私有判断 `draftProblem`，`server/services/ledger.ts:1797`；按钮经 `aiDraftProblem`，`server/services/telegram-digest.ts:198`；同一组草稿两边结果一致由 `tests/notify-telegram.test.ts:761` 断言），回调数据 ≤64 字节、按发送者 Telegram id 找绑定用户并校验草稿归属，执行前重查（已处理答「已处理」、新阻碍项答原因），确认走网页 `confirmDraft`；汇总记录带 `ledger_id`，解绑/换 bot/被接走/删账号时清掉，7 天过期清理；发送失败日志经脱敏 | test | `tests/notify-telegram.test.ts:578`–`:918` | 12-06-billing-p3-mcp-notify 工单 09（脱敏与 ledger_id 来自审查） | — |
| 通知的重试次数、重试间隔、连续失败停用次数只在 `shared/notify.ts` 定义（`MAX_RETRIES` 取 `RETRY_DELAYS_MS` 的长度）；推送类型名（订阅的 3 类提醒与汇率拉取失败、备份失败）只在 `shared/i18n/zh-CN-notify.ts` 定义，推送标题与设置页标签都从它取；页面与文案不另写数字或标签 | architecture（唯一来源模块）+ test（文案次数） | `shared/notify.ts`、`shared/i18n/zh-CN-notify.ts`；`tests/notify.test.ts:299` | 12-06-billing-p3-mcp-notify 工单 12 | — |
| 共用开关组件 `src/components/ui/switch.tsx` 关闭态轨道与所在背景的非文字对比度 ≥3:1（已修复：轨道用实色令牌 `--ctl-off`，浅色 #86868B、深色 #8E8E93，见 `design-system.md` 色表；不要换回半透明的 `--input`/`--fill`；渠道停用时只淡化文字标签，开关及其祖先不整体降透明度） | test（e2e，取实际计算色并计入祖先 opacity，启用与渠道停用两态、浅深各量一次） | `e2e/flows.spec.ts:1498`（设置：配置 Bark 用例）；实现 `src/index.css`、`src/components/ui/switch.tsx:20` | 12-06-billing-p3-mcp-notify 工单 09 视觉审查、工单 13 修复 | — |
| 恢复数据拒绝指向文件外的 UUID 与不合法设置 | test | `tests/review-fixes.test.ts` | 评审发现（P1） | — |
| 恢复数据逐行校验字段取值（金额整数、币种与 kind/状态取值、日期合法），不合法整份拒绝不写入；只改写引用字段，指向已删除记录的可空引用恢复为空 | test | `tests/review-fixes.test.ts`「备份恢复：自己导出的文件一定能恢复，恢复时逐行校验」 | 评审复核遗留（P1） | — |
| 删除数据目录文件前解析符号链接、限定 imports/ 与 backups/ | test | `tests/review-fixes.test.ts`「数据目录文件删除」 | 评审发现（P1） | — |
| 删除数据目录文件前检查文件属主 | Docs only | 本行（未实现） | 评审复核遗留（P1） | — |
| 登录限流按 IP 与用户名，代理后按 X-Forwarded-For；不读其他客户端可伪造的头 | test | `tests/http.test.ts`「连续登录失败」「同一 IP 换着用户名」 | 评审发现（P1） | — |
| 汇率请求只含币种与日期，不含账本数据 | test | `tests/jobs.test.ts`「汇率拉取」 | 12-06-billing-p1-core | — |
| 所有 `/api` 请求体先限 64 KB，超出 413；导入与恢复按路径豁免（`server/http/app.ts` 的 `except` 名单），新增大上传接口必须加进豁免名单；登录先判 IP 限流再读请求体 | test | `tests/http.test.ts`「请求体大小上限」 | 跨模型复查（P1）工单 07 | — |
| 需要换算却没有汇率时不记 0：自动记账推迟、确认草稿拒绝并说明缺哪种币种；定时任务先拉汇率再跑每日处理 | test | `tests/review-fixes.test.ts`「没有汇率时不记 0 元」、`tests/jobs.test.ts`「同一轮里先拉汇率」 | 跨模型复查（P1）工单 02 | — |
| 返回 `ok:false` 的拒绝不回滚事务：会被拒绝的检查放在任何写入之前 | test | `tests/review-fixes.test.ts`「缺汇率被拒绝的确认不留下任何写入」「批量确认里缺汇率的一条只留在草稿箱」 | 整任务审查（P1 修复） | — |
| 新增引用列或日期列时同步 `REF_KEYS`/`DATE_COLUMNS` | Docs only | `database-guidelines.md`「恢复导出数据」 | 整任务审查判断项（P1 修复） | — |
| 删除分类：交易、订阅、规则在用且未给目标时返回计数（409）不改任何数据；给目标时一个事务内迁移交易、订阅、商户默认分类、规则、待确认草稿后删除，迁移不改版本号；跨收支类型、自己或自己的子分类作目标被拒；有子分类的大类不能删（422）；迁移删除后导出的备份能恢复 | test | `tests/categories.test.ts`（:104–:195，含 :144 撤销导入、:162 提议不冲突）、`tests/review-fixes.test.ts`「删除分类」 | 12-06-billing-p1-defects 工单 01；12-06-billing-p2-reports 工单 05 改为迁移再删（用户 2026-12-06 定迁移不升版本号） | — |
| 写入分类引用都校验：交易新增 / 编辑、草稿确认、订阅新增 / 编辑用 `assertCategoryFor`（存在、属本账本、收支类型对得上，收入配收入分类，支出 / 退款 / 订阅配支出分类），草稿写入口（`updateDraft`、`submitTransactionDraft`、`submitSubscriptionDraft`）用 `assertCategoryExists`（存在、属本账本，收支不符留到确认时）；不合法 422 `field=categoryId`；编辑时分类没变不校验（不让历史数据卡住只改备注的保存） | test | `tests/categories.test.ts:324` 起「写入分类时校验分类引用」（:337 旧表单复现）；实现 `server/services/ledger.ts:215`、`:226` | 12-06-billing-p2-reports 工单 12（跨模型复查要改 1） | — |
| 批量操作里单条记录的新拒绝条件做成阻止项（或 `ok:false`），不能抛 `RuleError` 让整批回滚：草稿分类不合法是阻止项 `categoryInvalid`，批量确认跳过它、计入「有问题」，单条确认仍 422 带 field | test | `tests/categories.test.ts:378`；实现 `server/domain/drafts.ts:12`、`server/services/ledger.ts` 的 `draftBlockers` | 12-06-billing-p2-reports 工单 12 审查 | — |
| 新增指向分类的列时，同步 `deleteCategory` 的拒绝或清理 | Docs only | `database-guidelines.md`「恢复导出数据」；检查在 `server/services/ledger.ts:213`（`deleteCategory`） | 12-06-billing-p1-defects 工单 01 | — |
| 导入时非消费流水（不计收支行里的信用卡还款、充值提现、余额宝 / 零钱通转入转出、理财买入赎回、自己账户之间互转）直接跳过，计入 `skippedNonConsumption`（预览、导入结果、批次记录），与交易关闭、已导入过、格式不对（批次记录 `skippedMalformed`）并列；整份都是非消费流水也能完成导入，0 条进草稿箱、留下批次记录；收 / 支为支出的转账（转给他人）仍按支出进草稿箱；认不出类型的不计收支行按支出进草稿箱并标需人工处理。记一笔只收支出、收入；AI 提交交易草稿只收支出、收入、退款，转账与余额调整给专门原因 | test | `server/domain/classify.test.ts`、`tests/ledger.test.ts`「信用卡还款、充值提现…」「记一笔只能是支出或收入…」、`tests/mcp.test.ts`「参数非法时整次拒绝…」 | 12-07-flow-and-subscriptions 工单 03 | — |
| 后端新增拒绝条件或新前提（必填字段、状态限制）时，同一张工单里确认界面调用方能满足它，满足不了就一起改前端 | Docs only | 本文件「新增拒绝条件」；`guides/cross-layer-thinking-guide.md` 清单 | P1 复盘（编辑跨币种转账没有到账金额输入框） | — |
| 账本的每个写操作都配逆操作或往返测试：改后读回、撤销后可重做、删后导出再恢复 | Docs only | 本文件「写操作要有往返测试」 | P1 复盘（外部复查的正确性缺陷多在逆路径） | — |
| 不写空 catch | script | `floor_guard.py`（评审时） | 评审发现（P1） | — |
| 日志不记录密码、令牌与账本内容 | Docs only | `logging-guidelines.md` | PRD「接口与安全」 | — |

## 新增拒绝条件

后端给某个写操作加上新的拒绝条件（例如跨币种转账改金额时必须带到账金额）时，先找到这个接口在 `src/` 里的全部调用方，确认界面能提供这个前提。界面给不出来，就在同一张工单里把前端一起改了；只改后端会让规则成立，用户却没有办法完成操作。

## 写操作要有往返测试

原型场景只覆盖正向流程。新增或修改写操作（新建、修改、撤销、删除、导入、恢复）时，至少再写一条往返测试：

- 修改后重新读取，派生数据（期的显示状态、统计）跟着变；
- 撤销导入后，同一份文件能重新导入；
- 删除任何记录后导出备份，再恢复这份备份能成功。

