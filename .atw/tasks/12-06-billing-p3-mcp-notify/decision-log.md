# 决定日志

| 时间 | 阶段 | 决定 | 理由 | 证据 | 结果 |
| --- | --- | --- | --- | --- | --- |
| 2026-12-07T10:14:29+08:00 | start | 这次运行接着记 | 标出哪段是这次运行写的 | claude_35d0d127-977f-458c-8c9a-bd332750db2e | 这份日志从这里开始 |
| 2026-12-07T10:14:35+08:00 | 开跑 | 逐张审查，按 frontier 最小编号依次做：01 起，之后按依赖逐张取（预计 01→02→03→04→05→06→07→08→09）；无 ready-for-human 工单；不开新分支，在 main 上原地做（task.json branch=main） | 用户传 --review-each，未传 --max/--afk；9 张工单均为 ready-for-agent | tickets.py summary; task.json | 开跑 |
| 2026-12-07T10:26:57+08:00 | 01 实现 | 未校验 Host 头，只校验 Origin | 实现助手判断：工单验收只要求 Origin，反向代理后 Host 白名单易误拦；但 prd 写了校验 Host | 431671f server/mcp/server.ts:117 | 待你确认：交审查 Spec 轴判断 |
| 2026-12-07T10:26:58+08:00 | 01 实现 | Origin 自行按 expectedOrigin 精确比较，不用 SDK originValidationResponse | SDK 只比主机名不看端口；与 /api 同源检查一致 | server/mcp/server.ts:117 | 已实现 |
| 2026-12-07T10:26:59+08:00 | 01 实现 | 创建确认档的二次确认在同一弹窗内切换内容，不叠第二层确认框 | 两层半透明面板叠放时背后文字透出难读 | src/pages/Settings.tsx:489 | 待你确认：已实现 |
| 2026-12-07T10:27:00+08:00 | 01 实现 | 限流为进程内固定一分钟窗口，重启清零；被限流请求也更新最后使用时间 | 实现助手判断，单进程部署 | server/mcp/server.ts:81 | 拿不准：已实现 |
| 2026-12-07T10:27:01+08:00 | 01 实现 | 吊销为 revoked_at 标记不删记录；从导出恢复时在 restoreAll 事务里吊销全部令牌 | 保留审计；恢复后令牌全部失效 | server/services/ledger.ts:2068 | 已实现 |
| 2026-12-07T10:27:02+08:00 | 01 实现 | MCP 请求体上限 = MAX_UPLOAD_MB×4/3 + 64KiB | 工单要求按 base64 膨胀放大 | server/mcp/server.ts:110 | 已实现 |
| 2026-12-07T10:27:03+08:00 | 01 实现 | SDK 令牌 expiresAt 填真实时间+1小时，令牌本身不过期、每次请求查库 | SDK 用真实时钟检查 expiresAt | server/mcp/server.ts:105 | 拿不准：已实现 |
| 2026-12-07T10:31:43+08:00 | 01 审查 | 分诊：送修 8 项（标准硬违规 useMutation/useLedgerAction；规格 Host 校验；视觉 pi 文案、390 代码块截断、橙色档位标签、单选选中态、深色标签选中态；被限流请求仍写 lastUsedAt），其余判断项照发 | workflow.md 2.2 分诊表：规格轴与标准硬违规修一次；UI 验收与设计规范偏离按规格处理 | /tmp/review-01.patch；三轴审查报告 | 派回同一实现助手修一轮 |
| 2026-12-07T10:36:51+08:00 | 01 修复 | 修复轮偏离说明：把本工单设置页「AI 接入」截图全部重截，而非只重截修复触及的 | 实现助手报告；范围仍只限本工单页面 | 2f6f49b screenshots/settings-ai/ | 接受，不影响结论 |
| 2026-12-07T10:36:52+08:00 | 01 修复 | 深色选中态只在本页 Segmented 上局部提亮，未改共用 Segmented 组件；其他页分段控件深色下可能同样偏暗 | 不扩大本工单范围；属视觉弱化、非操作走不通的缺陷 | src/pages/Settings.tsx:433 | 待你确认：留作后续建议，未开工单 |
| 2026-12-07T10:36:53+08:00 | 01 复查 | 只复查 8 条已修项：Host 校验(配 PUBLIC_ORIGIN 时)、限流前不写 lastUsedAt、useApiMutation 替换、pi 文案、390 代码块折行、档位标签中性色、单选实心点、深色标签提亮 | workflow.md 2.2：修一次、只复查修过的、一次 | 2f6f49b; screenshots/settings-ai/settings-ai-dark-card-390.png; settings-ai-create-dialog-confirm-scope-1280.png; settings-ai-limit-20-1280.png; screenshots/logs/01-fix-unit-full.log; 01-fix-e2e.log | 8 条均已修复，无遗留；单元 429 过、e2e 24 过（看了日志） |
| 2026-12-07T10:37:37+08:00 | 01 回写规范 | 回写 4 处：design-system.md accent/accent-c 注意；state-management.md 非账本写操作用 useApiMutation；前端规则表 2 行（Docs only）；后端规则表 2 行（MCP 令牌存储、/mcp 鉴权顺序，由 tests/mcp.test.ts 强制） | 编排者不写代码，前端两条暂只能写文档；useMutation 规则已有文档仍被违反一次，按 update-spec 应升级为 conventions 测试 | .atw/spec/frontend/quality-guidelines.md; .atw/spec/backend/quality-guidelines.md; tests/mcp.test.ts:192 | 待你确认：已写；建议另开工单给 tests/conventions.test.ts 加「组件不另写 useMutation」「不用 Tailwind accent 表示蓝色」两条检查，待你决定 |
| 2026-12-07T10:37:38+08:00 | 01 关单 | 工单 01 关单 | 审查、修一轮、复查、回写均完成 | 431671f 2f6f49b | 标准：1 硬违规已修，余判断项照发；规格：Host 校验已补；视觉：5 项已修；复查 8/8 通过 |
