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
| `PUBLIC_ORIGIN` | 按请求推断 | 对外地址，例如 `https://bills.example.com`，用于跨站请求校验 |
| `COOKIE_SECURE` | `auto` | `true` / `false` 强制会话 Cookie 的 `Secure` |
| `MAX_UPLOAD_MB` | `10` | 账单文件大小上限 |
| `FX_SOURCE_URL` | `https://api.frankfurter.dev/v1` | 汇率源（Frankfurter 兼容接口） |
| `SCHEDULER` | `true` | 进程内定时任务（每日扣费期、自动记账、提醒、汇率、备份） |

### 出站请求

只有汇率：每天向汇率源请求 USD、JPY 对人民币的公开汇率，请求里只有币种和日期，不含任何账本数据。Frankfurter 使用欧洲央行参考汇率，工作日更新；节假日与周末用最近一天的汇率，并在金额旁标「替代日期汇率」。拉取失败时提醒中心会提示。

## 功能（第一阶段）

- 账户与记账：现金、储蓄卡、信用卡、花呗 / 白条、支付平台；人民币、美元、日元；跨币种转账；余额校准（差额单列为「余额调整」）；归档与恢复。
- 账单导入：支付宝 App / 网页 CSV、微信 CSV / XLSX，自动识别格式；按平台交易单号去重；疑似重复提示；退款关联原支出；余额宝 / 零钱通 / 信用卡还款识别为转账；未知交易状态只让那一行标「需人工处理」；批次可下载原文件、重新解析、撤销（改过的交易保留）。
- 草稿箱：阻止确认的问题逐条列出；批量确认没问题的；确认时改分类会记住「商户 → 分类」；未知商户选分类即可确认；修改 / 删除提议显示前后对比并做版本冲突检查。
- 订阅与核对：每 N 天 / 周 / 月 / 年，月末按锚定日；试用期；自动对上实际扣费；金额变化、宽限期、可能漏扣；跳过、手动关联；不续费、退订、恢复；「无账单导入」账户到期自动记账。
- 提醒中心、整库定时备份、个人 JSON 全量导出与恢复、交易 CSV 导出、TOTP 两步验证、登录限流。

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
