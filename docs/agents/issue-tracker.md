# Issue tracker: ATW task directory (local only)

This repo tracks work in the ATW task system. All issues — the spec and the implementation tickets for the task you are working on — live as markdown files in the current ATW task directory. There is no remote mirror: the task directory is the **sole authority**, and nothing is synced anywhere.

## Resolving the current task directory

Every path below is relative to the active task. Resolve it first:

```bash
TASK=$(python3 .atw/scripts/task.py current)
```

Bare `current` prints the repo-relative task directory. It **exits non-zero when there is no active task** — when that happens, stop and ask the user to create or start one. Do not fall back to `.scratch/`.

## Conventions

- **Spec**: `$TASK/prd.md`. Write the whole file; the skeleton `task.py create` wrote is meant to be overwritten. ATW treats the file as opaque text and parses nothing inside it.
- **Implementation tickets**: one file per ticket at `$TASK/issues/<NN>-<slug>.md`, numbered from `01` in dependency order.
- **Research notes**: `$TASK/research/<topic>.md`, one file per topic.
- **Triage state**: not used on tickets in the task directory — see the `Status:` note below.
- Comments and conversation history append to the bottom of the ticket file under a `## Comments` heading.

## Ticket file fields

On top of the standard ticket template, tickets here carry one extra line:

```markdown
# 01 — Ticket title

**What to build:** the end-to-end behaviour this ticket makes work.

**Blocked by:** None
**Status:** ready-for-agent
**Impl:** ready
```

| Field | Vocabulary | Who writes it |
|---|---|---|
| `Status:` | triage roles (see `triage-labels.md`) | The slicer, when it writes the ticket. Default `ready-for-agent`: these tickets are ones you sliced yourself, so they never go through triage. Set `ready-for-human` on a ticket a person must do — it needs an external account, a manual test pass, or a design or legal decision. Neither `/atw-implement-spec` nor `/atw-implement-all` dispatches such a ticket: both list it apart and stop when only those are left; `/atw-implement` confirms with the user before touching code — they do it themselves, or explicitly authorize the AI. `tickets.py frontier --agent-only` reads this field and lists `ready-for-human` tickets apart from the workable ones; a ticket without the line counts as `ready-for-agent`. `claim`, `done` and `summary` do not read it, so a human ticket the user finished is closed like any other. Two `tickets.py` commands also write it: `skip` sets `ready-for-human` on a ticket an unattended run gives up on, and `handback` sets it back to `ready-for-agent` once the user has decided. |
| `Impl:` | `ready` / `doing` / `done` | `tickets.py`. This is the field the workflow actually routes on, and the only field the parser requires. |

The ticket template `tickets.py` writes also carries an empty `**Issue:**` line. It is meaningless in this variant — nothing fills it in — and `tickets.py` never reads it. Leave it or delete it; neither breaks anything.

`Status:` and `Impl:` are deliberately separate. `Status:` answers "is this ticket clear enough, and who should pick it up"; `Impl:` answers "how far along is it". Folding implementation progress into `Status:` puts three unrelated vocabularies in one slot.

## When a skill says "publish to the issue tracker"

| Artifact | Destination |
|---|---|
| A spec | `$TASK/prd.md` |
| Implementation tickets | `$TASK/issues/<NN>-<slug>.md` |

The files **are** the tracker — there is no sync step and no remote to publish to.

Do not apply a triage label when publishing here; these artifacts don't enter the triage queue.

## When a skill says "fetch the relevant ticket"

- A number like `01` or a filename → read `$TASK/issues/<NN>-*.md`.
- No reference given → `python3 .atw/scripts/tickets.py frontier` and take the ticket currently at `Impl: doing`, or the first frontier ticket if none is claimed.

## Ticket operations

```bash
python3 .atw/scripts/tickets.py list        # all tickets + Impl state
python3 .atw/scripts/tickets.py frontier    # Impl: ready with all blockers done
python3 .atw/scripts/tickets.py frontier --agent-only  # the same, minus Status: ready-for-human tickets, listed apart
python3 .atw/scripts/tickets.py claim <NN>  # → Impl: doing
python3 .atw/scripts/tickets.py done <NN>   # → Impl: done
python3 .atw/scripts/tickets.py done <NN> --unreviewed  # → Impl: done, and the ticket joins the task's unreviewed record (`/atw-implement-all` under a whole-task review only)
python3 .atw/scripts/tickets.py reviewed  # the whole-task review is done: clears the unreviewed record and the whole-task base
python3 .atw/scripts/tickets.py summary   # one line of counts; ends with the tickets not reviewed yet (`还没审`) and the whole-task base (`整任务起点`)
python3 .atw/scripts/tickets.py claim <NN> --parallel  # → Impl: doing, alongside others (`/atw-implement-spec` only)
python3 .atw/scripts/tickets.py revert <NN>  # revert commits since the claim; task directory kept as it was
python3 .atw/scripts/tickets.py revert <NN> --with-uncommitted  # serial only: first record uncommitted changes outside the task directory as commits, then revert them too
python3 .atw/scripts/tickets.py revert <NN> --merge <sha>  # parallel batch: revert that merge (first parent)
python3 .atw/scripts/tickets.py skip <NN> --reason <why> --log-time <time>  # → Impl: ready, Status: ready-for-human, reason under ## Comments
python3 .atw/scripts/tickets.py handback <NN> --decision <text>  # → Status: ready-for-agent, decision under ## Comments
```

`claim` refuses tickets that aren't on the frontier, and the parser rejects blocker references that don't exist or form a cycle. `claim` also records `implementation_base_sha` and writes the ticket's path into `$TASK/check.jsonl`, which is what review sub-agents read to know which ticket is live; `done` withdraws that line.

**Tickets run one at a time by default.** `claim` hard-rejects a second ticket while another is at `Impl: doing`, but that check is read-then-write — it is serial execution, not an atomic exclusive claim. Don't run two implementers against one task directory by hand.

**The one parallel path is `/atw-implement-spec`.** Its orchestrator claims with `--parallel`, which lets several tickets sit at `Impl: doing`, records `implementation_base_sha` once for the whole run, and writes no current-ticket line into `$TASK/check.jsonl` — there is no single live ticket. Only the orchestrator writes ticket state; each implementer works in its own worktree.

`/atw-implement-all` is not a second parallel path: its orchestrator claims with plain `claim <NN>`, one ticket at `Impl: doing` at a time, so the current-ticket line and `implementation_base_sha` are recorded per ticket exactly as on the per-ticket path. It too is the only writer of ticket state; its implementers work in place on the current branch.

**A whole-task review keeps two records on the task.** By default `/atw-implement-all` reviews the whole task once, after every ticket is done; with `--review-each` it reviews each ticket before closing it. What the whole-task review needs is kept in `$TASK/task.json` → `meta`, so a new conversation loses neither record, and only `tickets.py` writes them, save the one fix by hand that a refused `done <NN> --unreviewed` points to — `task.py set-meta <task-dir> whole_task_base_sha <commit>`:

- `whole_task_base_sha` — the whole-task base, the commit that review compares from. A serial `claim` records it when the task has none or the unreviewed record is empty — every earlier ticket reviewed, or its review given up by the user — and leaves it alone while that record lists a ticket; a `--parallel` claim does not record it. `done <NN> --unreviewed` on a task that has none fills it from the ticket's own `implementation_base_sha`, saying which commit, and refuses to close the ticket when that is missing too.
- `unreviewed_tickets` — the unreviewed record, the tickets closed with a review still owed. `done <NN> --unreviewed` adds the ticket; the plain `done <NN>` leaves the record alone, and is how every other ticket is closed — one reviewed before it was closed, and one the user ran with `/atw-implement --no-review`, whose review they gave up.

`summary` prints both; `-` means none. While the unreviewed record is not empty, `task.py set-status <task-dir> accept` refuses, and the user runs `/atw-implement-all`, which then does only the whole-task review. `reviewed` marks that review done: it clears both records, and it is accepted only when every ticket is `done`.

## Wayfinding operations

Used by `atw-map`. A map is a **discover-phase** artifact and lives in the task directory alongside everything else.

- **Map**: `$TASK/map.md` — the Notes / Decisions-so-far / Fog body.
- **Child ticket**: `$TASK/map-issues/NN-<slug>.md`, numbered from `01`, with the question in the body. A `Type:` line records the ticket type (`research`/`prototype`/`interview`/`task`); a `Status:` line records `claimed`/`resolved`.
- **Blocking**: a `Blocked by: NN, NN` line near the top. A ticket is unblocked when every file it lists is `resolved`.
- **Frontier**: scan `$TASK/map-issues/` for files that are open, unblocked, and unclaimed; first by number wins.
- **Claim**: set `Status: claimed` and save before any work.
- **Resolve**: append the answer under an `## Answer` heading, set `Status: resolved`, then append a context pointer to Decisions-so-far in `map.md`.

Decision tickets live in `map-issues/`, **not** `issues/`. They are questions whose resolution is a decision; `issues/` holds slices of a build to execute. They use different state vocabularies (`claimed`/`resolved` vs `Impl:`), and `tickets.py` only reads `issues/`. Mixing them makes the frontier calculation wrong in both directions.

## What is *not* tracked here

These stay at the repo root, unchanged:

```text
docs/adr/          architecture decisions          atw-domain-modeling
GLOSSARY.md        domain glossary                 atw-domain-modeling
.out-of-scope/     rejected-concept records        atw-triage
.atw/spec/         layered coding standards        ATW's own spec flow
```

They outlive any single task, so they don't belong in a directory that gets archived.

## Re-enabling the GitHub mirror

The mirror machinery ships with ATW, switched off. `.atw/scripts/github_sync.py` works; nothing calls it. Turning the mirror on means wiring it yourself in two places — there is no commented-out block to uncomment, so check your work against the commands given here.

1. **`.atw/config.yaml`** — add a `hooks:` block. The file ships with a commented example that shows the shape but no sync wiring:

   ```yaml
   hooks:
     after_create:
       - "python3 .atw/scripts/github_sync.py create"
     after_archive:
       - "python3 .atw/scripts/github_sync.py archive"
   ```

   `task.py` sets `TASK_JSON_PATH` for you on the hook path, so these two need no environment prefix. Verify with `grep -n -A 6 "^hooks:" .atw/config.yaml` — you should see your two entries with no leading `#`.

2. **`.atw/workflow.md`** — add the sync steps as phase completion conditions: `github_sync.py sync-spec` when the spec is written, `github_sync.py sync-tickets` when the tickets are sliced. Both are explicit commands, not hooks — ATW fires lifecycle hooks only on task create / start / finish / archive, and **there is no event for "a file was written"**. They take the `TASK_JSON_PATH=$TASK/task.json` prefix, because nothing sets it for you outside the hook path.

3. **Replace this file** with the "ATW task directory + GitHub" variant, which documents the sync steps and the `**Issue:**` ticket field the sync fills in. The seed template ships inside the `atw-init-repo` skill folder as `references/issue-tracker-atw.md`; locate it with:

   ```bash
   find -L . -name "issue-tracker-atw.md" -not -path "./.git/*"
   ```

   The `-L` matters: skill folders are often symlinked between `.claude/skills/` and `.agents/skills/`, and a bare `find` walks past symlinked directories without descending into them, so it reports only one of the two paths.

Historic tasks need no back-fill — from then on, `create` assigns each new task a fresh remote issue.

## Why this variant exists

Choosing the ATW task directory as the tracker does not have to mean choosing GitHub. This file covers the case where the task directory is all there is: a repo with no remote, a private/solo project, or a team that keeps planning artifacts out of the issue tracker on purpose.

Nothing here is a degraded version of the mirrored variant — the task directory was already the authority in that one too. The only thing removed is the outbound copy.
