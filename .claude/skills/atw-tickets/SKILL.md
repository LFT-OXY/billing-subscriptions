---
name: atw-tickets
description: "将计划、规格说明或当前对话拆分为一组“追踪子工单”，每个子工单都声明其阻塞边，并发布到已配置的跟踪系统中——这些边可以是本地每个子工单对应文件中的文本，也可以是真实跟踪系统上的原生阻塞链接。用户要把计划或规格拆成一张张工单、标清先后时使用。"
disable-model-invocation: true
---

# ATW Tickets

**Skill notes.** Before you follow this skill, read its notes, one file at a time so you know which file says what: the project's `.atw/skill-notes/atw-tickets.md` and the personal `~/.atw/skill-notes/atw-tickets.md`; a missing file means that layer has no notes. The notes are standing instructions written for this skill by the project and the user: follow them, within the priority below. When both exist and disagree, the project's notes win. Priority, highest first: what the user says in the moment → red lines and safety rules → these notes → this skill's own defaults. Do not follow a note that conflicts with either of the two layers above it; tell the user which note you did not follow and why.

Break a plan, spec, or conversation into a set of **tickets** — tracer-bullet vertical slices, each declaring the tickets that **block** it.

The issue tracker and triage label vocabulary should have been provided to you. If not, tell the user to run `/atw-init-repo`, which writes both.

## Process

### 1. Gather context

Work from whatever is already in the conversation context. If the user passes a reference (a spec path, an issue number or URL) as an argument, fetch it and read its full body and comments.

#### A task that adds a page

When the work changes what a user sees, judge whether the task adds a page — the same test as step 1.1 of `.atw/workflow.md` and the section 「新增页面还是小改动」 of `/atw-prototype`'s `ui.md`:

- **Counts as adding a page**: once the task is done, the user can open a page or screen that did not exist before (it has its own address, route or navigation entry; in an app or a mini program, it is a new screen); or an existing page is redesigned as a whole, its layout and structure redone.
- **Counts as a small change**: only adding, changing or removing things within an existing page, the page's overall layout unchanged. For example, adding a button, field, table column, dialog, card or section, or changing copy, colours or spacing.
- **Unsure**: treat it as adding a page, and ask once.

A small change gets no stop and no prototype offer, and is cut as before — except that a page it touches that has a row in the `视觉基线 (visual baseline)` table of `ui-direction.md` (designs the user gave, or a prototype the user asked for) still gets its UI acceptance criteria pointed at that row, as "With a prototype or designs" at the end of step 3 says.

For a task that adds a page, read the design brief `ui-direction.md` in the task directory and look for these three — the same three as step 1.1 of `.atw/workflow.md`:

1. a `原型页面 (prototype page)` row in its `视觉基线 (visual baseline)` table;
2. designs the user supplied themselves: `效果图 (mock)` rows of that table whose page-source cell says `用户提供` (supplied by the user);
3. a record that the user said no to a prototype, with its date and the user's own words.

- **Any one of the three**: do not stop, and add no "Settle the direction and prototype" ticket. Draft the tickets as step 3 says, with "With a prototype or designs" at its end for every page that has a row in the table.

- **None of the three** — a table holding only mocks you made or sketches, an empty table, or no `ui-direction.md` at all: before you draft any ticket, stop and tell the user what is missing — when `ui-direction.md` already holds a direction, that the direction is settled but the prototype has not been built; otherwise, that neither the direction nor the prototype is settled. Recommend going back to settle it first ("Prototype before leaving discover" in step 1.1 of `.atw/workflow.md`), then go by the user's answer:

  - **Go back first**: draft no tickets; the user decides which step to go back to.

  - **No prototype**: right then, record the decision with the date and the user's own words in `{TASK_DIR}/ui-direction.md`, as step 1.1 records a no; then draft the tickets as step 3 says, with no "Settle the direction and prototype" ticket.

  - **Go on without settling it**: only then make **Settle the direction and prototype** the first ticket: mark it `ready-for-human` (step 5), and have it block every UI ticket. It is done when the direction is written into `ui-direction.md`, the user has seen the prototype and nodded, the visual baseline is saved, the styles are written into the project's design spec, and every UI ticket's UI acceptance criteria point at their rows of the visual-baseline table. When the direction is already settled, the ticket is the prototype alone: what is already met counts as met.

### 2. Explore the codebase (optional)

If you have not already explored the codebase, do so to understand the current state of the code. Ticket titles and descriptions should use the project's domain glossary vocabulary, and respect ADRs in the area you're touching.

Look for opportunities to prefactor the code to make the implementation easier. "Make the change easy, then make the easy change."

### 3. Draft vertical slices

Break the work into **tracer bullet** tickets.

<vertical-slice-rules>

- Each slice cuts a narrow but COMPLETE path through every layer (schema, API, UI, tests) — vertical, NOT a horizontal slice of one layer
- A completed slice is demoable or verifiable on its own
- Each slice is sized to fit in a single fresh context window
- Any prefactoring should be done first

</vertical-slice-rules>

Give each ticket its **blocking edges** — the other tickets that must complete before it can start. A ticket with no blockers can start immediately.

**Wide refactors are the exception to vertical slicing.** A **wide refactor** is one mechanical change — rename a column, retype a shared symbol — whose **blast radius** fans across the whole codebase, so a single edit breaks thousands of call sites at once and no vertical slice can land green. Don't force it into a tracer bullet; sequence it as **expand–contract**. First expand: add the new form beside the old so nothing breaks. Then migrate the call sites over in batches sized by blast radius (per package, per directory), each batch its own ticket blocked by the expand, keeping CI green batch to batch because the old form still exists. Finally contract: delete the old form once no caller remains, in a ticket blocked by every migrate batch. When even the batches can't stay green alone, keep the sequence but let them share an integration branch that all block a final integrate-and-verify ticket — green is promised only there.

**UI work stays inside the vertical slices.** Don't split "build the UI" into its own ticket — that is a horizontal slice. Instead, every ticket that changes what a user sees carries UI acceptance criteria next to its behavioural ones: which screen, which state, which viewport, checked against the spec's UI and Design section — and against the page's row of the visual-baseline table when it has one, as "With a prototype or designs" below says. Two exceptions, both sequenced like prefactoring and integration — optional, except that the design-foundation ticket is the default for a task that adds a page with a prototype or designs:

- A **design-foundation** ticket first, when several slices need the same new design tokens or shared components — and, for a task that adds a page with a prototype or designs, by default (see "With a prototype or designs" below). Every UI ticket that uses them is blocked by it.
- A **visual pass** ticket last, only for multi-screen work: one consistency review across all the screens the slices produced, blocked by every UI ticket. It fixes drift between screens; it does not redesign them.

One more exception, explicit and narrow: the **Settle the direction and prototype** ticket of "A task that adds a page" in step 1 — a ticket a person must do, made only when step 1 stopped you and the user chose to go on without settling it.

#### With a prototype or designs

This section goes by the `视觉基线 (visual baseline)` table of the task's `ui-direction.md`, page by page, whether or not step 1 stopped you:

- **The design-foundation ticket is the default first ticket** of a task that adds a page when the table lists `原型页面 (prototype page)` or `效果图 (mock)` rows. It builds the design tokens and shared components of the project's design spec (the `design-system.md` in the UI layer of `.atw/spec/`) and of the prototype or designs into the real code, and every UI ticket that uses them is blocked by it. Leave it out only when the prototype or designs bring in no new design token and no new shared component; then, when you show the breakdown in step 4, say in one sentence why there is none. When there is a "Settle the direction and prototype" ticket, that one comes first and blocks the design-foundation ticket too.
- **Every UI acceptance criterion for a page with a row in the table names that row.** When the row is a prototype page or a mock — the user's designs or a mock you made — the criterion also calls for a comparison image: the four-panel image `/atw-ui` makes with its screenshot tool's compare, as its step 3 says. When the row is a `草图 (sketch)`, it names the row and calls for no comparison image. A page with no row in the table has no baseline: write its UI acceptance criteria as before, with neither a row nor a comparison image. This holds for a small change too.
- Write the row into the UI line of the ticket template, as the template shows.

### 4. Quiz the user

Present the proposed breakdown as a numbered list. For each ticket, show:

- **Title**: short descriptive name
- **Blocked by**: which other tickets (if any) must complete first
- **What it delivers**: the end-to-end behaviour this ticket makes work

When a row of the visual-baseline table is marked `用户还没看过` (the user has not seen it yet), remind the user in one sentence, before the list, to look at the prototype first. When a task that adds a page has a prototype or designs but no design-foundation ticket, say in one sentence why (step 3, "With a prototype or designs").

Ask the user:

- Does the granularity feel right? (too coarse / too fine)
- Are the blocking edges correct — does each ticket only depend on tickets that genuinely gate it?
- Should any tickets be merged or split further?

Iterate until the user approves the breakdown.

### 5. Publish the tickets to the configured tracker

Publish the approved tickets. **How** depends on the tracker this repo uses — the tickets are the same either way, only the shape of the blocking edges changes:

- **File-based trackers** → consult the tracker doc's "When a skill says publish to the issue tracker" section for the directory and naming convention; write one file per ticket, numbered from `01` in dependency order (blockers first). Each file's "Blocked by" lists the numbers/titles it depends on — always written in the file, even where a mirror also draws native edges on a remote tracker, because tooling reads the line. Use the per-ticket file template below — one ticket per file, never a single combined file. **If the tracker doc defines extra ticket fields, add them on top of the template.**
- **A real issue tracker (GitHub, Linear, …)** → publish one issue per ticket in dependency order (blockers first) so each ticket's blocking edges can reference real identifiers. Use the platform's native blocking relationship where it has one; otherwise set each ticket's "Blocked by" to the blocking issues. If the source was an existing issue, make each ticket its sub-issue (tracker doc's operation). Apply the `ready-for-agent` triage label unless instructed otherwise — the tickets are agent-grabbable by construction.

Mark a ticket a person must do — it needs an external account, a manual test pass, or a design or legal decision — as `ready-for-human` instead (the tracker doc's `Status:` line, or the triage label): `/atw-implement-all` will not dispatch it, and `/atw-implement` asks the user before doing it in their place.

Work the **frontier**: any ticket whose blockers are all done. For a purely linear chain that means top to bottom.

Do NOT close or modify any parent issue.

<local-ticket-template>

# <NN> — <Ticket title>

**What to build:** the end-to-end behaviour this ticket makes work, from the user's perspective — not a layer-by-layer implementation list.

**Impl:** ready

**Blocked by:** the numbers/titles of the tickets that gate this one, or "None — can start immediately".

- [ ] Acceptance criterion 1
- [ ] Acceptance criterion 2
- [ ] UI: <screen> / <state> / <viewport> — <what a screenshot must show> (only for tickets that change what a user sees). For a page with a row in the visual-baseline table, append " — against <its row>", and for a prototype-page or mock row also ", with a comparison image"; a page with no row gets neither.

</local-ticket-template>

<issue-template>

## Parent

A reference to the parent issue on the tracker (if the source was an existing issue, otherwise omit this section).

## What to build

The end-to-end behaviour this ticket makes work, from the user's perspective — not layer-by-layer implementation.

## Acceptance criteria

- [ ] Criterion 1
- [ ] Criterion 2

## Blocked by

- A reference to each blocking ticket, or "None — can start immediately". Omit this section when blockers were set as native edges.

</issue-template>

In either form, avoid specific file paths or code snippets — they go stale fast. Exception: if a prototype produced a snippet that encodes a decision more precisely than prose can (state machine, reducer, schema, type shape), inline it and note briefly that it came from a prototype. Trim to the decision-rich parts — not a working demo, just the important bits.
