---
name: atw-spec
description: "将当前的讨论内容整理成一份需求规格说明书，并发布到项目问题跟踪系统中——无需进行访谈，只需对已讨论的内容进行总结即可。讨论得差不多、用户要把聊过的内容整理成规格说明书时使用。"
disable-model-invocation: true
---

**Skill notes.** Before you follow this skill, read its notes, one file at a time so you know which file says what: the project's `.atw/skill-notes/atw-spec.md` and the personal `~/.atw/skill-notes/atw-spec.md`; a missing file means that layer has no notes. The notes are standing instructions written for this skill by the project and the user: follow them, within the priority below. When both exist and disagree, the project's notes win. Priority, highest first: what the user says in the moment → red lines and safety rules → these notes → this skill's own defaults. Do not follow a note that conflicts with either of the two layers above it; tell the user which note you did not follow and why.

This skill takes the current conversation context and codebase understanding and produces a spec. Do NOT interview the user — just synthesize what you already know.

The issue tracker and triage label vocabulary should have been provided to you. If not, tell the user to run `/atw-init-repo`, which writes both.

## Process

1. Explore the repo to understand the current state of the codebase, if you haven't already. Use the project's domain glossary vocabulary throughout the spec, and respect any ADRs in the area you're touching.

2. Sketch out the seams at which you're going to test the feature. Existing seams should be preferred to new ones. Use the highest seam possible. If new seams are needed, propose them at the highest point you can. The fewer seams across the codebase, the better - the ideal number is one.

Check with the user that these seams match their expectations.

3. When the work changes what a user sees, first judge whether the task adds a page — the same test as step 1.1 of `.atw/workflow.md` and the section 「新增页面还是小改动」 of `/atw-prototype`'s `ui.md`:

- **Counts as adding a page**: once the task is done, the user can open a page or screen that did not exist before (it has its own address, route or navigation entry; in an app or a mini program, it is a new screen); or an existing page is redesigned as a whole, its layout and structure redone.
- **Counts as a small change**: only adding, changing or removing things within an existing page, the page's overall layout unchanged. For example, adding a button, field, table column, dialog, card or section, or changing copy, colours or spacing.
- **Unsure**: treat it as adding a page, and ask once.

A small change goes straight on to step 4, its UI and Design section written as the template says. For a task that adds a page, the UI and Design section must record one of these three, as the task directory has it:

- **A prototype was built** — `原型页面 (prototype page)` rows in the `视觉基线 (visual baseline)` table of the design brief `ui-direction.md`: summarise the design brief, point to it, and list the pages that have a prototype; for rows marked `用户还没看过` (the user has not seen it yet), say so as it stands.
- **The user supplied designs** — `效果图 (mock)` rows of that table whose page-source cell says `用户提供` (supplied by the user), the files under the task directory's `references/`: point to that visual baseline.
- **The user decided against a prototype** — the no recorded in `ui-direction.md`: write its date and the user's own words. This case does not stop you.

When it is none of the three — no prototype built, no designs given, no recorded no — do not write the spec yet: stop, tell the user that the prototype offer of discover ("Prototype before leaving discover" in step 1.1 of `.atw/workflow.md`) was skipped, and raise that offer right there as step 1.1 says; go on according to the user's answer.

With a prototype or the user's designs, every UI acceptance criterion for those pages names the row of the visual-baseline table it is checked against. A page with no row in the table has no baseline: write its UI acceptance criteria as the template says.

4. Write the spec using the template below, then publish it to the project issue tracker. Apply the `ready-for-agent` triage label - no need for additional triage.

<spec-template>

## Problem Statement

The problem that the user is facing, from the user's perspective.

## Solution

The solution to the problem, from the user's perspective.

## User Stories

A LONG, numbered list of user stories. Each user story should be in the format of:

1. As an <actor>, I want a <feature>, so that <benefit>

<user-story-example>
1. As a mobile bank customer, I want to see balance on my accounts, so that I can make better informed decisions about my spending
</user-story-example>

This list of user stories should be extremely extensive and cover all aspects of the feature.

## Implementation Decisions

A list of implementation decisions that were made. This can include:

- The modules that will be built/modified
- The interfaces of those modules that will be modified
- Technical clarifications from the developer
- Architectural decisions
- Schema changes
- API contracts
- Specific interactions

Do NOT include specific file paths or code snippets. They may end up being outdated very quickly.

Exception: if a prototype produced a snippet that encodes a decision more precisely than prose can (state machine, reducer, schema, type shape), inline it within the relevant decision and note briefly that it came from a prototype. Trim to the decision-rich parts — not a working demo, just the important bits.

## UI and Design

Include this section only when the work changes what a user sees; omit it otherwise.

- The chosen visual direction and the user's stated likes and dislikes. If `atw-prototype` left `ui-direction.md` in the task directory, summarise it here and point to it — do not restate the whole direction card.
- For a task that adds a page: the prototype, the user's designs or the user's no that step 3 found, written as step 3 says.
- The screens and states that must exist: empty, loading, success, failure, rejected actions.
- The target viewports (e.g. desktop 1280, mobile 390).
- Which project design rules apply: the `design-system.md` in the UI layer of `.atw/spec/`, if the project has one.
- UI acceptance criteria phrased as things you can check on a screenshot: "on mobile 390 the primary action stays visible above the keyboard", not "looks clean". For a page with a row in the visual-baseline table, the criterion also names that row; a page with no row is written without one.

## Testing Decisions

A list of testing decisions that were made. Include:

- A description of what makes a good test (only test external behavior, not implementation details)
- Which modules will be tested
- Prior art for the tests (i.e. similar types of tests in the codebase)

## Out of Scope

A description of the things that are out of scope for this spec.

## Further Notes

Any further notes about the feature.

</spec-template>
