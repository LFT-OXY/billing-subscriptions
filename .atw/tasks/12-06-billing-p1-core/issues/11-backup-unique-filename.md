# 11 — 备份文件名不重复

**What to build:** 每次备份的文件名唯一（时间戳加随机后缀或记录 id），同一秒内多次备份不会互相覆盖；清理旧备份只删属于旧记录的文件。

来源：跨模型复查第 2 组「值得考虑 2」（报告：`cross-model-review/2026-12-06-024901.md`）。证据：`server/services/backup.ts:31-35` 文件名只精确到秒。

**Blocked by:** None
**Status:** ready-for-agent
**Impl:** ready

## Acceptance

- [ ] 保留份数为 1 时，同一时刻连续备份两次，结束后 `backups/` 里正好有 1 个文件，且它对应最新的那条记录（定时任务测试）
- [ ] 现有「超出保留份数时删除最旧的」测试仍通过
