# 四个 AI 客户端连接远程 MCP（Streamable HTTP + Bearer）调研

调研日期：2026-12-07

**一句话结论**：Claude Code、Codex CLI、pi、omp 四个客户端都原生支持 Streamable HTTP，也都能通过配置自定义请求头发送 `Authorization: Bearer <令牌>`，令牌可以引用环境变量，四个都不需要 stdio 桥接。服务端只做静态 Bearer、不提供 OAuth 发现端点即可；桥接（mcp-remote）只在客户端版本过旧时作为备选。

---

## 0. 名称核实：pi 与 omp 分别指哪个项目

### pi → pi coding agent（原 `badlogic/pi-mono`，现 `earendil-works/pi`）

- `gh repo view badlogic/pi-mono` 返回的仓库是 `earendil-works/pi`，说明 GitHub 已把旧地址重定向到新组织。描述为 "AI agent toolkit: unified LLM API, agent loop, TUI, coding agent CLI"。
  - https://github.com/earendil-works/pi
- CLI 可执行文件名是 `pi`，npm 包名 `@earendil-works/pi-coding-agent`（`packages/coding-agent/package.json` 的 `bin.pi`）。
  - https://github.com/earendil-works/pi/blob/main/packages/coding-agent/package.json
- 本次读取的版本：仓库 HEAD `0d9e3e23`（2026-12-06），coding-agent 版本 1.8.0；最新 release 为 v1.8.0（2026-12-03）。

**可能的歧义**（按名字检索到的其他候选）：
- `Dicklesworthstone/pi_agent_rust`：一个 Rust 写的 coding agent CLI，与 pi 同名但不是同一项目。
- Inflection 的聊天产品 "Pi"：不是 CLI coding agent，与本任务无关。

在"coding agent CLI + 与 omp 并列"的语境下，pi 指 earendil-works/pi（原 badlogic/pi-mono），这一点可以确定。如果用户实际用的是 Rust 版 `pi_agent_rust`，本文关于 pi 的结论不适用（未核实）。

### omp → oh-my-pi（`can1357/oh-my-pi`）

- 仓库描述 "Coding agent with the IDE wired in. Built by Stencil Labs."，主页 https://omp.sh。
- README 原文写明它是 pi 的分支："Fork of Pi by @mariozechner"，"omp is a fork of pi-mono by Mario Zechner"。不过 GitHub 上 `isFork=false`，即不是用 GitHub 的 fork 功能创建的。
  - https://github.com/can1357/oh-my-pi/blob/main/README.md
- CLI 可执行文件名是 `omp`，npm 包名 `@oh-my-pi/pi-coding-agent`，运行时是 Bun。
  - https://github.com/can1357/oh-my-pi/blob/main/packages/coding-agent/package.json
- 本次读取的版本：仓库 HEAD `7e0289fb`（2026-12-07），版本 19.4.7（最新 release v19.4.7，2026-12-06）。

**可能的歧义**：`omp` 也常被用作 oh-my-posh（终端提示符主题工具）的缩写，但 oh-my-posh 不是 AI 客户端。和 pi 并列出现时，omp 指 oh-my-pi。猜测成立。

> 注意：omp 虽然是 pi 的分支，但 MCP 实现已经和上游**完全分开**。pi 用 `~/.pi/agent/mcp.json`，omp 用 `~/.omp/agent/mcp.json`；两者的 SSE 支持、环境变量语法和工具命名都不同（见下文）。

---

## 1. Claude Code（Anthropic）

来源：
- 官方 MCP 文档：https://code.claude.com/docs/en/mcp
- 网络/证书文档：https://code.claude.com/docs/en/network-config
- CHANGELOG：https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md（最新 2.1.337，2026-12-04）

### 1.1 原生 MCP 与传输方式
支持原生 MCP。传输方式有 stdio、`http`（Streamable HTTP，JSON 配置里也接受别名 `streamable-http`）、`sse`（文档标注为 deprecated）和 `ws`（WebSocket，只能写在 JSON 里，`--transport` 参数不接受）。

### 1.2 远程 HTTP + Bearer 请求头
可以。CLI 原样示例（官方文档）：

```bash
claude mcp add --transport http secure-api https://api.example.com/mcp \
  --header "Authorization: Bearer your-token"
```

- `--transport`/`--header` 可以简写为 `-t`/`-H`；`-s/--scope` 可选 `local`（默认，只对当前项目生效）、`project`（写入项目根目录的 `.mcp.json`）、`user`（对所有项目生效）。
- 配置文件：项目级是 `.mcp.json`，local/user 级在 `~/.claude.json`，也可以用 `claude mcp add-json` 添加。字段为 `type`、`url`、`headers`、`headersHelper`、`timeout`、`alwaysLoad`。
- **环境变量引用**：`command`、`args`、`env`、`url`、`headers` 里都可以写 `${VAR}` 或 `${VAR:-default}`。官方示例：

```json
{
  "mcpServers": {
    "api-server": {
      "type": "http",
      "url": "${API_BASE_URL:-https://api.example.com}/mcp",
      "headers": {
        "Authorization": "Bearer ${API_KEY}"
      }
    }
  }
}
```

- 动态请求头：`headersHelper` 填一条命令，Claude Code 连接时执行它，把输出的 JSON 合并进请求头。
- 最低版本：
  - Streamable HTTP：**1.0.27**（CHANGELOG 原文："Streamable HTTP MCP servers are now supported"）。
  - SSE 配置的自定义 headers：0.2.106。
  - `headersHelper`：1.0.119。
  - HTTP 连不上时自动退回 SSE：v2.1.265。
  - 1.0.27 是否已经支持 `--header` 配合 `--transport http` 使用：**未逐版核实**。建议直接用当前 2.1.x 版本。

### 1.3 桥接
不需要。

### 1.4 已知限制
- **JSON 里只写 `url` 不写 `type` 会被当成 stdio 而报错**，必须写 `"type": "http"`。这一点和 pi、omp 不同，后两者会自动推断。
- **部分"凭据类"环境变量在远程 `url`/`headers` 里一律展开为空**，例如 `ANTHROPIC_API_KEY`、`ANTHROPIC_AUTH_TOKEN`、`AWS_BEARER_TOKEN_BEDROCK`、`HTTPS_PROXY`、`NPM_TOKEN` 等，服务端会收到 `Bearer ` 并返回 401。令牌变量需要用自定义名字（如 `BILLING_MCP_TOKEN`）。
- 项目级 `.mcp.json` 中的服务器第一次使用前需要用户在交互界面里批准（显示为 `⏸ Pending approval`）。
- OAuth 的令牌端点必须是 HTTPS 或 loopback 地址。用静态 Bearer、不走 OAuth 时不受影响。文档里也写明 `--transport http` 可以用于 `http://` 地址。
- 自签名证书：用 `NODE_EXTRA_CA_CERTS=/path/to/ca.pem` 加入自定义 CA。默认信任内置的 Mozilla CA 和系统证书库（npm 安装需要 Node ≥ 22.15 才能读系统证书库）。
- 工具名：完整工具名 `mcp__<server>__<tool>` 超过 **128 字符**的工具会被丢弃，不发送给模型。
- 输出：`MAX_MCP_OUTPUT_TOKENS` 控制输出 token 上限；不含图片的文本结果超过 50,000 字符时会转存到文件。

---

## 2. OpenAI Codex CLI

来源：
- 官方 MCP 文档：https://developers.openai.com/codex/mcp
- 环境变量文档：https://learn.chatgpt.com/docs/config-file/environment-variables
- 源码（HEAD `560dc369`，2026-12-07；最新 release rust-v0.174.0，2026-12-04）：
  - CLI 参数：https://github.com/openai/codex/blob/main/codex-rs/cli/src/mcp_cmd.rs
  - 工具命名：https://github.com/openai/codex/blob/main/codex-rs/codex-mcp/src/tools.rs
  - 重定向规则：https://github.com/openai/codex/blob/main/codex-rs/rmcp-client/src/http_client_redirect.rs
  - 自定义 CA：https://github.com/openai/codex/blob/main/codex-rs/http-client/README.md
- 历史文档（用于判断最低版本）：
  - https://github.com/openai/codex/blob/rust-v0.46.0/docs/config.md
  - https://github.com/openai/codex/blob/rust-v0.50.0/docs/config.md

### 2.1 原生 MCP 与传输方式
支持原生 MCP。官方文档只列出 STDIO 和 Streamable HTTP 两种传输。**文档没有提到 SSE**，因此 Codex 是否支持旧版 HTTP+SSE 未核实，可视为不支持。

### 2.2 远程 HTTP + Bearer 请求头
可以。配置文件是 `~/.codex/config.toml`；也可以写在项目级 `.codex/config.toml`，但只有受信任的项目才会读取。Streamable HTTP 相关字段（官方文档原文）：
- `url`（必填）
- `bearer_token_env_var`：环境变量名，Codex 读取它的值，作为 `Authorization: Bearer <值>` 发送
- `http_headers`：请求头名到静态值的映射
- `env_http_headers`：请求头名到环境变量名的映射
- `http_headers_helper`：一条本地命令，输出请求头 JSON
- `auth`：`oauth`（默认）或 `chatgpt`

CLI（`mcp_cmd.rs` 中的参数定义）：

```bash
codex mcp add billing --url https://billing.example.com/mcp --bearer-token-env-var BILLING_MCP_TOKEN
```

`config.toml` 示例：

```toml
[mcp_servers.billing]
url = "https://billing.example.com/mcp"
bearer_token_env_var = "BILLING_MCP_TOKEN"
# 或者：env_http_headers = { "Authorization" = "BILLING_MCP_AUTH_HEADER" }  # 变量值需含 "Bearer " 前缀
```

- 最低版本：
  - rust-v0.46.0（2025-10-09）的文档已经有 `bearer_token_env_var`，但当时使用 Streamable HTTP 需要设置 `experimental_use_rmcp_client = true`。
  - rust-v0.50.0（2025-10-25）的文档说明 Streamable HTTP 已默认使用 rmcp 客户端（只有 OAuth 登录还需要那个开关），并且列出了 `http_headers` 和 `env_http_headers`。
  - 当前版本不再需要实验开关。建议使用 ≥ 0.50；具体在哪个版本完全转正，未逐版核实。

### 2.3 桥接
不需要。

### 2.4 已知限制
- `bearer_token_env_var` 和 `env_http_headers` 只能填**环境变量名**，不支持 `${VAR}` 字符串插值；`http_headers` 只能填静态值。环境变量必须在启动 Codex 的进程环境里存在。
- **重定向限制**（源码）：MCP HTTP 请求不允许重定向到不同 origin，非 loopback 域名也不允许重定向到 `http`。如果配置的是 `http://nas.local/mcp`，而反向代理把请求 301 到 `https://`，scheme 变了就算不同 origin，连接会失败。**必须直接配置最终的 https URL**。
- 自签名证书：用 `CODEX_CA_CERTIFICATE`（优先）或 `SSL_CERT_FILE` 指向 PEM CA bundle。官方环境变量文档说明它作用于 "HTTPS, login, and WebSocket clients"。MCP HTTP 客户端通过共享的 `codex-http-client` 构造，因此应该同样生效，但没有做端到端验证。
- 工具名：`MAX_TOOL_NAME_LENGTH = 128`，超长的名字会截断并加 12 位 SHA1 后缀。
- mcp-remote 的 README 提到 Codex CLI 调用 `npx` 时，args 里的空格不会转义（只影响桥接方案）。
- 服务器的 `instructions` 字段建议把关键内容写在前 512 字符内（官方建议）。

---

## 3. pi（earendil-works/pi，原 badlogic/pi-mono）

来源：
- MCP 文档：https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/mcp.md
- CLI 文档：https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/cli.md（"MCP commands" 一节）
- CHANGELOG：https://github.com/earendil-works/pi/blob/main/packages/coding-agent/CHANGELOG.md
- MCP 客户端库：https://github.com/earendil-works/pi/blob/main/packages/mcp/README.md
- 最低版本依据：https://github.com/earendil-works/pi/blob/v0.99.0/packages/coding-agent/docs/mcp.md

### 3.1 原生 MCP 与传输方式
支持原生 MCP，作为内置扩展 `builtin:mcp` 提供。传输方式只有 stdio 和 Streamable HTTP；**SSE 明确不支持**，配置 `type: "sse"` 会被拒绝。

### 3.2 远程 HTTP + Bearer 请求头
可以。配置文件：用户级 `~/.pi/agent/mcp.json`，项目级 `.pi/mcp.json`（项目受信任后才读取）。

CLI 原样示例：

```bash
pi mcp add docs --url https://example.com/mcp --bearer-token-env-var DOCS_TOKEN
pi mcp list
```

`--bearer-token-env-var <NAME>` 会写入 `Authorization: Bearer ${NAME}`；也可以用 `--header KEY=VALUE`，可重复。

JSON 示例（官方文档原样）：

```json
{
  "mcpServers": {
    "docs": {
      "url": "https://example.com/mcp",
      "headers": { "Authorization": "Bearer ${DOCS_TOKEN}" },
      "description": "Search and read the product documentation"
    }
  }
}
```

- `env` 和 `headers` 的值支持 `${VAR}`，也支持 `!command`。用 `!command` 时整个值都必须是命令，例如 `"!echo Bearer $(gh auth token)"`。
- `type` 可以省略：有 `url` 就当作 Streamable HTTP；要写的话只能是 `stdio`、`http` 或 `streamable-http`。
- 最低版本：**0.99.0**（2026-09-29）。CHANGELOG 原文："Added codemode, tool search, and MCP support as built-in extensions"。该版本的 mcp.md 已经包含 `headers`、`${NAME}` 和 `--bearer-token-env-var`。

### 3.3 桥接
不需要。

### 3.4 已知限制
- 只要配置了 `Authorization` 请求头，就不会走 OAuth（官方文档："OAuth applies to HTTP servers that configure neither an Authorization header nor auth"），正好符合静态 Bearer 的需求。
- **默认暴露模式是 `codemode`**：MCP 工具不会直接声明给模型，模型要在 codemode 脚本里通过 `searchTools()` 调用。如果希望模型直接看到记账工具，可以设 `"exposure": "direct"`，或者用 `toolExposure` 只把个别工具设为 direct。
- 工具名：`mcp__<server>__<tool>`，字母、数字、`_` 以外的字符都替换为 `_`，最长 64 字符，超长的名字加 hash 后缀（见 packages/mcp README 中的 `createMcpToolName`）。
- 文本结果超过 20 KB 时会截掉中间部分，完整内容保存到临时文件。
- 不支持 elicitation 和 sampling。
- `auth.provider`（用 pi 已登录的提供方令牌作为 Bearer）要求 HTTPS（loopback 除外），但这与静态 `headers` 无关。文档没有给静态 headers 加 HTTPS 限制。
- 自签名证书：pi 文档**没有提到**自定义 CA。pi 运行在 Node ≥ 22.19 上，理论上 `NODE_EXTRA_CA_CERTS` 会生效，但官方安装脚本可能装的是 Bun 编译的二进制。**未核实**。

---

## 4. omp（can1357/oh-my-pi）

来源：
- MCP 配置文档：https://github.com/can1357/oh-my-pi/blob/main/docs/mcp-config.md
- 传输文档：https://github.com/can1357/oh-my-pi/blob/main/docs/mcp-protocol-transports.md
- 工具命名：https://github.com/can1357/oh-my-pi/blob/main/docs/mcp-server-tool-authoring.md
- 环境变量：https://github.com/can1357/oh-my-pi/blob/main/docs/environment-variables.md
- 最低版本依据（v4.0.0 源码）：https://github.com/can1357/oh-my-pi/blob/v4.0.0/packages/coding-agent/src/core/mcp/transports/http.ts

### 4.1 原生 MCP 与传输方式
支持原生 MCP，传输方式有 stdio、`http`（Streamable HTTP）和 `sse`（为兼容保留）。

### 4.2 远程 HTTP + Bearer 请求头
可以。配置文件：用户级 `~/.omp/agent/mcp.json`（使用命名 profile 时为 `~/.omp/profiles/<name>/agent/mcp.json`），项目级 `.omp/mcp.json`。也会读取项目根目录的 `mcp.json`/`.mcp.json`，以及项目内其他工具的配置（`.claude/`、`.codex/config.toml`、`opencode.json`）。**但不会读取其他工具在家目录下的配置。**

官方示例（原样）：

```json
{
  "mcpServers": {
    "github": {
      "type": "http",
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": {
        "Authorization": "Bearer ${GITHUB_TOKEN}"
      }
    }
  }
}
```

- 发现配置时会展开 `${VAR}` 和 `${VAR:-default}`；连接前还会解析 `headers` 的值：以 `!` 开头的值作为 shell 命令执行（超时 10 秒）；整个值恰好是一个已设置的环境变量名时，取该变量的值。
- 没有 shell 级的 `omp mcp add` 命令（在 `src/commands` 和 cli-reference 中都没找到）。可以在 TUI 里用 `/mcp add` 向导添加，或者直接编辑 JSON；之后用 `/mcp reload`、`/mcp test <name>` 检查。
- 最低版本：v4.0.0（2026-01-10）源码中的 HTTP transport 已经展开 `...this.config.headers`。`${VAR}` 展开和 `!command` 是哪个版本引入的，**未核实**。建议使用当前的 19.x。

### 4.3 桥接
不需要。

### 4.4 已知限制
- 第三方 "Portable Agent Plugins" 的 headers 不展开环境变量；自己写的 OMP 原生配置不受此影响。
- 配置了 `Authorization` 请求头后，不会再按 URL 自动套用已存储的 OAuth 凭据。
- 自签名证书：`NODE_EXTRA_CA_CERTS`（可以是 PEM 文件路径或内联 PEM）对远程 MCP 的 HTTP/SSE 传输生效。文档专门说明 Bun 的 `fetch` 本身不读这个变量，是 omp 自己把它合并进 `tls.ca` 的。
- 工具名：`mcp__<server>_<tool>`，注意 server 和 tool 之间是**单下划线**。名字会转小写，`[a-z0-9_]` 以外的字符都替换为 `_`；超过 64 字符时截断并加 8 位 hash。服务器名不同、但规范化后相同的工具，会去重只保留一个。
- 默认超时：工具调用 10 分钟，其他请求 30 秒；可以用 `OMP_MCP_TIMEOUT_MS` 覆盖。
- 服务器默认由每个用户一个的 omp daemon 托管，在多个会话之间共享。远程服务器按 URL 加 headers 判断是否共享。

---

## 5. 桥接方案（仅作备选）

四个客户端都能直连，正常情况下不需要桥接。只有遇到旧版本客户端、或者某客户端将来在 Streamable HTTP 上出 bug 时，才考虑用 **mcp-remote**（https://github.com/geelen/mcp-remote，最新 v0.17.4）。README 原样示例（自定义请求头）：

```json
{
  "mcpServers": {
    "remote-example": {
      "command": "npx",
      "args": ["mcp-remote", "https://remote.mcp.server/sse", "--header", "Authorization:${AUTH_HEADER}"],
      "env": { "AUTH_HEADER": "Bearer <auth-token>" }
    }
  }
}
```

要点（均出自 README）：
- Cursor、Codex CLI 和 Windows 版 Claude Desktop 不会转义 args 里的空格，所以写成 `Authorization:${AUTH_HEADER}`，冒号两边不留空格，令牌整体放进 env。
- 也可以用 `--header-file`，避免令牌出现在进程列表里。
- **局域网 HTTP 必须加 `--allow-http`**：只有 loopback 默认允许 HTTP。
- `--transport http-only` 可以强制只用 Streamable HTTP，不退回 SSE。
- 自签名证书或 VPN 环境用 `NODE_EXTRA_CA_CERTS`。

---

## 6. 汇总表

| 客户端 | 原生 HTTP | Bearer 请求头 | 是否需要桥接 | 配置示例位置 | 来源 |
|---|---|---|---|---|---|
| Claude Code | 是（≥1.0.27；也支持 SSE（已弃用）和 ws） | 是：`--header` / `headers`，支持 `${VAR}`；`headersHelper` | 否 | `claude mcp add --transport http … --header`；`.mcp.json` / `~/.claude.json` | code.claude.com/docs/en/mcp；CHANGELOG |
| Codex CLI | 是（建议 ≥ rust-v0.50.0；文档未列 SSE） | 是：`bearer_token_env_var` / `http_headers` / `env_http_headers`（填变量名，不支持插值） | 否 | `codex mcp add <n> --url … --bearer-token-env-var X`；`~/.codex/config.toml` 的 `[mcp_servers.<n>]` | developers.openai.com/codex/mcp；codex-rs/cli/src/mcp_cmd.rs |
| pi | 是（≥0.99.0；不支持 SSE） | 是：`headers`，支持 `${VAR}` 和 `!cmd`；`--bearer-token-env-var` | 否 | `pi mcp add <n> --url … --bearer-token-env-var X`；`~/.pi/agent/mcp.json` | earendil-works/pi docs/mcp.md、cli.md、CHANGELOG |
| omp | 是（v4.0.0 源码已有；也支持 SSE） | 是：`headers`，支持 `${VAR}`、`${VAR:-d}`、`!cmd`，以及值恰好为变量名的写法 | 否 | TUI 里 `/mcp add`；`~/.omp/agent/mcp.json` 或 `.omp/mcp.json` | can1357/oh-my-pi docs/mcp-config.md |

---

## 7. 对本项目 `/mcp` 端点的启示（推导，非一手结论）

以下是根据上面的一手资料推导出的建议，没有经过实测：
1. **不要提供 OAuth 发现端点**（`/.well-known/oauth-protected-resource` 等）。令牌缺失或错误时直接返回 401。pi 和 omp 明确说明配置了 `Authorization` 头就不走 OAuth；Claude Code 和 Codex 遇到 401 时可能提示"需要登录"，没有发现端点时它们会怎么提示，未实测。
2. **令牌环境变量统一取名为 `BILLING_MCP_TOKEN` 这类自定义名字**，避开 Claude Code 会强制置空的变量名。
3. **一份跨客户端通用的 JSON 写法**：`{"type":"http","url":"https://…/mcp","headers":{"Authorization":"Bearer ${BILLING_MCP_TOKEN}"}}`。按各自文档的规则，它对 Claude Code（必须带 `type`）、pi 和 omp 都有效。Codex 需要单独写 TOML。
4. **反向代理不要让 MCP 路径跳转**。用户填写的 URL 必须是最终的 https 地址，否则 Codex 会因为跨 origin 重定向而连接失败。
5. **局域网纯 HTTP**：四个原生客户端都没有在文档中禁止对静态 headers 使用 http；mcp-remote 则需要加 `--allow-http`。但 Bearer 令牌会明文传输，应在网页上给出风险提示。
6. **工具名**：server 名尽量短（例如 `billing`），工具名使用小写 snake_case、全部 ASCII，并控制在约 40 字符以内。pi 和 omp 的上限是 64 字符，Claude Code 和 Codex 是 128，这样就不会触发截断加 hash。omp 会转小写并替换字符，因此不要靠大小写或 `-`/`.` 区分工具。
7. **协议版本**：pi 文档说明它总是先发 `initialize`，只有服务端拒绝时才改用 2026-07-28 无状态修订版。MCP 规范 2026-07-28 版已经取消了 `initialize` 握手（https://modelcontextprotocol.io/specification/2026-07-28/basic/transports）。服务端实现 2025-11-25（带 `initialize`）的 Streamable HTTP，对四个客户端都兼容。另据规范 2025-11-25 版（https://modelcontextprotocol.io/specification/2025-11-25/basic/transports）：服务端必须校验 `Origin`，存在且非法时返回 403。授权本身是 OPTIONAL（https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization），因此只用静态 Bearer、不实现 OAuth 并不违反规范。

---

## 8. 仍未核实的点

- Claude Code 1.0.27 是否已经能把 `--header` 和 `--transport http` 一起用（只确认了 1.0.27 加入 HTTP、0.2.106 加入 SSE headers）。
- Codex 是否支持旧版 HTTP+SSE（文档没有列出）；Codex 的 MCP HTTP 客户端是否确实会读取 `CODEX_CA_CERTIFICATE`（只核实了共享 HTTP 客户端支持，没有端到端验证）；Streamable HTTP 不再需要 `experimental_use_rmcp_client` 的确切版本。
- pi 如何信任自签名证书（文档没写，`NODE_EXTRA_CA_CERTS` 是否生效取决于安装方式和运行时）。
- omp 中 `${VAR}` 展开和 `!command` 的引入版本。
- 四个客户端在服务端返回 401 且没有 OAuth 元数据时的具体表现（需要实测）。
- 局域网纯 `http://` 加静态 Bearer 时，Codex、pi、omp 是否会额外警告或拒绝（文档没写限制，也没有实测）。

---

## 附：工具使用记录

- GitHub 仓库、源码、CHANGELOG 和历史 tag：使用 `gh` CLI（`gh repo view`、`gh repo clone --depth 1`、`gh api contents/tags/releases`）。
  - 用 `gh api …/releases --paginate` 批量拉取 Codex release 说明时返回 HTTP 504。改为分页拉取，再按 tag 逐个读取 `docs/config.md`，以此判断最低版本。
- 官方网页（code.claude.com、developers.openai.com、learn.chatgpt.com、modelcontextprotocol.io）：使用 Exa（`mcporter call 'exa.web_fetch_exa(...)'` 和 `exa.web_search_exa`），没有出现失败，未用到 grok web_fetch 回退。
- 所有外部请求都只包含通用的技术关键词，没有带本项目的名称、路径或个人信息。
