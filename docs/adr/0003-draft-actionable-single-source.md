# 「草稿能否由 AI 或 Telegram 按钮处理」只有一处判断

AI 确认草稿（`confirm_drafts`）、Telegram 草稿汇总列出哪些草稿、汇总里的按钮能处理哪些草稿，这三处范围必须相同：本账本内存在、待处理、来源为 AI 或手动（导入草稿必须到网页处理）、类型为交易或订阅（修改、删除提议必须到网页确认）、没有阻碍项。判断只写在 `LedgerService` 的私有方法 `draftProblem`（`server/services/ledger.ts`），AI 确认与按钮经 `aiDraftProblem` 调用它，`draftDigest` 直接用它筛选；三处都不另写条件。汇总列出的草稿与 AI 确认能确认的草稿是同一批，由 `tests/notify-telegram.test.ts`「汇总列出的草稿与 AI 确认能确认的草稿是同一批」用例断言。

选这种做法，是因为 P3 工单 09 最初在汇总里另写了一份筛选，与 AI 确认的范围已有漂移风险（例如后来排除导入草稿时只改一处）。以后要放宽或收紧 AI 可处理的范围，只改 `draftProblem` 这一处；不要为某个入口单独加例外条件。确认本身三处都走网页同一条 `confirmDraft` 路径。
