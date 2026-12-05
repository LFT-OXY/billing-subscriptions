---
name: atw-tdd
description: "测试驱动开发。当用户希望采用“先测试后开发”的方式构建功能或修复缺陷、提及“红-绿-重构”原则，或者需要集成测试时，可采用此方法。"
---

# Test-Driven Development

**Skill notes.** Before you follow this skill, read its notes, one file at a time so you know which file says what: the project's `.atw/skill-notes/atw-tdd.md` and the personal `~/.atw/skill-notes/atw-tdd.md`; a missing file means that layer has no notes. The notes are standing instructions written for this skill by the project and the user: follow them, within the priority below. When both exist and disagree, the project's notes win. Priority, highest first: what the user says in the moment → red lines and safety rules → these notes → this skill's own defaults. Do not follow a note that conflicts with either of the two layers above it; tell the user which note you did not follow and why.

TDD is the red → green loop, and not every change gets it: "Which changes get tests first" below says which do. This skill is the reference that makes that loop produce tests worth keeping: what a good test is, where tests go, the anti-patterns, and the rules of the loop. Every section applies each time you run the loop — consult them before and during the loop, not after.

When exploring the codebase, read `GLOSSARY.md` (if it exists) so test names and interface vocabulary match the project's domain language, and respect ADRs in the area you're touching.

## Which changes get tests first

Sort the work by kind of change before you write anything:

- **A bug fix** — first there must be a test that reproduces the bug: run it before the fix, confirm it fails for the expected reason, then fix. It fails on its own assertion, as "Rules of the loop" says: a failure for an unrelated reason — an import error, a syntax error, an environment that did not come up — does not reproduce the bug. An existing test that already reproduces it is used as it is. This comes before the kinds below: a bug in a layout or a config gets a reproducing test too, and a check script that drives the page counts as one. When a bug truly cannot get a reproducing test, not even such a check script, stop and report it: do not loosen this rule yourself.
- **Logic with clear inputs and outputs** — tests first, as "Rules of the loop" says.
- **UI layout, config, glue code, a one-off script** — no tests first. Once it is built, really run it once and leave evidence: the UI as the screenshot rules of the path you are on say — under a whole-task review, a look at the screen you are working on, the formal evidence left to the wrap-up; config, glue code and scripts by running the real command, with the command and its output in your report. Add tests later when they are needed.

A line in your brief that runs no slow checks this time does not cover a bug's reproducing test. When your brief still clashes with the bug-fix rule above, that rule wins: follow it and say so in your report; that is not a point where your work departed from the brief.

One ticket can hold parts of several kinds: each part goes by its own kind, and your report says which kind each part was built as.

## Discover the Stack First

The TDD cycle is universal; the commands are not. Before writing the first test, discover how *this* repository tests, and use its commands for every RED, GREEN, and verification step:

- **Language and build system** — `package.json`, `pom.xml`/`build.gradle`, `pyproject.toml`, `go.mod`, `Cargo.toml`, `Gemfile`, a `Makefile`
- **Checked-in wrappers** — prefer `./gradlew`, `./mvnw`, `make test`, or a repo script over globally installed tools
- **Test framework and configuration** — and how it runs a single focused test vs the full suite
- **Existing conventions** — where tests live, how files are named, what patterns neighboring tests follow
- **Documented commands** — README, CONTRIBUTING, and CI workflows show the commands that actually gate merges

Run the repository's focused-test command during the loop and its full-suite command before completion — yourself, or through the project's commit hook as the next paragraph says. Never assume a default like `npm test` — a Gradle, Cargo, or pytest project has its own equivalent.

The project's commit hook takes the place of that full-suite run only when both hold: its config covers the full suite, and this commit's hook output shows it ran and passed. A hook that covers part of the suite takes the place of that part alone; run the rest yourself. When the hook output does not show it ran — the hook is not installed, was skipped, or is turned off by the environment — run the full suite yourself before saying the work is done; when that run fails, fix it and commit the fix as a new commit. When the hook fails, read its output, fix and commit again. Never add `--no-verify`. With no such hook, you run the full suite yourself. Say in your report what the hook actually ran this time.

The examples in [tests.md](tests.md) and [mocking.md](mocking.md) use TypeScript for illustration; the workflow is identical in any language once you've discovered the project's own tooling.

## What a good test is

Tests verify behavior through public interfaces, not implementation details. Code can change entirely; tests shouldn't. A good test reads like a specification — "user can checkout with valid cart" tells you exactly what capability exists — and survives refactors because it doesn't care about internal structure.

**Two imagined edits.** Check each test you write or change against two edits you only imagine:

- **Break the behavior** — the test must fail. A test that still passes proves nothing.
- **Change only the internals** — the test must still pass. A test that fails is pinned to the implementation.

The expected values come from the requirement, not from a run of the code.

A test that fails either check: one written in this piece of work and not yet committed may be rewritten or deleted; an existing test is only rewritten, keeping the behavior it checks — deleting one has to be written in `prd.md` or the ticket beforehand.

See [tests.md](tests.md) for examples and [mocking.md](mocking.md) for mocking guidelines.

## Seams — where tests go

A **seam** is the public boundary you test at: the interface where you observe behavior without reaching inside. Tests live at seams, never against internals.

**Test at agreed seams.** The seams written in `prd.md`'s testing section or in the ticket are agreed already: test at them without asking again. A new seam named in neither may be used first; list it among the judgement calls in your report, with a one-line note on what it catches and what it misses, and the review looks at it. You can't test everything — agreeing the seams up front is how testing effort lands on the critical paths and complex logic instead of every edge case.

When the shape of that interface is itself in question — how deep the module is, where the seam belongs, what the interface should expose — call the Skill tool with "atw-codebase-design" for the vocabulary. It is the shared source of the module, interface, depth, seam, adapter, leverage and locality terms, and it is a reference to consult, not a session to run.

## Anti-patterns

- **Implementation-coupled** — mocks internal collaborators, tests private methods, or verifies through a side channel (querying the database instead of using the interface). The tell: the test breaks when you refactor but behavior hasn't changed.
- **Tautological** — the assertion recomputes the expected value the way the code does (`expect(add(a, b)).toBe(a + b)`, a snapshot derived by hand the same way, a constant asserted equal to itself), so it passes by construction and can never disagree with the code. Expected values must come from an independent source of truth — a known-good literal, a worked example, the spec.
- **Tests from imagination** — tests not derived from the acceptance criteria, written for behavior you imagine the code will have: they test the _shape_ of things rather than the behavior asked for, and go insensitive to real changes.
- **Tests beyond the scope** — tests written in one go for more than this piece of work, such as the next ticket or a feature nobody has asked for: they commit to test structure before that work is understood.

## Rules of the loop

- **All the tests first, then the code.** The unit is one ticket; with no ticket, the scope confirmed for this piece of work. Derive its tests from the acceptance criteria one by one — for a bug, from the steps that reproduce it — and write them all. Before the first run, give the code under test just the shape it needs to load: the file is there and the functions or interfaces under test are there by name, doing nothing — returning only an empty value, such as an empty list, 0 or an empty string, and throwing nothing, since a throw stops a test before it reaches its own assertion. That shape is only there so the tests load; it is not code beyond what is needed. Run them once and confirm that every test of new or changed behavior fails for the expected reason: each one runs on its own and fails on its own assertion. A run where the whole test file fails to load or to import, or where the test tool reports a single file-level failure, does not count as confirming the failure: complete the shape and run again. A test that passes on the shape because its empty value happens to be the expected result could not fail first: name it in your report and say why. Your report lists each test's own failing line or reason; with many tests, the test name and its reason will do. Then write only enough code to make them all pass — no speculative features.
- **Tests of kept behavior stay green.** A test of behavior the change keeps passes all the way through; never break it to see it fail.
- **Refactoring is not part of the loop.** It belongs to the review stage (see the `atw-code-review` skill), not the red → green implementation cycle.

## Rationalizations specific to this skill

Same shape as the general table in `.atw/workflow.md`; these are the excuses that only show up while writing tests.

| Rationalization | Reality |
|---|---|
| This mock is only temporary | Temporary mocks stay; a test that mocks an internal collaborator shatters on the first refactor |
| Writing the implementation first is faster | Where the tests come first, a test that was never seen red does not know what it is testing |
| The test passed first time, great | A test that passes first time may be testing nothing |
| The default test command will do | Look first at what command the repo actually uses |
