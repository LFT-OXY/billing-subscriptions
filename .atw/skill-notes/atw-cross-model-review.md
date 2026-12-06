# atw-cross-model-review 项目备注

- 本项目的任务直接在 main 上做（见 `.atw/spec/guides/project-workflow.md`）。`prepare` 返回 `onBase: true` 且没有文件时，不要就此结束：从决定日志的「开跑」行或 `git log` 找出任务第一张工单之前的那个提交，在确认复查范围时告诉用户这个起点，用户同意后作为 `--since` 传入。
