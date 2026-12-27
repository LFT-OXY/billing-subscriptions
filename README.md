# 账单订阅（billing-subscriptions）

自部署、开源、多用户的个人记账与订阅管理 Web 应用。订阅优先：打开就知道下一笔扣什么、哪几期需要处理、草稿箱还剩几条。支付宝 / 微信账单导入和外部来源一律先进草稿箱，确认后才入账。

许可：AGPL-3.0（见 `LICENSE`）。

## 部署（Docker，一个镜像 + 一个数据卷）

```bash
docker build -t billing-subscriptions .
docker run -d --name billing \
  -p 127.0.0.1:8787:8787 \
  -v billing-data:/data \
  -e TRUST_PROXY=true \
  billing-subscriptions
```

或使用仓库里的 `docker-compose.yml`。第一次打开会进入「创建管理员」；之后管理员在「设置 → 管理」里生成邀请链接或直接创建账号。默认没有公开注册。

数据卷 `/data` 里有全部持久数据：

| 路径 | 内容 |
| --- | --- |
| `billing.db` | SQLite 数据库 |
| `imports/` | 导入的原始账单文件（撤销导入时一并删除） |
| `backups/` | 定时整库备份（管理员可设间隔与保留份数） |

### 公网访问

以「反向代理 + HTTPS」为安全基线：把服务只暴露给本机的 Caddy / Nginx / Traefik，由代理提供 HTTPS，并设 `TRUST_PROXY=true`。经 HTTPS 访问时会话 Cookie 自动带 `Secure`。局域网直接用 HTTP 访问也能用，登录页会提示连接未加密。

### 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `DATA_DIR` | `/data`（镜像内） | 数据目录 |
| `PORT` / `HOST` | `8787` / `0.0.0.0` | 监听地址 |
| `TRUST_PROXY` | `false` | 信任 `X-Forwarded-For/Proto/Host`（只在确实有反向代理时打开） |
| `PUBLIC_ORIGIN` | 不设（按请求推断） | 对外地址，例如 `https://bills.example.com`。用于跨站请求校验、MCP 端点的 Origin / Host 校验、设置页显示的接入地址，以及推送消息和 Telegram 草稿汇总里的网页链接（不设时推送不带链接） |
| `COOKIE_SECURE` | `auto` | `true` / `false` 强制会话 Cookie 的 `Secure` |
| `MAX_UPLOAD_MB` | `10` | 单个文件大小上限：导入的账单文件、AI 经 MCP 上传的附件都按它；从 JSON 恢复的请求上限也随它放大（见下文「导出、恢复与秘密」） |
| `FX_SOURCE_URL` | `https://api.frankfurter.dev/v1` | 汇率源（Frankfurter 兼容接口） |
| `SCHEDULER` | `true` | 进程内定时任务（每日扣费期、自动记账、提醒、汇率、备份、Bark / Telegram 推送、Telegram 长轮询与草稿汇总）；设为 `false` 时以上都不运行 |

### 出站请求

- 汇率：每天向汇率源请求 USD、JPY 对人民币的公开汇率，请求里只有币种和日期，不含任何账本数据。Frankfurter 使用欧洲央行参考汇率，工作日更新；节假日与周末用最近一天的汇率，并在金额旁标「替代日期汇率」。拉取失败时提醒中心会提示。
- Bark：只在成员配置并启用了 Bark 渠道时，向成员填写的 Bark 服务器发推送（见下文「通知」）。
- Telegram：只在管理员填了 bot token 时，向 `https://api.telegram.org` 长轮询并发消息（见下文「通知」）。

### AI 接入（MCP）

AI 客户端（Claude Code、Codex、pi、omp 等）通过 MCP 连接自己的账本。

- 端点：部署地址 + `/mcp`，例如 `https://bills.example.com/mcp`。用 `Authorization: Bearer <令牌>` 鉴权，不走登录会话。
- 令牌：每个成员在设置页「AI 接入（MCP 令牌）」里自己创建，每人最多 20 个有效令牌；令牌只在创建时显示一次，服务器只存它的哈希。档位三选一：
  - 只读：`list_accounts`、`list_categories`、`list_merchants`、`list_transactions`、`list_subscriptions`、`list_ai_drafts`、`get_fx_rate`，查询账户、分类、商户、交易、订阅、AI 提交的草稿和汇率。
  - 提交草稿：只读的全部工具，加上 `submit_transaction_drafts`、`submit_subscription_draft`、`propose_modify`、`propose_delete`、`upload_attachment`，即提交交易 / 订阅草稿、提议修改或删除、给草稿上传附件；都要成员在草稿箱确认。
  - 确认草稿：提交草稿的全部工具，加上 `confirm_drafts`：由 AI 调用这个工具确认指定的草稿（一次 1–50 条），服务端不会自己确认。只确认来源为 AI 或手动、类型为交易或订阅、没有阻碍项的待处理草稿；导入的账单草稿、修改和删除提议（只能由成员在网页上确认）、有阻碍项的草稿逐条拒绝并给出原因，不影响其余草稿。
- 客户端配置：设置页「AI 接入（MCP 令牌）」下的「接入配置」给出可直接复制的 JSON（Claude Code / pi / omp）和 TOML（Codex）配置及各客户端的注意事项，地址已按部署填好；令牌放在启动客户端的环境变量 `BILLING_MCP_TOKEN` 里。客户端里的地址要填最终的 https 地址，不要填会被反向代理跳转的地址。
- `PUBLIC_ORIGIN`：
  - 设了：设置页显示的接入地址就是它 + `/mcp`；请求的 Host（`TRUST_PROXY=true` 时取 `X-Forwarded-Host`）必须与它的主机和端口都一致，否则返回 403，所以反向代理要把原始 Host 传给后端；用非默认端口对外访问时（例如 `http://192.168.1.10:8787`），要把端口写进 `PUBLIC_ORIGIN`；带 `Origin` 头的请求，Origin 必须等于它。
  - 不设：接入地址和 Origin 校验按请求推断（协议与主机，信任代理时取转发头），不校验 Host。公网部署建议设上。
- 限流：每个令牌每分钟 60 次，超出返回 429 并带 `Retry-After: 60`。
- 附件：单个附件不超过 `MAX_UPLOAD_MB`，支持 PNG、JPEG、WebP、PDF，每条草稿最多 5 个。

### 通知

成员在设置页「通知渠道」里配置自己的 Bark 和 Telegram，并选择推送哪些提醒；管理员的全站设置在设置页「管理」里。推送和 Telegram 都依赖 `SCHEDULER=true`。

**Bark**

- 服务器地址默认是 Bark 官方服务器 `https://api.day.app`；自建的 bark-server 填它的地址（`http://` 或 `https://`，不能带账号密码、问号参数或 `#` 片段）。
- 暂不支持开启了 Basic Auth 的自建服务器。
- 内网、本机和链路本地地址默认拒绝。自建在内网的，管理员在设置页「管理」的「推送通知」里打开「允许内网 Bark 服务器」后才放行；服务器会替成员向这些地址发请求，只在信任所有成员时打开。

**Telegram**

- 整个部署共用一个机器人：管理员在 Telegram 里找 @BotFather 创建机器人，把 bot token 填在设置页「管理」的「Telegram 机器人」里，保存时会连一次 Telegram 校验。
- 服务器用 getUpdates 长轮询收消息，不需要公网回调地址，也不需要开放入站端口；只要能访问 `https://api.telegram.org`。
- 成员在「通知渠道」里点「绑定 Telegram」生成一次性链接（10 分钟内有效，只能用一次），在 Telegram 里打开后点「开始」即绑定到自己的私聊。
- 换成另一个机器人会让所有成员的绑定作废，成员会在提醒中心收到重新绑定的提示；清空 bot token 会停用所有成员的 Telegram 推送。
- 每日草稿汇总：绑定后每天到点（按成员的时区，默认 20:00，可在「通知渠道」里改或关闭）把待处理的草稿发到 Telegram，简单的可以直接点按钮确认或丢弃；没有草稿时不发。设了 `PUBLIC_ORIGIN` 时消息里带打开草稿箱的链接。

### 导出、恢复与秘密

个人 JSON 导出（设置页「数据」）包含账本数据、附件（base64）、通知渠道的提醒类型开关和 Bark 服务器地址，不含：

- MCP 令牌；
- Bark device key；
- Telegram bot token（它是全站设置，不属于任何个人导出）；
- Telegram 绑定。

从 JSON 恢复后：

- 该账号的 MCP 令牌全部失效，需要时在「AI 接入（MCP 令牌）」重新创建；
- 账号里还没有 Bark 渠道时，按文件建一个停用的 Bark 渠道，需在「通知渠道」重新填写 device key 后启用；
- 账号里还没有 Telegram 渠道时，类型开关恢复，但需在「通知渠道」重新绑定后启用；
- 账号里已有同类渠道时，保留现有的地址、device key、绑定和启用状态，只按文件更新提醒类型开关。

恢复请求的大小上限是 50 MB 加上 10 个满额附件的 base64 体积：`50 MB + 10 × MAX_UPLOAD_MB × 4/3`，默认约 183 MB。

数据卷里的 `billing.db` 和 `backups/` 下的整库备份是数据库原样复制，包含 Bark device key 和 Telegram bot token（MCP 令牌只存哈希），要按秘密妥善保管。

## 功能（第一阶段）

- 来源与记账：来源是「这笔钱从哪付」的标签（现金、储蓄卡、信用卡、花呗 / 白条、支付平台），不记账户里还有多少钱；交易只有支出、收入、退款；人民币、美元、日元；归档与恢复。
- 账单导入：支付宝 App / 网页 CSV、微信 CSV / XLSX，自动识别格式；按平台交易单号去重；疑似重复提示；退款关联原支出；信用卡还款、充值提现、余额宝 / 零钱通转入转出等非消费流水直接跳过并计数；未知交易状态只让那一行标「需人工处理」；批次可下载原文件、重新解析、撤销（改过的交易保留）。
- 草稿箱：阻止确认的问题逐条列出；批量确认没问题的；确认时改分类会记住「商户 → 分类」；未知商户选分类即可确认；修改 / 删除提议显示前后对比并做版本冲突检查。
- 订阅提醒清单：每 N 天 / 周 / 月 / 年，月末按锚定日；试用期；到期前 N 天提醒（默认 3 天）；每个订阅可设「到期自动记一笔」（默认打开，关掉则只提醒不记账）；跳过某一期；不续费、退订、恢复。
- 提醒中心、整库定时备份、个人 JSON 全量导出与恢复、交易与订阅清单 CSV 导出、TOTP 两步验证、登录限流。

## 开发

需要 Node.js 22+ 与 pnpm。

```bash
pnpm install
pnpm dev            # API（8787）与前端开发服务器（Vite）
pnpm test           # 单元、服务与 HTTP 集成测试（Vitest）
pnpm build && pnpm test:e2e   # 浏览器端到端测试（Playwright，对构建产物）
pnpm typecheck
```

数据库结构在 `server/db/schema.ts`，修改后用 `pnpm db:generate` 生成迁移；服务启动时自动执行迁移。

`scripts/demo-seed.ts` 会往一个空数据目录写入合成的演示数据（`DATA_DIR=./data-demo pnpm tsx scripts/demo-seed.ts`），只用于本地查看，不要对正式数据目录运行。

### 目录

| 目录 | 内容 |
| --- | --- |
| `server/domain/` | 业务规则纯函数：周期锚定、各期派生状态、阻止确认的问题、导入行分类、统计口径 |
| `server/services/` | 账本服务（持久化与编排）、账号与邀请、导入文件、备份、汇率 |
| `server/parsers/` | 账单解析器：文件字节 → 标准行 |
| `server/http/` | Hono 接口、会话、CSRF |
| `src/` | React 19 前端（shadcn/ui + Base UI + Animate UI，Tailwind v4） |
| `shared/` | 金额、日期与集中管理的界面文字（`shared/i18n/zh-CN*.ts`） |

## 已知限制

- 账单解析器目前只用按公开格式构造的合成样本测试过；真实导出格式如有变化，请附脱敏样本提 issue。
- 只提供简体中文界面。
