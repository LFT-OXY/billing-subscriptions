# MCP TypeScript SDK 接入 Hono（Streamable HTTP + Bearer）调研

调研日期：2026-12-07

**推荐方案**：用 SDK v2 的拆分包 `@modelcontextprotocol/server@^2.4.0`（自带 zod `^4.2.0`，工具 schema 用 `zod/v4` 写；本项目目前没有 zod 依赖，需要新增 `zod@^4.2.0`），不使用 v1 的 `@modelcontextprotocol/sdk`。在现有 `createApp()` 的 Hono 应用上加一条 `app.all('/mcp', …)`，把 `c.req.raw`（Web 标准 `Request`）交给 `createMcpHandler(factory).fetch`。这条路径不需要 Node 的 `IncomingMessage`/`ServerResponse`，也不需要 `@modelcontextprotocol/node` 或 `@modelcontextprotocol/hono`。传输用无状态模式：每个请求由工厂新建一个 `McpServer`，不开会话；GET/DELETE 由 SDK 返回 `405`（带 `Allow: POST`）。鉴权用 `@modelcontextprotocol/server` 导出的 Web 标准 `requireBearerAuth({ verifier })` 校验自有令牌，`verifyAccessToken` 查库后返回 `AuthInfo`，其中 `scopes` 填档位、`expiresAt` 必填，失败时由 SDK 返回 `401` 和 `WWW-Authenticate: Bearer error="invalid_token"…`；不发布 OAuth 元数据。按档位限制工具时，**在工厂里只注册该档位允许的工具**（2026-07-28 规范明确允许 `tools/list` 按请求的授权变化）；写操作的 handler 里再用 `ctx.http.authInfo` 复核一次。附件用 base64 字符串参数内联传输，`maxRequestBodySize` 要和现有 `maxUploadBytes` 对齐。`Host`/`Origin` 用 `hostHeaderValidationResponse` / `originValidationResponse` 按公网域名校验。

---

## 0. 本地代码现状（只读）

- `server/http/app.ts`：`createApp(deps)` 返回 `new Hono<Env>()`。全局 `app.use('*')` 加安全响应头；`/api/*` 上有 CSRF（`sec-fetch-site`/`Origin`）和 64 KiB 的 `bodyLimit`；业务路由经 `app.route('/api', authed)` 挂载。`AppConfig` 中已有 `publicOrigin?`、`trustProxy`、`maxUploadBytes`。
- `server/index.ts`：`serve({ fetch: app.fetch, port, hostname })`（`@hono/node-server`）。静态资源之后注册了 `app.get('*')` 作为 SPA 回退。`/mcp` 只要在 `createApp` 内先注册，就不会被 SPA 回退吞掉。
- `package.json`：`hono ^4.13.23`、`@hono/node-server ^2.1.11`、`engines.node >=22`，**没有 zod**。

## 1. 版本、包名、v1/v2 与 zod

| 包 | 当前 latest（`npm view`，2026-12-07） | 说明 |
| --- | --- | --- |
| `@modelcontextprotocol/server` | **2.4.0**（2026-10-23） | v2 服务端；依赖 `zod ^4.2.0`、`@modelcontextprotocol/core 2.4.0`；`engines.node >=20` |
| `@modelcontextprotocol/client` | 2.4.0 | v2 客户端 |
| `@modelcontextprotocol/hono` | 2.0.2 | peer：`hono ^4.11.4`、`@modelcontextprotocol/server ^2.3.0` |
| `@modelcontextprotocol/node` | 2.1.2 | Node `IncomingMessage` 适配（`toNodeHandler`），依赖 `@hono/node-server ^1.19.9 \|\| ^2.1.3` |
| `@modelcontextprotocol/sdk`（v1） | **1.32.2**（2026-10-23） | 维护线；`zod ^3.25 \|\| ^4.0` |

- **包已拆分**：v2 不再发布 `@modelcontextprotocol/sdk`，改为 `server` / `client` / `core`，外加可选的中间件包 `node`、`express`、`hono`、`fastify`。
  来源：SDK `README.md`（main，提交 `5ee54ee`，2026-11-18）；`skills/mcp-typescript-sdk-upgrade-to-v2/references/packaging-runtime.md`。
- **v2 是稳定线**，2.0.0 于 2026-07-27 发布（`npm view @modelcontextprotocol/server time`），实现 2026-07-28 规范；`createMcpHandler` 默认也以无状态方式服务 2025 年那一代的客户端（见第 3 节）。
- **v1.x 只做维护**：v1.x 分支的 README 写明它实现到 2025-11-25 规范，**不计划支持 2026-07-28**，并且 v2 发布后至少 6 个月内继续提供 bug 修复和安全更新。
  来源：`https://github.com/modelcontextprotocol/typescript-sdk/blob/v1.x/README.md`；`VERSIONING.md`（main）。
- **选 v2**。项目是新接入，没有迁移负担；v2 的 `createMcpHandler` 本身就是 Web 标准 `fetch`，和 Hono 直接对接；规范新版本也只会在 v2 跟进。
- **zod**：v2 **不再支持 zod v3**。工具 schema 要用 **zod ≥ 4.2.0**，因为 4.2 起有 `~standard.jsonSchema`，SDK 靠它把 schema 转成 JSON Schema。用 4.0–4.1 时 SDK 会退回自带的 zod 转换，`.describe()` 写的字段说明会丢失。写法是 `import * as z from 'zod/v4'`。v2 接受任意能产出 JSON Schema 的 Standard Schema（ArkType、Valibot 等也可以）。
  来源：`skills/mcp-typescript-sdk-upgrade-to-v2/references/server-registration.md`（"Zod v3 is no longer supported"、"Zod ≥4.2.0 self-converts…"）；`docs/advanced/schema-libraries.md`；`npm view zod version` → 4.6.7。

## 2. 在 Hono 上接入 Streamable HTTP

结论：**SDK 官方提供 Web 标准入口，不需要 Node 原始 req/res。**

- v2 核心 API 是 `createMcpHandler(factory)`，返回 `{ fetch, close, notify, bus }`，其中 `fetch` 是 `(Request, { authInfo?, parsedBody? }) => Promise<Response>`。它取代了 v1 里“每个请求 new `StreamableHTTPServerTransport` + `connect()`”的写法。
  来源：`docs/serving/http.md`；`packages/server/src/server/createMcpHandler.ts`（`McpHandlerRequestOptions`）。
- Hono 官方示例直接写 `app.all('/mcp', c => handler.fetch(c.req.raw))`；`c.req.raw` 是 Hono 暴露的原始 Web `Request`。
  来源：SDK `examples/hono/server.ts`、`docs/serving/hono.md`；Hono 文档 `https://hono.dev/docs/api/request#raw`（经 context7 `/honojs/website` 查询）。
- `@modelcontextprotocol/hono` 的 `createMcpHonoApp()` 等于 `new Hono()` 加上 Host/Origin 校验和 JSON 解析（解析结果放进 `c.get('parsedBody')`，默认上限 4 MiB）。它会**新建**一个 Hono 应用，而本项目已经有自己的应用，所以**不建议**用它。改为从 `@modelcontextprotocol/server` 直接调用 `hostHeaderValidationResponse` / `originValidationResponse`，在路由里先做校验。不传 `parsedBody` 时，handler 自己读请求体，并受 `maxRequestBodySize` 限制。
  来源：`packages/middleware/hono/src/hono.ts`；`docs/serving/web-standard.md`。
- v1 的情况：v1.x 分支也有 `src/server/webStandardStreamableHttp.ts`（只确认了文件存在，没有读内容）。在 `@hono/node-server` 下可以用 `c.env.incoming` / `c.env.outgoing` 拿到 Node 原始对象（Hono 文档 `https://hono.dev/docs/getting-started/nodejs`，经 context7 查询）。直接写 `outgoing` 之后需要怎样告诉 Hono “响应已发出”，**未核实**。选 v2 后这条路用不到。

### 最小可运行示例（按本项目结构改写）

依据 SDK `examples/hono/server.ts`、`examples/bearer-auth-web/server.ts`、`docs/serving/hono.md`、`docs/serving/authorization.md` 改写。只是示意，尚未在本仓库里运行。

```ts
// server/mcp/handler.ts（示意）
import {
  createMcpHandler, McpServer, requireBearerAuth, OAuthError, OAuthErrorCode,
  hostHeaderValidationResponse, originValidationResponse,
  type AuthInfo, type OAuthTokenVerifier,
} from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

type Tier = 'read' | 'draft' | 'confirm';

export function createMcpRoute(opts: { lookupToken: (raw: string) => { userId: string; tier: Tier } | null; publicHost: string; maxBodyBytes: number }) {
  const verifier: OAuthTokenVerifier = {
    async verifyAccessToken(token): Promise<AuthInfo> {
      const row = opts.lookupToken(token); // 查库：建议存哈希后比较
      if (!row) throw new OAuthError(OAuthErrorCode.InvalidToken, 'unknown token');
      const scopes = row.tier === 'confirm' ? ['read', 'draft', 'confirm'] : row.tier === 'draft' ? ['read', 'draft'] : ['read'];
      // expiresAt 必填，不填会被 SDK 判为 401；自有令牌不过期时填一个较远的时间或令牌的实际到期时间
      return { token, clientId: row.userId, scopes, expiresAt: Math.floor(Date.now() / 1000) + 3600, extra: { tier: row.tier } };
    },
  };
  const gate = requireBearerAuth({ verifier });

  const handler = createMcpHandler(({ authInfo }) => {
    const server = new McpServer({ name: 'billing', version: '1.0.0' });
    const scopes = authInfo?.scopes ?? [];
    server.registerTool('list_transactions', { description: '查询流水', inputSchema: z.object({ month: z.string() }) },
      async ({ month }, ctx) => ({ content: [{ type: 'text', text: `…${month} for ${ctx.http?.authInfo?.clientId}` }] }));
    if (scopes.includes('draft')) {
      server.registerTool('submit_draft', { description: '提交草稿', inputSchema: z.object({ idempotencyKey: z.string(), amount: z.string() }) },
        async (args) => ({ content: [{ type: 'text', text: 'ok' }] }));
    }
    return server;
  }, { maxRequestBodySize: opts.maxBodyBytes });

  return async (request: Request): Promise<Response> => {
    const rejected = hostHeaderValidationResponse(request, [opts.publicHost]) ?? originValidationResponse(request, [opts.publicHost]);
    if (rejected) return rejected;
    const auth = await gate(request);
    if (auth instanceof Response) return auth;
    return handler.fetch(request, { authInfo: auth });
  };
}

// server/http/app.ts 内（在 notFound 之前注册）：
// const mcp = createMcpRoute({...});
// app.all('/mcp', (c) => mcp(c.req.raw));
```

需要注意：

- 现有的 `app.use('*')` 安全头中间件同样会作用于 `/mcp`，没有问题。`/api/*` 上的 CSRF 和 64 KiB `bodyLimit` 不会作用于 `/mcp`，所以请求体上限改由 `maxRequestBodySize` 控制（SDK 默认 4 MiB，超过返回 `413`）。
- 部署在反向代理后面时，`Host` 白名单要和代理转发的 Host 一致（`trustProxy` / `publicOrigin` 的取值逻辑可复用 `app.ts` 里的 `expectedOrigin`）。
- 关机时调用 `handler.close()`（`docs/serving/http.md` 的 “Shut down” 一节）。

## 3. 无状态 vs 有状态；GET/DELETE

- 2026-07-28 规范**删除了协议层会话**（不再有 `Mcp-Session-Id`）、`initialize` 握手、GET 流端点和 `Last-Event-ID` 断点续传。长期通知改为通过 `subscriptions/listen`（一个 POST 请求，响应是长时间保持的流）获取。
  来源：`https://modelcontextprotocol.io/specification/2026-07-28/changelog`（仓库 `docs/specification/2026-07-28/changelog.mdx`，Major changes 1–4、9）。
- SDK v2 的 `createMcpHandler` **只有无状态模式**：每个请求调用一次工厂，请求之间不保留任何东西。对 2025 年那一代的客户端，默认 `legacy: 'stateless'`，即每个请求新建 transport，并设 `sessionIdGenerator: undefined`。**GET、DELETE 一律返回 `405`**，2.4.0 起附带 `Allow: POST`。传 `legacy: 'reject'` 则只服务 2026 版客户端。
  来源：`createMcpHandler.ts` 中 `CreateMcpHandlerOptions.legacy` 的注释和 `createLegacyStatelessFallback`；`packages/server/CHANGELOG.md` 2.4.0（#3002）。
- 有状态模式只能手动搭：使用 `NodeStreamableHTTPServerTransport`（`@modelcontextprotocol/node`）加 `sessionIdGenerator`，自己维护会话 Map、空闲回收、上限，以及 GET/DELETE 路由，续传还需要 `EventStore`。这些都是 2025 那一代的能力。
  来源：`docs/serving/sessions-state-scaling.md`。
- 另外，2.3.0 起一个 `McpServer` 同一时间只服务一个连接，一个无状态 transport 只服务一个请求，**不能复用单例 server**。
  来源：`packages/server/CHANGELOG.md` 2.3.0（#2918）。
- **单进程自部署推荐无状态**。本项目的工具都是“请求→结果”型；幂等靠工具参数里的幂等键落库，不依赖会话。服务端主动推送需求（草稿汇总）走 Telegram/Bark，不需要 MCP 通知流。规范也建议跨调用的状态用“服务端签发的句柄作为工具参数”来传递（changelog Major 1）。GET/DELETE 交给 SDK 返回 405 即可，路由用 `app.all` 全部转交给 handler。

## 4. Bearer 鉴权

- **SDK 内置资源服务器鉴权辅助**：`@modelcontextprotocol/server` 导出 Web 标准的 `requireBearerAuth(options)`，返回 `(Request) => Promise<AuthInfo | Response>`。同时导出 `verifyBearerToken` 和 `bearerAuthChallengeResponse`，`@modelcontextprotocol/express` 里有同名中间件。
  来源：`packages/server/src/server/middleware/bearerAuth.ts`；`docs/serving/authorization.md`（“Require a bearer token on a web-standard host”）。
- **authInfo 透传**：把结果作为 `handler.fetch(req, { authInfo })` 的参数传入，工厂里可以通过 `({ authInfo })` 拿到，工具 handler 里通过 `ctx.http?.authInfo` 拿到。handler **不会**自己从请求头解析或校验令牌。走 stdio 时 `ctx.http` 是 `undefined`。
  来源：`docs/serving/http.md`（“Pass authentication through”）、`docs/serving/authorization.md`（“Read the caller in your handlers”）。
- **不做 OAuth、只校验自有令牌**：官方示例 `examples/bearer-auth-web/server.ts` 就是这种情况。用静态 `OAuthTokenVerifier` 加 `requireBearerAuth`，不提供 Authorization Server，也不发布 discovery 文档。具体要点：
  - `verifyAccessToken` 遇到未知或已吊销的令牌时，抛 `OAuthError(OAuthErrorCode.InvalidToken, …)`，SDK 会转成 401；抛其他异常则返回 `500 server_error`。
  - **`expiresAt` 必须填**，否则一律 `401 invalid_token`（`verifyBearerToken` 源码中 “Token has no expiration time”）。
  - 不设 `expectedResource` 时不做 audience 比较。
  - 档位放在 `scopes` 里（例如 `read`/`draft`/`confirm`），也可以放进 `extra`。
- **未授权时的响应**：SDK 返回 `401`，响应头为 `WWW-Authenticate: Bearer error="invalid_token", error_description="…"`，只有配置了 `resourceMetadataUrl` 时才附带 `resource_metadata`；响应体是 OAuth 错误 JSON。`requiredScopes` 不满足时返回 `403 insufficient_scope`。
  来源：`bearerAuth.ts` 中的 `buildWwwAuthenticateHeader` / `bearerAuthChallengeResponse`。
- **规范**：授权对 MCP 实现是 **OPTIONAL**。HTTP 传输如果实现授权，**SHOULD** 遵循 OAuth 规范；无效或过期的令牌 **MUST** 返回 401；权限不足返回 403。
  来源：`https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization`（Protocol Requirements、Token Handling、Error Handling）。只用自有静态令牌、不提供 RFC 9728 元数据，属于“不完全遵循该 SHOULD”，这是有意的取舍。
- **对客户端的影响**：
  - SDK 自带的客户端：没有配置 `authProvider` 时，收到普通 401 会让 `connect()` 以 `SdkHttpError`（`ClientHttpAuthentication`）失败，而不会把服务器误判为旧版本。来源：`docs/protocol-versions.md`（“Understand the probe”）。
  - 配置了 `authProvider` 时，客户端会按 `resource_metadata` 走 OAuth 发现流程。我们不提供该元数据，所以客户端应直接在配置里写死 `Authorization` 头。
  - Claude Code、Codex、pi、omp 收到 401 时会不会尝试 OAuth 发现，以及失败后怎么提示：**未核实**，需要逐个客户端实测（PRD 已把这一项列为开工前的核实事项）。

## 5. 按令牌档位限制工具

- **规范**（2026-07-28 `server/tools`）：`tools/list` **MUST NOT** 因连接不同或其他请求的副作用而变化，但 **MAY** 随请求携带的授权变化，例如“只返回调用者已授权 scope 允许的工具”，因为凭据属于每个请求的输入。
  来源：`https://modelcontextprotocol.io/specification/2026-07-28/server/tools`（Capabilities 段后的说明）。
- **SDK**：
  - `docs/serving/authorization.md` 的 tip 写道，工厂能拿到 `ctx.authInfo`，“so it can register a different tool set per caller before any handler runs”。
  - 另一种做法是官方 `examples/scoped-tools`：全部注册，在 handler 里检查 `ctx.http?.authInfo?.scopes`，不满足时返回 `{ isError: true }`。
  - 第三种是 `scopeChallenge` / `requireScopes`：在调用前返回 HTTP `403 insufficient_scope`，这是给 OAuth step-up 用的，并且“Challenged primitives remain visible in their list operations”。
- **SDK 的缓存提示**：2026-07-28 版的 `tools/list` 默认带 `ttlMs: 0` 和 `cacheScope: 'private'`（`packages/server/src/server/server.ts` 中 `cacheHints` 的注释），所以按授权返回不同列表时，不会被共享缓存串用。
- **推荐**：在工厂里按档位**只注册**允许的工具。这样模型看不到用不了的工具，可以避免误调用和提示词浪费，规范也明确允许。写操作的 handler 里再复核一次 `ctx.http.authInfo.scopes`，作为纵深防御。不要用 `scopeChallenge`：它返回 403 会触发客户端的 OAuth step-up，而我们没有 OAuth。

## 6. 二进制附件

- **核心规范没有“上传”机制**。工具入参就是 JSON（`inputSchema` 为 JSON Schema 2020-12）。base64 只出现在**结果**里，即 `image`/`audio` 的 `data` 和资源的 `blob`。
  来源：`https://modelcontextprotocol.io/specification/2026-07-28/server/tools`（Image/Audio Content、Embedded Resources）；`.../server/resources`（Binary Content: `"blob": "base64-encoded-data"`）；SDK `docs/servers/tools.md`。
- **官方实验扩展** `experimental-ext-file-uploads`（File Uploads Working Group，**不属于规范，也未提 SEP**，会有破坏性变更）：
  - 工具 schema 用 `x-mcp-file` 标记文件参数，参数形状是 `{ id, mimeType, size, digest?, data?(base64) }`。
  - 小文件内联传 base64；服务端在能力里声明 `maxInlineBytes`（示例为 1 MiB），每个文件的上限由 `x-mcp-file.maxSize` 指定。
  - 大文件走带外上传：服务端返回上传目标，客户端上传后用相同参数重试。
  来源：`https://github.com/modelcontextprotocol/experimental-ext-file-uploads`（README、`specification/draft/file-uploads.md`）；规范仓库 `docs/extensions/overview.mdx` 的实验扩展列表。
- **大小限制**：
  - SDK 默认 `maxRequestBodySize` 为 4 MiB，`createMcpHandler` 和 `createMcpHonoApp` 都可以调；超过返回 `413`。来源：`packages/server/src/server/requestBody.ts`（`DEFAULT_MAX_REQUEST_BODY_SIZE`）、`createMcpHandler.ts`。
  - `McpServer` 的 `maxToolInputElements` 可以限制参数里的元素数（2.3.0 起）。来源：`packages/server/CHANGELOG.md` 2.3.0（#2926）。
  - base64 会膨胀约 4/3，请求体上限要按 `maxUploadBytes × 4/3` 再加余量设置。
- **推荐做法**：
  - `upload_attachment` 工具接收 `{ filename, mimeType, size, dataBase64, sha256? }`。服务端解码后校验实际字节数、MIME 类型（只允许图片和 PDF）和哈希，然后复用现有导入/附件服务的落盘逻辑；返回附件 ID，草稿工具再引用这个 ID。
  - 参数形状可以参考 file-uploads 扩展的 `FileInput`，以便将来迁移，但不要声明该扩展。
  - 大于几 MB 的文件建议让用户在网页端上传。
  - 客户端模型能否真的把本地截图、PDF 编码成 base64 参数，取决于具体客户端：**未核实**。

## 7. 规范当前版本与 Streamable HTTP 要求

- **当前规范版本：`2026-07-28`**。规范仓库 `docs/specification/` 下最新的正式目录就是它，此外还有 `draft`；SDK README 也写 “implementing the 2026-07-28 MCP spec”。上一版是 `2025-11-25`。
  来源：`https://modelcontextprotocol.io/specification/2026-07-28`；规范仓库（克隆于 2026-12-07，提交 `1df64b2`）。
- **`Origin` 校验**（2026-07-28 与 2025-11-25 措辞相同）：服务器 **MUST** 校验所有请求的 `Origin` 头以防 DNS rebinding；`Origin` 存在且非法时，**MUST** 返回 `403`，响应体 MAY 是不带 `id` 的 JSON-RPC 错误。本地运行时 SHOULD 只绑定 127.0.0.1；SHOULD 对所有连接做鉴权。
  来源：`.../2026-07-28/basic/transports/streamable-http`（Security & Endpoint）；`.../2025-11-25/basic/transports`。
  - SDK 的 `originValidationResponse` 会放行没有 `Origin` 头的请求（非浏览器客户端不受影响），白名单按主机名匹配、不看端口（`docs/serving/hono.md`）。
- **`MCP-Protocol-Version`**：
  - 2026-07-28：每个 POST **MUST** 带这个头，并且必须与请求体 `_meta` 里的 `io.modelcontextprotocol/protocolVersion` 一致，否则返回 `400` 和 `HeaderMismatch`（`-32020`）；版本不支持时返回 `400` 和 `UnsupportedProtocolVersionError`。另外还 **REQUIRED** `Mcp-Method` 和 `Mcp-Name` 两个头。服务器 MAY 把缺少该头的请求当作 `2025-03-26` 处理（为兼容 2025-06-18 之前的客户端）。
  - 2025-11-25：客户端在初始化之后的所有请求上 **MUST** 带这个头；服务器收不到时 SHOULD 假定是 `2025-03-26`；值非法或不支持时 **MUST** 返回 `400`。
  - 这些头的校验由 SDK 的 `createMcpHandler` 处理（源码读取 `mcp-protocol-version` 并实现 `-32020` 校验，见 `createMcpHandler.ts` 约第 464、830 行），业务侧不需要手写。
  来源：`streamable-http.mdx`（Request Metadata、Server Validation）；`2025-11-25/basic/transports.mdx`（Protocol Version Header）。

## 未核实 / 待实测

1. Claude Code、Codex、pi、omp 各自支持的协议版本（2025 版还是 2026-07-28），收到 401 时的行为，以及是否支持在配置里写死 `Authorization` 头。
2. 这些客户端能否让模型把本地文件编码成 base64 参数，以及单次参数的大小上限。
3. v1 下通过 `c.env.outgoing` 直接写响应、怎样告诉 Hono “响应已发出”（选 v2 后不需要）。
4. 上面的示例只依据官方示例改写，还没有在本仓库安装依赖并运行；`registerTool` 回调里 `ctx` 的确切类型以安装后的类型定义为准。
5. 在 `createMcpHandler` 前面接 Hono `bodyLimit`、不传 `parsedBody` 时，请求体会不会被读两次，没有逐行核对（示例里没有加 `bodyLimit`，只依赖 SDK 自己的 `maxRequestBodySize`）。

## 工具使用说明

- npm 元数据：`npm view …`（只读）。
- SDK 源码与文档：浅克隆 `modelcontextprotocol/typescript-sdk`（main，提交 `5ee54ee`，2026-11-18）到 `/tmp`，直接读文件；v1.x 分支用 `gh api` 读取。
- 规范：浅克隆 `modelcontextprotocol/modelcontextprotocol`（提交 `1df64b2`，2026-12-06），读 `docs/specification/2026-07-28` 和 `2025-11-25`；实验扩展用 `gh api` 读取。
- context7：`/modelcontextprotocol/typescript-sdk` 查询结果与克隆的源码一致；`/honojs/website` 用于确认 `c.req.raw` 与 `c.env.incoming`。
- 没有用 Exa：一手来源已经足够。CocoIndex MCP 连接失败（本次只读了本地两个已知文件，不受影响）。
- 文中引用的 SDK 文件路径都相对于 SDK 仓库根目录，在线地址为 `https://github.com/modelcontextprotocol/typescript-sdk/blob/main/<路径>`。

## 补充：v2 服务端对旧协议客户端的兼容（2026-12-07 主会话补查）

- SDK 把协议分为两代：`2024-10-07` 至 `2025-11-25` 统称 legacy（带 `initialize` 握手），`2026-07-28` 起为 modern。
- `createMcpHandler` 默认 `legacy: 'stateless'`：同一个入口按请求同时服务两代客户端，工厂函数能拿到当前请求的 `era`；传 `legacy: 'reject'` 才会拒绝旧协议。
- 结合 `mcp-client-connectivity.md` 第 7 条（pi 总是先发 `initialize`），四个客户端都能用默认设置连接，选 v2 不影响兼容。
- 来源：SDK 仓库 `docs/protocol-versions.md` 的「Serve both eras from one entry point」一节（main 分支，本次调研克隆在 `/tmp/mcpres-src/ts-main`）。
