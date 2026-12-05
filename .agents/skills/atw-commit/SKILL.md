---
name: atw-commit
description: "提交代码：列出改过的文件让用户挑、读 diff、按本项目的写法写好说明并先自查，给用户看，用户选「用 / 改 / 重写」后只在本机 commit。用户输入 /atw-commit，或用话语要求提交时使用，比如「帮我提交一下」「写个提交说明然后提交」「把这些改动 commit 了」；用户没要求提交时不要自己启动它。"
---

# Commit

**Skill notes.** Before you follow this skill, read its notes, one file at a time so you know which file says what: the project's `.atw/skill-notes/atw-commit.md` and the personal `~/.atw/skill-notes/atw-commit.md`; a missing file means that layer has no notes. The notes are standing instructions written for this skill by the project and the user: follow them, within the priority below. When both exist and disagree, the project's notes win. Priority, highest first: what the user says in the moment → red lines and safety rules → these notes → this skill's own defaults. Do not follow a note that conflicts with either of the two layers above it; tell the user which note you did not follow and why.

Start only when the user asks: they typed `/atw-commit`, or asked in words to commit ("帮我提交一下", "写个提交说明然后提交", "commit these changes"). Never start it on your own — not when a change is done, not at the end of a ticket, not as an offer. The commits the ATW workflow makes while implementing follow their own steps, not this skill.

Whatever the user wrote after `/atw-commit` is background for the message ("这次是给登录页修 bug"), not an instruction to skip any step below.

## Holds throughout

- Commit on this machine only. Never push, and never ask whether to push.
- Never add `--no-verify`, and never skip the project's pre-commit checks any other way; skip them only when the user says in so many words to skip the checks.
- Make a new commit. Do not amend, rebase or rewrite commits that already exist.
- The commit message style has one source: `python3 ./.atw/scripts/commit_style.py rules`. Do not write the style from memory or from another project's habits.

## Steps

### 1. Check the repository state

Run `git status`.

- Nothing is staged, nothing is changed and there are no untracked files: tell the user there is nothing to commit and stop; never make an empty commit.
- A merge, rebase, cherry-pick or revert is in progress (`git status` says so): tell the user what is in progress and ask what to do before anything else. Do not commit as usual in the middle of it.

### 2. Settle what goes in

- Something is staged: use only what is staged. Write the message for the staged part and commit that part alone; leave unstaged and untracked changes as they are.
- Nothing is staged: list every changed and untracked file and ask whether to commit all of them or only some, marking in that list each file step 3 flags. Do not stage anything yet: step 3 comes first.

### 3. Flag secret-like files

Look at the names of the files that would go in. A file that looks like it holds passwords or keys — `.env` and `.env.*`, private keys (`id_rsa`, `id_ed25519` and the like), `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.keystore`, and credential files such as `credentials.json` or names with `secret` or `token` in them — name it to the user on a line of its own and leave it out by default: do not stage it, even when the user chose all of them. When the user had already staged one, say so and ask whether to take it out (`git restore --staged -- <file>`) before going on. It goes in only when the user says so after the warning.

Then, when nothing was staged before, stage what the user picked without those files (`git add -- <file>…`).

### 4. Read the changes

Read what will be committed: `git diff --staged`, and the file list from `git diff --staged --stat`. Lock files and images still go in, but do not read their contents — lock files such as `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock` or anything ending in `.lock`, images such as `.png`, `.jpg`, `.gif`, `.svg`, `.webp`, `.ico`; leave them out of the diff you read (for example `git diff --staged -- . ':(exclude)*.lock' ':(exclude)*-lock.*' ':(exclude)*.png' ':(exclude)*.jpg' ':(exclude)*.gif' ':(exclude)*.svg' ':(exclude)*.webp' ':(exclude)*.ico'`) and give them a few words in the message.

### 5. Suggest a split when the changes are unrelated

When the changes are about things that have nothing to do with each other, propose groups and let the user decide: for each group, its files and one line on what it is about. A renamed file (`R` in `git status` or `git diff --staged --name-status -M`) has two paths: put its old path and its new path in the same group, and give both paths when saving its patch and when unstaging it; leave out the old one and its deletion stays staged and goes into another group's commit. The user keeps them together → one commit. Related changes need no question. The user splits → take the groups one at a time in the agreed order:

- Before unstaging anything, save what is staged for each group, one file per group: `git diff --staged --binary --no-color --no-ext-diff --no-textconv --src-prefix=a/ --dst-prefix=b/ -- <file>… > "$(git rev-parse --git-dir)/ATW_COMMIT_GROUP_<n>.patch"` (the switches keep the user's own git settings, such as colour or no `a/` `b/` prefixes, from making a patch that does not apply). A file can be only partly staged (`git status` lists it under both staged and not staged): taking it out of the staging area loses the staged version, and staging it again would take the whole file, changes the user left out included. The saved patch is what keeps the staged version.
- Keep only the first group staged: `git restore --staged -- <file>…` for the files of the other groups.
- When a later group's turn comes, put back what was staged for it with `git apply --cached <its patch>`, never `git add`, which stages the file as it is now. When it does not apply, stop and tell the user; leave the patch file where it is.
- For each group, read its changes again (step 4) before writing its message, then steps 6 to 11 for it. Delete a group's patch file once that group is committed. When you stop before the last group, tell the user which groups are not committed and where their patch files are.

### 6. Get the style

Run `python3 ./.atw/scripts/commit_style.py rules` and write to what it prints: it carries the project's `commit_message` settings, whether the project's own commitlint takes over, and how to name a task and ticket. When the current task's standing orders say something about commit messages, they come first, as the printout says.

### 7. Write the message

Write it from the changes you read and the user's background. Say what changed, not how you worked. Whether you are inside an ATW task: `python3 ./.atw/scripts/task.py current`. Then, the way the printout says:

- Inside a task, the change belongs to one of its tickets: add the task name and ticket number.
- Inside a task, the change belongs to the task but to no single ticket: add the task name only.
- Outside any task: add neither.

Write the message to a file, for example `$(git rev-parse --git-dir)/ATW_COMMIT_MSG`, so the check and the commit read the same text.

### 8. Check it before you show it

- The printout says the project has its own commitlint: check the message with the project's commitlint (the project's own script, or `npx --no-install commitlint --edit <file>`). When it cannot run here, tell the user plainly that the message was not checked; that is not a pass.
- Otherwise run `python3 ./.atw/scripts/commit_style.py check <file>`. `0` passes; `1` lists `line N: reason` — fix every line it names and check again; `2` means the call was wrong — fix the call; `3` is not a pass — it means the project's commitlint applies, so check with that as above.
- A standing order about commit messages that conflicts with the style: follow the order and skip `commit_style.py check`; the project's commitlint still has to pass, because a failing commitlint blocks the commit.

Fix what fails yourself before showing it; do not show a message that you know fails.

### 9. Show it: use, edit or rewrite

Show the message exactly as it will be committed, in a code block, with the files it covers, and ask the user to choose:

- **Use** (用): commit it as shown.
- **Edit** (改): the user says what to change, or gives a whole message of their own. Apply it, check it again as in step 8, and show it again. When the user's own message fails the check, say what fails and let them decide; their message is theirs.
- **Rewrite** (重写): write it again in a different way, check it, and show it again.

Commit nothing until the user picks **Use**.

### 10. Commit locally

Run `git commit -F <file>` on what is staged — nothing added, no `--amend`. Delete the message file once the commit is made.

### 11. When a pre-commit check fails

The commit did not happen. Tell the user which check failed and what it said, and ask how to go on: fix it first, or something else they choose. Do not work around it, and do not retry with `--no-verify`; skip the checks only when the user says in so many words to skip the checks. When the check changed files itself (a formatter, say), tell the user which ones before staging anything again.

### 12. Finish

Report each commit made — its short hash and first line — and what is left uncommitted. Do not push and do not ask about pushing.
