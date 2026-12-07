# Telegram 与 Bark 通知渠道调研

调研日期：2026-12-07。

**结论**：只有内网的部署用 `getUpdates` 长轮询接收 Telegram 更新（含 inline 按钮的 `callback_query`）。长轮询只需要容器能主动访问 `https://api.telegram.org`，不需要公网入口。webhook 要求 Telegram 能从公网用 HTTPS 访问 443/80/88/8443 端口，内网部署做不到。两种方式互斥：设置了 webhook 后 `getUpdates` 不可用，切回轮询要先调 `deleteWebhook`。有公网 HTTPS 的部署可以选 webhook，并用 `secret_token` 校验来源。客户端建议用 Node 内置 `fetch` 直接调 Bot API，不引入库。本需求只用到约 8 个方法（getMe、getUpdates、setWebhook、deleteWebhook、getWebhookInfo、sendMessage、editMessageText/editMessageReplyMarkup、answerCallbackQuery），协议是「HTTPS + JSON + `ok/result/description/parameters.retry_after`」，自己封装的量很小。grammY 维护最活跃，也自带 Hono 适配器，但它在 Node 上依赖 `node-fetch@2`、`abort-controller`、`debug`，而且中间件和 context 体系对本需求偏重。如果以后要做多轮对话或更多交互，再考虑换成 grammY。Bark 只有一个 HTTP 推送接口，同样用 fetch 直接调用。

## 来源与工具说明

- Telegram 官方文档用 Exa `web_fetch_exa` 抓全文后在本地检索。抓取的页面：
  - [T-API] https://core.telegram.org/bots/api （Bot API 10.5，2026-11-22 版本）
  - [T-FAQ] https://core.telegram.org/bots/faq
  - [T-FEAT] https://core.telegram.org/bots/features
  - [T-WH] https://core.telegram.org/bots/webhooks
- Exa 抓取时把 HTML 标签和字面量 HTML 实体（如 `&lt;`）渲染掉了，所以 HTML 解析模式下「支持哪些标签」这一段没有拿到原文，见文末「未核实」。
- Bark 文档：bark.day.app 的源文件在 `Finb/Bark` 仓库的 `docs/` 目录（`docs/CNAME` 的内容为 `bark.day.app`）。用 `gh api` 读取了以下文件：
  - [B-TUT] https://github.com/Finb/Bark/blob/master/docs/tutorial.md
  - [B-PARAM] https://github.com/Finb/Bark/blob/master/docs/params.md
  - [B-ENC] https://github.com/Finb/Bark/blob/master/docs/encryption.md
  - [B-FAQ] https://github.com/Finb/Bark/blob/master/docs/faq.md
  - [B-BATCH] https://github.com/Finb/Bark/blob/master/docs/batch.md
  - [B-PRIV] https://github.com/Finb/Bark/blob/master/docs/privacy.md
  - 另外用 `mcp__grok-search-rs__web_fetch` 读了 https://bark.day.app/faq.md ，内容与仓库一致。
- bark-server 和 Bark App 源码，均用 `gh api` 读取：
  - [BS-README] https://github.com/Finb/bark-server/blob/master/README.md
  - [BS-V2] https://github.com/Finb/bark-server/blob/master/docs/API_V2.md
  - [BS-PUSH] https://github.com/Finb/bark-server/blob/master/route_push.go
  - [BS-ROUTER] https://github.com/Finb/bark-server/blob/master/router.go
  - [BS-REG] https://github.com/Finb/bark-server/blob/master/route_register.go
  - [BS-AUTH] https://github.com/Finb/bark-server/blob/master/route_auth.go
  - [BS-MAIN] https://github.com/Finb/bark-server/blob/master/main.go
  - [BS-DB] https://github.com/Finb/bark-server/blob/master/database/bbolt.go
  - [BA-ALG] https://github.com/Finb/Bark/blob/master/Model/Algorithm.swift
  - [BA-CIPH] https://github.com/Finb/Bark/blob/master/NotificationServiceExtension/Processor/CiphertextProcessor.swift
- npm 包信息用本机 `npm view`（只读）。仓库活跃度用 `gh api repos/...`。
- 没有工具调用失败，所以没有发生工具之间的回退。

---

## Telegram Bot API

### 1. webhook 与 getUpdates 长轮询

**通用规则**

- 两种接收方式**互斥**：「There are two mutually exclusive ways of receiving updates」。[T-API]
- 未被取走的更新在服务端最多保留 24 小时。[T-API]
- 设置了出站 webhook 后，`getUpdates` 不可用：「This method will not work if an outgoing webhook is set up」。[T-API] [T-FAQ]
- 从 webhook 切回轮询要调 `deleteWebhook`（可选 `drop_pending_updates`）。`getWebhookInfo` 返回的 `url` 为空，说明当前处于轮询模式。[T-API]
- 收到的 `Update.update_id` 递增，可以用来去重或恢复顺序。[T-API]

**getUpdates（长轮询）** [T-API] [T-FAQ]

- `offset`：设为「最后一个已处理的 update_id + 1」。服务端会把小于这个值的更新视为已确认。每次响应后都要重新计算 offset，否则会重复收到同一批更新。
- `limit`：取值 1–100，默认 100。
- `timeout`：长轮询的秒数。默认 0，即短轮询，官方说明短轮询只该用于测试。
- `allowed_updates`：例如 `["message","callback_query"]`。不传则沿用上一次的设置。
- **只有内网的部署可以使用**：轮询由 bot 主动请求 `https://api.telegram.org/bot<token>/getUpdates`，只需要出站 HTTPS（「All queries … must be served over HTTPS」[T-API]）。这一点是根据「pull mechanism」的定义推出来的。[T-WH]

**webhook（setWebhook）** [T-API] [T-FAQ] [T-WH]

- `url` 必须是 HTTPS。官方说明：「It's not possible to use a plain-text HTTP webhook」，并且只支持 TLS 1.2 及以上。
- 端口只能是 **443、80、88、8443**。
- 只支持 IPv4（「IPv6 is currently not supported for webhooks」）。
- 不支持重定向。CN 或 SAN 必须与域名一致。可能不支持通配符证书。
- 可以用自签名证书，需通过 `certificate` 参数以 InputFile 方式上传公钥；用自签名证书时 CN 可以写 IP。
- Telegram 发出 webhook 请求的源地址段：`149.154.160.0/20`、`91.108.4.0/22`。官方提醒这些地址段将来可能变化。
- `secret_token`：长度 1–256，只允许 `A-Z a-z 0-9 _ -`。设置后，每个 webhook 请求都带请求头 `X-Telegram-Bot-Api-Secret-Token`。
- `max_connections`：取值 1–100，默认 40。
- 响应状态码不是 2XX 时，Telegram 会重试若干次后放弃。
- 可以在 webhook 的 HTTP 响应体里直接返回一次方法调用，但拿不到这次调用的结果。
- 自建 Local Bot API Server 可以用 HTTP、任意端口、本地 IP 作为 webhook。不过它本身仍要连 Telegram，等于在部署里多加一个组件。

**对本项目的含义**（推断）

- 内网部署只能轮询。
- 公网部署可以二选一。如果只实现轮询，两种部署都能用，代价是多一个常驻循环。
- 同一个 token 只能由一个消费者轮询。单进程部署满足这个前提。

### 2. inline keyboard 与 callback_query

- `InlineKeyboardButton.callback_data`：**1–64 字节**（「1-64 bytes」，按字节计算，不是字符）。[T-API]
- `CallbackQuery` 的字段：`id`、`from`、`message`（类型为 MaybeInaccessibleMessage）、`inline_message_id`、`chat_instance`、`data`。[T-API]
- 官方提醒：「Be aware that the message that originated the query can contain no callback buttons with this data」。也就是说，`data` 不能当成可信的（推断：客户端可能构造任意 data）。服务端必须用 `from.id` 对应的已绑定站内用户校验草稿归属，草稿状态也要用幂等方式处理。[T-API]
- Bot API 10.5 新增：`setMySettings` 的 `callback_query_mode` 设为 `auto` 或 `inline` 时，按钮来自 bot 自己发的消息也可能只带 `inline_message_id`，不带 `message`。默认值 `default` 始终使用 `message`。如果不改这项设置，可以按 `message.chat.id` + `message.message_id` 来编辑消息。[T-API]
- `answerCallbackQuery`：用户按下按钮后，客户端会一直显示进度条，直到 bot 调用这个方法。所以「即使不需要提示也必须调用」。参数：`text` 0–200 字符；`show_alert`；`url`；`cache_time`，默认 0。[T-API]
- **answerCallbackQuery 的时限**：Bot API 文档中**没有**写明 callback query 必须在多少秒内应答。文档里的「15 秒」说的是 `answerWidgetQuery` 和临时消息，与 callback query 无关。→ 时限**未核实**。
- 按完按钮后更新消息 [T-API]：
  - `editMessageText(chat_id, message_id, text, parse_mode, reply_markup)`：同时改文字和键盘，例如改成「已确认 3 条 / 已丢弃 1 条」，并把键盘去掉或换掉。text 为 1–4096 字符。
  - `editMessageReplyMarkup(chat_id, message_id, reply_markup)`：只改键盘。不传 `reply_markup` 即可去掉键盘（推断：该参数是可选的）。
  - 两个方法都返回编辑后的 Message；编辑 inline 消息时返回 True。「48 小时内才能编辑」的限制只适用于商业账户消息，对 bot 自己发的普通消息没有说明期限。
  - 编辑后内容没有变化时返回什么错误，文档没有写 → **未核实**。

### 3. 多用户共用一个 bot 时绑定聊天

- deep link 的格式是 `https://t.me/<bot_username>?start=<payload>`。用户点开后，bot 收到文本 `/start <payload>`。群组用 `startgroup`。[T-FEAT]
- **payload 只允许 `A-Z a-z 0-9 _ -`，最长 64 个字符**。二进制内容建议用 base64url 编码。[T-FEAT]
- 官方把「用一个认证令牌把用户的 Telegram 账号关联到其他平台上的账号」列为 deep link 的典型用途。[T-FEAT]
- 一次性绑定码的常见做法如下。这是行业惯例，官方只给出了用途，具体流程**未核实**，属于设计推断：
  1. 用户在网页点「绑定 Telegram」，服务端生成随机码，例如 32 字节 base64url，共 43 个字符，满足字符集和长度限制。数据库存哈希、站内用户 id、过期时间（例如 10 分钟）、已用标记。
  2. 网页展示 `t.me/<bot>?start=<code>` 链接或二维码。
  3. bot 收到 `/start <code>` 后，校验码存在、未过期、未使用，并且来自私聊（`chat.type == "private"`）。然后记录 `chat.id` 和 `from.id`，把码标记为已用，并回复绑定成功。
  4. 网页轮询或刷新绑定状态。解绑时删除 chat 绑定。用户屏蔽 bot 后会收到 `my_chat_member` 更新（私聊里只在屏蔽或解除屏蔽时推送），可以据此自动停用该渠道。[T-API]

### 4. 发送频率限制

摘自 [T-FAQ]「My bot is hitting limits」：

- 单个聊天：避免超过**每秒 1 条**；允许短时突发，但持续超限最终会收到 429。
- 群组：**每分钟最多 20 条**。
- 群发：免费额度下约**每秒 30 条**。开通付费广播后最高每秒 1000 条，但门槛是 bot 余额至少 100,000 Stars、月活至少 100,000，与本项目无关。
- 超限时 HTTP 状态为 429。错误响应里 `parameters.retry_after`（ResponseParameters）表示「还需等待的秒数」。`error_code` 字段的内容官方说「subject to change」，不要依赖。[T-API]
- 推断：本项目每个用户一个私聊，定时汇总量很小。按「同一 chat 间隔 ≥1 秒，全局 ≤ 约 25 条/秒」排队，遇到 429 按 `retry_after` 延后重试即可。

### 5. 消息格式与长度

- `sendMessage.text` 和 `editMessageText.text`：解析实体后 **1–4096 个字符**。[T-API]
- `answerCallbackQuery.text`：0–200 字符。[T-API]
- **MarkdownV2**（`parse_mode: "MarkdownV2"`）[T-API]：
  - 在普通文本中，以下字符都必须加 `\` 转义：`_ * [ ] ( ) ~ \` > # + - = | { } . !`。
  - 任何码点在 1–126 之间的字符都可以用 `\` 转义，所以 `\` 本身也要写成 `\\`。
  - 在 `pre` 和 `code` 实体里，只需要转义 `` ` `` 和 `\`。
  - 在链接的 `(...)` 部分，只需要转义 `)` 和 `\`。
  - `__` 优先按下划线实体解析，有歧义时要插入空的粗体实体隔开。
- **HTML**（`parse_mode: "HTML"`）[T-API]：
  - 不属于标签或实体的 `<`、`>`、`&` 必须替换成 `&lt;`、`&gt;`、`&amp;`。
  - 支持所有数字实体。命名实体只支持 `&lt; &gt; &amp; &quot;` 四个。
  - 只支持文档列出的标签。`pre` 里嵌套 `code` 可以指定语言。
- 旧版 `Markdown` 解析模式只为向后兼容保留。[T-API]
- 推断：账目内容（商户名、备注）是用户输入的。用 HTML 模式只需要转义 3 个字符，比 MarkdownV2 的 18 个字符更不容易出错。

### 6. Node 生态：fetch 直连与库对比

查询日期均为 2026-12-07，「最近发布」取自 npm `time` 字段或 GitHub Releases。

| 方案 | 最新版本 / 最近发布 | 仓库活跃度 | webhook / 轮询 | 体积与依赖 |
|---|---|---|---|---|
| 直接用 `fetch`（Node 18+ 内置） | — | — | 都需要自己实现（轮询循环、offset、webhook 路由、secret 校验） | 0 依赖 |
| `grammy` | 1.48.0，2026-11-22；该版本支持 Bot API 10.5（提交 #986） | grammyjs/grammY 未归档，最近推送 2026-12-06，3.8k★ | 都支持；README 示例用长轮询；`src/convenience/frameworks.ts` 内置包括 **Hono** 在内的多种 webhook 适配器，会校验 `X-Telegram-Bot-Api-Secret-Token` | unpacked 1.49 MB；依赖 `@grammyjs/types`、`node-fetch@^2.7.0`、`abort-controller`、`debug`；MIT |
| `@grammyjs/auto-retry`（grammY 的 429 重试插件） | 2.0.2，2025-03-01 发布后无更新 | — | — | — |
| `telegraf` | npm `latest` 为 4.16.3，**发布于 2024-02-29**，此后没有新版本 | telegraf/telegraf 未归档，最近推送 2026-11-27（只有 v4 分支上的修复合并，没有发版）；README 写的是「Bot API **7.1**」 | 都支持；README 有 `launch({ webhook })` 和 `createWebhook()` | unpacked 689 KB；依赖 `node-fetch@^2`、`p-timeout`、`sandwich-stream`、`safe-compare`、`mri`、`debug`、`abort-controller`、`@telegraf/types` |
| `node-telegram-bot-api` | 2.5.0，2026-11-26（v2 是重写版本，API 风格变化很大） | yagop/node-telegram-bot-api 最近推送 2026-12-02 | 都支持；有 `webhookCallback` 和 `startPolling` | unpacked 1.74 MB；npm 显示**无运行时依赖**；`engines: node >=18.2.0` |

来源：`npm view <pkg>`；`gh api repos/grammyjs/grammY`（及 telegraf、yagop 仓库）的 README、Releases 和提交记录；grammY 的 `src/convenience/frameworks.ts`。

结论见文件开头。直接用 fetch 时需要自己实现的部分（推断）：

- 轮询循环：`timeout` 约 30 秒；AbortController 设一个比 timeout 稍长的超时；出错后指数退避。
- 持久化最后的 offset。
- 统一解析 `ok/description/parameters.retry_after`。
- 按 chat 排队限速。
- webhook 路由用常量时间比较 `secret_token`。

### 7. 安全

- token 格式类似 `123456:ABC-...`，请求 URL 是 `https://api.telegram.org/bot<token>/METHOD`。[T-API]
- 官方原话：「Keep your token secure … it can be used by anyone to control your bot」。泄露后在 @BotFather 用 `/token` 重新生成。[T-FEAT]
- 推断的落地做法：
  - token 放在环境变量或加密存储里，不入库明文，不写日志。
  - token 会出现在请求 URL 中，所以要关闭或脱敏 HTTP 客户端和反向代理的 URL 日志。
  - 网页里只回显「已配置」，不回显 token。
- webhook 来源校验：
  - 首选 `secret_token` + 请求头 `X-Telegram-Bot-Api-Secret-Token`。[T-API]
  - FAQ 的旧建议是在 URL 中加入秘密路径。[T-FAQ]
  - 可以再叠加 IP 白名单 `149.154.160.0/20`、`91.108.4.0/22`，但地址段可能变化，而且反向代理后要取真实 IP。[T-WH]
  - 每个更新都要用 `update_id` 去重。[T-API]

---

## Bark

### 1. 推送接口（官方服务器与自建 bark-server）

- 官方服务器的地址是 `https://api.day.app`。自建 bark-server 的接口相同，默认监听 `:8080`。可以用 Docker 镜像 `finab/bark-server` 或 `ghcr.io/finb/bark-server` 部署。[B-TUT] [BS-README]
- **URL 格式**：
  - GET 和 POST 都支持路径形式 `/:key`、`/:key/:body`、`/:key/:title/:body`、`/:key/:title/:subtitle/:body`。
  - POST 还可以用 `/push`，把 `device_key` 放进请求体。[B-TUT] [BS-PUSH]
- **GET**：例如 `https://api.day.app/<key>/<body>?group=...`。路径段要做 URL 编码，否则 `/` 会导致 404，`+` 会变成空格。[B-TUT] [B-FAQ]
- **POST**：
  - 支持表单和 JSON。
  - 服务端按 `Content-Type` 是否以 `application/json` 开头来区分 V2 JSON 和 V1 表单。[BS-PUSH]
  - 参数来源的优先级：路径 > query > body。[BS-PUSH]
  - 示例：

    ```
    POST https://api.day.app/push
    Content-Type: application/json; charset=utf-8
    {"device_key":"<key>","title":"…","body":"…","group":"…","level":"timeSensitive","url":"https://…","isArchive":"1"}
    ```

- **参数**（三种请求方式下参数名相同）[B-PARAM] [BS-V2]：
  - `title`、`subtitle`、`body`；`markdown`：传了就忽略 body，支持基础 Markdown。
  - `device_key`；`device_keys`：数组，仅 JSON 请求可用；公共服务器一次最多 10 个，自建服务器不限；需要 bark-server ≥ v2.1.9。
  - `group`：分组，在通知中心和历史记录里归为一组。
  - `level`：
    - `active`：默认，立即亮屏。
    - `timeSensitive`：专注模式下也能显示。
    - `passive`：只进入通知列表，不亮屏。
    - `critical`：静音模式下也会响铃。需要用户在 App 内授权，未授权时降级为普通通知；需要 iOS 15 及以上。
  - `volume`：0–10，默认 5，只在 critical 时生效。
  - `call`：传 `"1"` 时铃声循环响 30 秒。
  - `sound`：铃声名，例如 `minuet`。服务端会自动补上 `.caf` 后缀，默认值是 `1107`。[BS-PUSH]
  - `soundUrl`。
  - `icon`：图片 URL，需要 iOS 15 及以上。
  - `image`。
  - `badge`。
  - `copy`；`autoCopy`：见 [BS-V2]。
  - `url`：点击后跳转，支持 URL Scheme 和 Universal Link。
  - `action`：`alert` 或 `none`。
  - `ciphertext`、`iv`：加密推送用。
  - `isArchive`：传 `1` 时保存到历史记录，传其他值不保存；不传时按 App 设置决定，默认保存。
  - `ttl`：已保存消息的有效期，单位秒。
  - `id`：相同 id 的推送会替换原来那条通知。JSON 中必须是字符串。需要 App ≥ 1.5.2、bark-server ≥ 2.2.5。
  - `delete`：传 `"1"` 时配合 `id` 删除通知，前提是用户开启了「后台 App 刷新」。
- **返回值**：JSON 格式为 `{"code":<int>,"message":"<string>","timestamp":<unix>,"data":<可选>}`，HTTP 状态码等于 `code`。成功时返回 `200`、`"success"`。[BS-ROUTER]
- **错误码**（摘自 [BS-PUSH] [BS-AUTH] 源码）：

| HTTP / code | message | 场景 |
|---|---|---|
| 400 | `device key is empty` | 缺少 key |
| 400 | `failed to get device token: …` | key 不存在，或数据库查询失败 |
| 400 | `request bind failed: …` / `url path parse failed: …` | 请求体或路径解析失败 |
| 400 | `batch push count exceeds the maximum limit: N` | 超过 `--max-batch-push-count` |
| 500 | `push failed: …` | APNs 返回错误。服务端遇到 APNs 410 或 BadDeviceToken 时，会清空该 key 绑定的 device token |
| 418 | `I'm a teapot` | 自建服务器开启了 Basic Auth 但认证失败；`/ping`、`/register`、`/healthz` 不需要认证 |
| 404 | — | 路由不匹配，例如未编码的 `/` 导致路径段数不对 [B-FAQ] |

- 批量推送成功时，`data` 是一个数组，每个元素为 `{device_key, code, message?}`，整体 HTTP 状态仍为 200。所以逐条结果要读 `data`。[BS-PUSH]
- 自建 bark-server 的可选项（`--user`/`--password` 等，见 [BS-MAIN]）：
  - Basic Auth：`BARK_SERVER_BASIC_AUTH_USER` / `_PASSWORD`。
  - TLS 证书。
  - `--max-batch-push-count`、`--max-apns-client-count`、`--concurrency`。
  - 存储默认用 bbolt，也可以用 `-dsn` 切换到 MySQL。[BS-README]
  - 健康检查：`/ping`、`/healthz`。版本和设备数：`/info`。[BS-V2]

### 2. device key 与加密推送

- **device key 的含义**：用户在 App 里添加服务器时，App 调用 `/register` 上报 APNs device token。服务端为新设备生成一个 `shortuuid` 作为 key，并保存「key → device token」的映射。推送时按 key 查出 device token，再发给 APNs。[BS-REG] [BS-DB] [BS-PUSH]
- **获取方式**：打开 App，复制测试命令或测试 URL，其中路径里的 key 就是 device key。[B-TUT]
- 每个 key 只对应一台设备；多台设备共用同一个 key 时，只有最后打开 App 的那台能收到推送。[B-FAQ]
- key 泄露后，别人就能给这台设备推送。官方建议「在服务器列表页面重置 Key」。[B-FAQ]
- 推断：网页上应把 key（或整个服务器地址加 key）当作秘密保存，不回显全文。
- **加密推送** [B-ENC] [B-PARAM] [BA-ALG] [BA-CIPH]：
  - 用户先在 App 首页的「推送加密」里设置算法、模式、填充、key 和 IV。
  - 发送方把参数 JSON（如 `{"title":…,"body":…,"sound":…,"group":…,"badge":…}`）用同样的配置加密，得到的密文 base64 编码后作为 `ciphertext` 发送。
  - 使用随机 IV 时，要把 IV 一并作为 `iv` 参数传上去；不传就用 App 里保存的 IV。
  - 加密后的推送内容对 Bark 服务器和 APNs 都不可见。
  - 解密失败时，通知会显示 `Decryption Failed`。
  - App 源码中支持的配置：
    - 算法：AES128 / AES192 / AES256。key 是**长度分别为 16、24、32 的字符串**，按字符串的字节直接使用。
    - 模式：CBC / ECB / GCM。CBC 的 IV 是 16 个字符；GCM 的 IV 是 12 个字符；ECB 不需要 IV。
    - 填充：`pkcs7` 或 `noPadding`。
  - 官方示例：`aes-128-cbc`，key 和 IV 都是 16 个 ASCII 字符，用 `openssl enc` 加密后 base64，再以 `--data-urlencode` 提交 `ciphertext` 和 `iv`。
  - 推断：用 Node `crypto.createCipheriv('aes-128-cbc', Buffer.from(key), Buffer.from(iv))` 即可对应 CBC + PKCS7（Node 默认开启填充）。GCM 时 App 使用 CryptoSwift 的 `.combined` 模式，按推测应把认证标签拼在密文后面。这一点**未实测验证**。
  - 推断：既然要支持加密，网页上就要让用户填写与 App 一致的算法、模式和 key。服务端存储 key 时也应加密。

### 3. 官方服务器的频率限制与使用条款

- [B-FAQ]「推送使用次数限制」：
  - 「正常使用无任何限制，异常使用 IP 会被 BAN 24 小时」。
  - 同一时刻超过 1000 条 TCP 连接时，新请求会被拒绝；大量推送应使用 HTTP/2 复用连接。
  - 封禁规则：
    1. 5 分钟内超过 1000 次错误请求（400、404、500 等）。
    2. 5 分钟内超过 5 次 405。
    3. 5 分钟内超过 5 次错误请求，并且 User-Agent 为 `*Mozilla/5.0 (X11; Linux x86_64)`。
  - 「自行部署的 Bark-Server 无以上限制」。
- [B-BATCH]：
  - QPS 不超过 200 时可以继续使用公共服务器；超过 200 推荐自建。
  - 官方说明，将来公共服务器负载过高时「可能会引入流量限制（目前尚未限制）」。
  - 公共服务器批量推送一次最多 10 个设备。
- [B-PRIV]：使用公共服务器时，「作者会看到请求日志」。需要保护隐私时，官方建议自建服务器或使用加密推送。
- **使用条款**：bark.day.app 文档和两个官方仓库里都没有找到独立的服务条款或 ToS 页面 → **未核实**。
- 推断：
  - 推送失败（尤其是 key 失效导致的 400）要避免无限重试，以免触发「5 分钟 1000 次错误」的封禁。
  - 连续 400 时应自动停用该渠道，并提示用户。

---

## 仍未核实的点

1. `answerCallbackQuery` 必须在多少秒内调用：Bot API 文档没有写明（15 秒的说法只适用于 widget query 和临时消息）。
2. `editMessageText` 在内容没有变化时返回的错误（社区常说是 400「message is not modified」）：官方文档没有写。
3. webhook 已设置时调用 `getUpdates`，或两个进程同时轮询时返回的具体错误码和描述（社区常说是 409 Conflict）：官方只说「will not work」。
4. HTML 解析模式支持的完整标签列表：Exa 抓取时标签被剥离了，本文没有引用原文。原文在 https://core.telegram.org/bots/api#html-style ，需要人工核对。
5. Bark 官方服务器的服务条款或 ToS：未找到。
6. Bark GCM 模式下密文和认证标签的拼接方式与 Node `crypto` 的对应关系：只读了 App 源码，没有实测。
7. 第 3 节绑定码的流程、第 4 节的排队参数、第 6 节「直接用 fetch」的取舍：都是根据官方事实做的设计推断，不是官方推荐。
