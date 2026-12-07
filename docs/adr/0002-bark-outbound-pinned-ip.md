# Bark 出站请求锁定到检查过的 IP

Bark 服务器地址由用户填写，服务端会向它发请求，所以默认拒绝内网、回环、链路本地等地址（主机名解析后按 IP 判断，保存时和发送前各查一次）。只做检查还不够：检查时解析一次、`fetch` 连接时再解析一次，攻击者控制的 DNS 可以在两次解析之间把地址换成内网（DNS 重绑定）。所以发送时改用 `pinnedFetch`（`server/services/notify-bark.ts`）：基于 `node:http(s)`，把 `lookup` 换成直接返回这次检查通过的 IP，连接时不再解析；Host、TLS SNI 与证书校验仍按原主机名；`agent: false` 不复用连接池，因为连接池按主机名复用，会绕过这次的检查。

Bark 出站单独走可注入的 `barkFetch`（默认 `pinnedFetch`），不和其他出站共用 `fetchImpl`，避免测试替身或回退路径绕过锁定。管理员打开全站开关「允许内网 Bark 服务器」后不做检查，也不锁定地址，照常解析连接。

## Considered Options

- 改用 `undici` 的自定义连接器锁定 IP：要新增依赖，放弃；`node:http(s)` 的 `lookup` 已能做到同样效果。
- 只检查不锁定：留有重绑定间隙，放弃（P3 工单 07 曾作为剩余风险记录，工单 11 封住）。

## Consequences

- 证书按原主机名校验依赖 Node 的默认行为，目前没有测试覆盖。
