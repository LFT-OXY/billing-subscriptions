#!/usr/bin/env python3
"""ATW per-turn breadcrumb hook (UserPromptSubmit / BeforeAgent equivalent).

Runs on every user prompt. Resolves the active task through ATW'
session-aware active task resolver and emits a short <workflow-state>
block reminding the main AI what task is active and its expected flow.

The emitted ``hookEventName`` field is platform-aware: most hosts expect
``UserPromptSubmit`` (Claude Code naming, also accepted by Cursor / Qoder /
CodeBuddy / Droid / Codex / Copilot wiring), but Gemini CLI 0.40.x renamed
its per-turn event to ``BeforeAgent`` and its schema validator rejects the
legacy name. ``_detect_platform`` picks the right value at runtime.
Breadcrumb text is pulled exclusively from workflow.md
[workflow-state:STATUS] tag blocks — workflow.md is the single source of
truth. There are no fallback dicts in this script: when workflow.md is
missing or a tag is absent, the breadcrumb degrades to a generic
"Refer to workflow.md for current step." line so users see (and fix)
the broken state instead of the hook silently masking it.

Which platforms register this hook is decided by SHARED_HOOKS_BY_PLATFORM
in templates/shared-hooks/index.ts — currently Claude, Codex, Gemini,
Qoder, Copilot, CodeBuddy, Droid, Kiro, Trae and ZCode. That table is the
source of truth; each listed platform's collect<Platform>Templates() pulls
this file into its template map through collectSharedHooks(), and a single
writer puts that map on disk at init time. Kiro wires this via the CLI
custom agent's ``hooks.userPromptSubmit`` and the IDE ``.kiro.hook``
``promptSubmit`` event; its output branch emits a plain-text breadcrumb
(Kiro adds hook stdout directly to the conversation context).

Silent exit 0 case (no output):
  - No .atw/ directory found (not an ATW project)

When a session points at a task directory whose task.json is missing, malformed,
or missing a usable status, the hook emits a task_error breadcrumb instead of
misreporting the session as having no active task.
"""
from __future__ import annotations

import json
import os
import re
import sys
import queue
import threading
from pathlib import Path

# Force UTF-8 on stdin/stdout/stderr on Windows. Default codepage there is
# cp936 / cp1252 / etc. — non-ASCII content (Chinese task names, prd snippets)
# both in stdin (hook payload from host CLI) and stdout (our emitted blocks)
# raises UnicodeDecodeError / UnicodeEncodeError. Equivalent to `python -X utf8`
# but applied per-stream so we don't depend on host CLI's command wiring.
if sys.platform.startswith("win"):
    import io as _io
    for _stream_name in ("stdin", "stdout", "stderr"):
        _stream = getattr(sys, _stream_name, None)
        if _stream is None:
            continue
        if hasattr(_stream, "reconfigure"):
            try:
                _stream.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[union-attr]
            except Exception:
                pass  # Optional Windows stream setup; keep hook startup non-fatal.
        elif hasattr(_stream, "detach"):
            try:
                setattr(sys, _stream_name, _io.TextIOWrapper(_stream.detach(), encoding="utf-8", errors="replace"))
            except Exception:
                pass  # Optional Windows stream setup; keep hook startup non-fatal.
from typing import Optional


# Bootstrap notice for Codex while the session has no active task. Codex does not
# get the full SessionStart overview; this short reminder points the main session
# at the start skill once and leaves the per-turn state block compact.
CODEX_NO_TASK_BOOTSTRAP_NOTICE = """<atw-bootstrap>
If you have not already loaded ATW context this session, read the `atw-start` skill once.
</atw-bootstrap>"""


# ---------------------------------------------------------------------------
# CWD-robust ATW root discovery (fixes hook-path-robustness for this hook)
# ---------------------------------------------------------------------------

def find_atw_root(start: Path) -> Optional[Path]:
    """Walk up from start to find directory containing .atw/.

    Handles CWD drift: subdirectory launches, monorepo packages, etc.
    Returns None if no .atw/ found (silent no-op).
    """
    cur = start.resolve()
    while cur != cur.parent:
        if (cur / ".atw").is_dir():
            return cur
        cur = cur.parent
    return None


# ---------------------------------------------------------------------------
# Active task discovery
# ---------------------------------------------------------------------------

def _detect_platform(input_data: dict) -> str | None:
    if isinstance(input_data.get("cursor_version"), str):
        return "cursor"
    # CLAUDE_PROJECT_DIR is a compatibility alias that several hosts set
    # alongside their own variable — CodeBuddy, ZCode and Trae all do. It must
    # therefore be checked LAST, or every one of them is detected as claude and
    # the context key becomes `claude_<their-session-id>`. That key does not
    # match the session file `task.py start` wrote under the host's real name,
    # so every turn reports no_task while the pointer exists on disk.
    # Observed on CodeBuddy IDE 4.10.4: session file `codebuddy_ae54840e….json`
    # alongside marker `update-check-claude_ae54840e….marker`, same id.
    env_map = {
        "ZCODE_PROJECT_DIR": "zcode",
        "CURSOR_PROJECT_DIR": "cursor",
        "CODEBUDDY_PROJECT_DIR": "codebuddy",
        "FACTORY_PROJECT_DIR": "droid",
        "GEMINI_PROJECT_DIR": "gemini",
        "QODER_PROJECT_DIR": "qoder",
        "KIRO_PROJECT_DIR": "kiro",
        "COPILOT_PROJECT_DIR": "copilot",
        "TRAE_PROJECT_DIR": "trae",
        # Last: the shared alias, only meaningful once no vendor key matched.
        "CLAUDE_PROJECT_DIR": "claude",
    }
    for env_name, platform in env_map.items():
        if os.environ.get(env_name):
            return platform
    script_parts = set(Path(sys.argv[0]).parts)
    if ".claude" in script_parts:
        return "claude"
    if ".cursor" in script_parts:
        return "cursor"
    if ".codex" in script_parts:
        return "codex"
    if ".gemini" in script_parts:
        return "gemini"
    if ".qoder" in script_parts:
        return "qoder"
    if ".codebuddy" in script_parts:
        return "codebuddy"
    if ".factory" in script_parts:
        return "droid"
    if ".kiro" in script_parts:
        return "kiro"
    if ".trae" in script_parts:
        return "trae"
    if ".zcode" in script_parts:
        return "zcode"
    return None


def _resolve_active_task(root: Path, input_data: dict):
    scripts_dir = root / ".atw" / "scripts"
    if str(scripts_dir) not in sys.path:
        sys.path.insert(0, str(scripts_dir))
    from common.active_task import resolve_active_task  # type: ignore[import-not-found]

    return resolve_active_task(root, input_data, platform=_detect_platform(input_data))


def get_active_task(
    root: Path, input_data: dict
) -> tuple[str, str, str, Path] | None:
    """Return active task data, a task-record error, or no task pointer.

    ``(task_id, "task_error", source, task_dir)`` is distinct from ``None``: a
    session pointer can exist even when its task record is missing or
    unreadable, and that state needs a diagnostic breadcrumb rather than the
    normal ``no_task`` prompt.
    """
    active = _resolve_active_task(root, input_data)
    if not active.task_path:
        return None

    task_dir = Path(active.task_path)
    if not task_dir.is_absolute():
        task_dir = root / task_dir
    if active.stale:
        return task_dir.name, f"stale_{active.source_type}", active.source, task_dir

    task_json = task_dir / "task.json"
    if not task_json.is_file():
        return task_dir.name, "task_error", active.source, task_dir
    try:
        data = json.loads(task_json.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return task_dir.name, "task_error", active.source, task_dir
    if not isinstance(data, dict):
        return task_dir.name, "task_error", active.source, task_dir

    task_id = data.get("id") or task_dir.name
    status = data.get("status", "")
    if not isinstance(status, str) or not status:
        return task_dir.name, "task_error", active.source, task_dir
    return task_id, status, active.source, task_dir


# ---------------------------------------------------------------------------
# Breadcrumb loading: parse workflow.md, fall back to hardcoded defaults
# ---------------------------------------------------------------------------

# Supports STATUS values with letters, digits, underscores, hyphens
# (so "in-review" / "blocked-by-team" work alongside "task_error").
_TAG_RE = re.compile(
    r"\[workflow-state:([A-Za-z0-9_-]+)\]\s*\n(.*?)\n\s*\[/workflow-state:\1\]",
    re.DOTALL,
)

def load_breadcrumbs(root: Path) -> dict[str, str]:
    """Parse workflow.md for [workflow-state:STATUS] blocks.

    Returns {status: body_text}. workflow.md is the single source of
    truth — there are no fallback dicts in this script. Missing tags
    (or a missing/unreadable workflow.md) fall back to a generic line
    in build_breadcrumb so users see the broken state and fix
    workflow.md, rather than the hook silently masking the issue.
    """
    workflow = root / ".atw" / "workflow.md"
    if not workflow.is_file():
        return {}
    try:
        content = workflow.read_text(encoding="utf-8")
    except OSError:
        return {}

    result: dict[str, str] = {}
    for match in _TAG_RE.finditer(content):
        status = match.group(1)
        body = match.group(2).strip()
        if body:
            result[status] = body
    return result


def _read_atw_config(root: Path) -> dict:
    """Load .atw/config.yaml via the bundled atw_config helper.

    The helper lives in .atw/scripts/common; the hook lives outside the
    scripts tree, so we extend sys.path before importing.
    """
    scripts_dir = root / ".atw" / "scripts"
    if str(scripts_dir) not in sys.path:
        sys.path.insert(0, str(scripts_dir))
    try:
        from common.atw_config import read_atw_config  # type: ignore[import-not-found]
    except Exception:
        return {}
    try:
        return read_atw_config(root)
    except Exception:
        return {}


DEFAULT_PROMPT_INJECTION_SKIP_KEYWORD = "no-atw"


def _resolve_skip_keyword(config: dict) -> str:
    """Read `prompt_injection.skip_keyword` from parsed .atw/config.yaml.

    Mirrors `common.config.get_prompt_injection_config()`. Defaults to
    "no-atw"; "" disables the escape hatch entirely. A non-string value
    falls back to the default.
    """
    if isinstance(config, dict):
        section = config.get("prompt_injection")
        if isinstance(section, dict):
            raw = section.get("skip_keyword", DEFAULT_PROMPT_INJECTION_SKIP_KEYWORD)
            if isinstance(raw, str):
                return raw
    return DEFAULT_PROMPT_INJECTION_SKIP_KEYWORD


def prompt_has_skip_keyword(prompt: str, keyword: str) -> bool:
    """Case-insensitive, word-boundary match of `keyword` in `prompt`.

    Hyphen counts as a word char so "no-atwx" / "xno-atw" /
    "foo-no-atw" don't match, but punctuation/whitespace boundaries do.
    Empty keyword never matches (disables the escape hatch).
    """
    if not keyword or not isinstance(prompt, str):
        return False
    pattern = r"(?<![\w-])" + re.escape(keyword) + r"(?![\w-])"
    return re.search(pattern, prompt, re.IGNORECASE) is not None


def _resolve_codex_dispatch_mode(config: dict) -> str:
    """Normalize `codex.dispatch_mode` from .atw/config.yaml to "auto" or "inline".

    Defaults to `auto`. The legacy `sub-agent` value is an alias for `auto`.
    Any other explicit value (including invalid ones) falls back to `inline`
    without per-turn warnings. Shared by `_codex_mode_banner` (the per-turn
    banner) and `resolve_breadcrumb_key` (the breadcrumb tag key) so the two
    stay in lockstep.
    """
    mode = "auto"
    if isinstance(config, dict):
        codex_cfg = config.get("codex")
        if isinstance(codex_cfg, dict):
            cfg_mode = str(codex_cfg.get("dispatch_mode", mode)).strip().lower()
            if cfg_mode == "inline":
                mode = "inline"
            elif cfg_mode in ("auto", "sub-agent"):
                mode = "auto"
            else:
                mode = "inline"
    return mode


def _codex_mode_banner(config: dict) -> str:
    """Emit a `<codex-mode>` banner for the additionalContext payload.

    Reads `codex.dispatch_mode` from .atw/config.yaml; defaults to
    `auto`, which dispatches ATW sub-agents using native Codex context
    injection with a child-side fallback. This does not rely on inherited
    parent transcripts: `fork_turns` remains caller-controlled, and
    fresh-history sub-agents still receive their explicit delegated task and
    inherited session configuration. `inline` is an explicit opt-out; the
    legacy `sub-agent` value is an alias for `auto`. Invalid explicit values
    fall back to `inline` without per-turn warnings. The banner makes the
    active mode explicit to Codex AI per turn, complementing the workflow-state
    body which is per-status. Mode tells AI which dispatch protocol to follow;
    workflow-state tells AI what step it's at.
    """
    mode = _resolve_codex_dispatch_mode(config)
    if mode == "auto":
        meaning = (
            "auto: review work is dispatched to atw-review sub-agents; native Codex "
            "context injection is preferred and child-side loading is the fallback. "
            "Implementation is never dispatched on the per-ticket path: code is written inside /atw-implement "
            "in the main session, which also coordinates, clarifies, updates specs, commits, and finishes. "
            "Only a /atw-implement-spec or /atw-implement-all run, started by the user, dispatches implementer sub-agents."
        )
    else:
        meaning = (
            "inline: the main session also reviews directly; "
            "do not dispatch any ATW sub-agent. Implementation is in /atw-implement; "
            "/atw-implement-spec and /atw-implement-all need sub-agents and are unavailable in this mode."
        )
    return f"<codex-mode>{meaning}</codex-mode>"


def resolve_breadcrumb_key(
    status: str, platform: str | None, config: dict
) -> str:
    """Pick the breadcrumb tag key based on Codex dispatch_mode.

    Codex defaults to ``auto`` and therefore uses the ordinary ``<status>``
    breadcrumb for native SubagentStart dispatch with child-side fallback;
    it does not depend on an inherited parent transcript. ``inline`` selects
    the parallel ``<status>-inline`` tag; ``sub-agent`` remains an alias for
    ``auto``. Invalid explicit values fall back to inline without per-turn
    warnings.

    Non-codex platforms return the plain status unchanged.
    """
    if platform == "codex":
        mode = _resolve_codex_dispatch_mode(config)
        return f"{status}-inline" if mode == "inline" else status
    return status


# 决定日志提醒：pi、omp 扩展里的 DECISION_LOG_REMINDER 与这里逐字相同。
DECISION_LOG_REMINDER = (
    "This task has a decision log: keep recording it at key points with "
    "`python3 ./.atw/scripts/decision_log.py`; in this conversation, the "
    "start row (`decision_log.py start`) goes in just before the first row you "
    "log — `add` and the other writing commands write it first when it is "
    "missing, so a conversation with nothing to log writes none; read the last "
    "rows they print, and when another conversation wrote in between they "
    "write only the start row and stop: read it, then run the same command "
    "again."
)
# accept 阶段另加归档那一行的提醒，接在「Once accepted, run task.py archive」之后；pi、omp 扩展同名常量逐字相同
DECISION_LOG_ARCHIVE_REMINDER = (
    "This task has a decision log: once accepted, after the acceptance row "
    "and before `task.py archive`, log one row for the archive "
    "(`decision_log.py add`); it goes into the archive commit with the task."
)
# 用户问进度、要汇报时怎么拼（prd L 节）：implement、accept 有日志时都出，紧挨在 DECISION_LOG_REMINDER 之前；pi、omp 扩展同名常量逐字相同
DECISION_LOG_REPORT_REMINDER = (
    "This task has a decision log: when the user asks how things stand or for "
    "a report (汇报一下, 现在什么情况, what's the status, report), rebuild it "
    "from the task directory in four blocks — "
    "`python3 ./.atw/scripts/decision_log.py pending --report` prints the "
    "draft; post it in plain words, keep the plain-words lines it carries "
    "with noob mode on, and fill in what it marks. This is the task's report, "
    "not `atw-what-happened`: that skill only the user starts, and it tells "
    "what changed in this chat since their last message."
)
# 没绑任务时问进度、要汇报（工单 27）：.atw/tasks/ 下有任务带日志时出；pi、omp 扩展同名常量逐字相同
DECISION_LOG_NO_TASK_REPORT_REMINDER = (
    "No task is current, but some task under `.atw/tasks/` has a decision "
    "log: when the user asks how things stand or for a report (汇报一下, "
    "现在什么情况, what's the status, report), rebuild it from that task's "
    "directory in four blocks — list the active tasks with "
    "`python3 ./.atw/scripts/task.py list` and see which of their directories "
    "hold a `decision-log.md` (if the user named the task or said enough to "
    "tell which one, take that one; if not, only one, take it; several, ask "
    "the user which), then `python3 ./.atw/scripts/decision_log.py pending "
    "--report --task-dir <dir>` prints the draft; post it in plain words, "
    "keep the plain-words lines it carries with noob mode on, and fill in what "
    "it marks. This is the task's report, not `atw-what-happened`: that skill "
    "only the user starts, and it tells what changed in this chat since their "
    "last message."
)
# 每轮消息超预算时，上面几条决定日志提醒先一起换成这两句短的，再裁流程片段（prd：
# 叠加提醒算进同一段预算，需要时一起压短）；pi、omp 扩展同名常量逐字相同
DECISION_LOG_SHORT_REMINDER = (
    "This task has a decision log: keep it with `python3 ./.atw/scripts/decision_log.py`; "
    "a report the user asks for: `decision_log.py pending --report`. Shortened to fit this "
    "turn's message — the full rules: steps 2.2, 3.1 and 3.2, and the workflow overview."
)
DECISION_LOG_NO_TASK_SHORT_REMINDER = (
    "No task is current, but some task under `.atw/tasks/` has a decision log: a report the "
    "user asks for: `python3 ./.atw/scripts/decision_log.py pending --report --task-dir <dir>`. "
    "Shortened to fit this turn's message — the full rule: the workflow overview."
)
DECISION_LOG_STATUSES = ("implement", "accept")
# 每轮头部的常驻一句（工单 hook-context-budget 03）：所有状态都带，取规则命令由钩子补当前平台；pi、omp 扩展同名常量逐字相同
READ_RULES_REMINDER = (
    "A step's full rules: `python3 ./.atw/scripts/get_context.py --mode phase "
    "--step <X.Y>`. When they are not in front of you in full — never read, "
    "cut off, or lost to a compaction — read them first, every part, and do "
    "nothing that depends on what is missing."
)
# 当前工单那一行：无 doing 不写；pi、omp 扩展同一套写法
TICKET_DOING = "**Impl:** doing"
TICKETS_LISTED = 6
# 与 tickets.py 的 RE_IMPL 同一认法：取第一条锚定的字段行，去空白、转小写，
# 正文里引用的「**Impl:** doing」不算
RE_TICKET_IMPL = re.compile(r"^\*\*Impl:\*\*[ \t]*(.*)$", re.MULTILINE)


def ticket_impl(text: str) -> str:
    """The ticket's ``**Impl:**`` value as tickets.py reads it, or "" without one."""
    m = RE_TICKET_IMPL.search(text)
    return m.group(1).strip().lower() if m else ""


def current_ticket_line(root: Path, task_dir: Path) -> str:
    """The header line naming the ticket at ``**Impl:** doing``, or "".

    One ticket: its path. Several in a parallel run (``meta.ticket_mode`` is
    ``parallel``): how many, the first few file names and where to see them
    all. Several otherwise: the contradiction, as the sub-agent hook reports it.
    """
    issues = task_dir / "issues"
    try:
        tickets = sorted(p for p in issues.glob("*.md") if p.is_file())
    except OSError:
        return ""
    doing = []
    for ticket in tickets:
        try:
            if ticket_impl(ticket.read_text(encoding="utf-8", errors="replace")) == "doing":
                doing.append(ticket)
        except OSError:
            continue
    if not doing:
        return ""
    if len(doing) == 1:
        try:
            rel = doing[0].relative_to(root).as_posix()
        except ValueError:
            rel = doing[0].as_posix()
        return f"Current ticket: {rel}"
    try:
        data = json.loads((task_dir / "task.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        data = None  # 读不出任务记录：按非并行处理，照实报矛盾
    meta = data.get("meta") if isinstance(data, dict) else None
    parallel = isinstance(meta, dict) and meta.get("ticket_mode") == "parallel"
    if not parallel:
        return (
            f"Ticket state: {len(doing)} tickets are marked `{TICKET_DOING}` and it "
            "is not a parallel run — resolve it before relying on any ticket."
        )
    names = ", ".join(p.name for p in doing[:TICKETS_LISTED])
    more = len(doing) - TICKETS_LISTED
    if more > 0:
        names += f", … {more} more (`python3 ./.atw/scripts/tickets.py summary`)"
    return f"Tickets in progress (parallel run, no single current ticket): {len(doing)} — {names}"


def has_decision_log(status: str, task_dir: Path) -> bool:
    """Whether the breadcrumb carries DECISION_LOG_REMINDER: an implement or
    accept task whose directory holds ``decision-log.md``. Planning stages
    never do — their decisions are the user's and live in prd.md and tickets.
    """
    return status in DECISION_LOG_STATUSES and (task_dir / "decision-log.md").is_file()


def any_task_has_decision_log(root: Path) -> bool:
    """Whether a task directly under ``.atw/tasks/`` holds a ``decision-log.md``
    file. One level only, so archived tasks never count; cheap enough to run
    every turn.
    """
    try:
        return any((d / "decision-log.md").is_file() for d in (root / ".atw" / "tasks").iterdir())
    except OSError:
        return False


# 每段注入的上限（UTF-8 字节，量平台最终送出的那条消息）：同
# common/session_context.py 的 SESSION_START_BUDGET_BYTES；pi、omp、OpenCode 同值。
PER_TURN_BUDGET_BYTES = 8000


def _utf8_len(text: str) -> int:
    return len(text.encode("utf-8"))


def fragment_cut_note(left_out: int, key: str) -> str:
    """裁掉流程片段几行时的说明；pi、omp、OpenCode 的同名写法逐字相同。"""
    return (
        f"[... {left_out} more lines of this status's workflow text are not shown here: "
        "this turn's message would be over 8,000 bytes. Read them in full: the "
        f"`[workflow-state:{key}]` block in `.atw/workflow.md`.]"
    )


def fragment_too_long_note(key: str) -> str:
    """裁完仍放不下时整段换成的一句；pi、omp、OpenCode 的同名写法逐字相同。"""
    return (
        "[This status's workflow text does not fit in this turn's message, not even "
        "the rules it marks to keep: it would be over 8,000 bytes. Read it in full "
        f"before you go on: the `[workflow-state:{key}]` block in `.atw/workflow.md`.]"
    )


# 流程文件里裁片段时必须保留的规则（禁止事项、要等用户同意的事、进入下一步前必须
# 先读的规则）行尾带这个标记；送出前一律去掉。pi、omp、OpenCode 的 KEEP_MARK_RE 逐字相同。
KEEP_MARK_RE = re.compile(r"[ \t]*<!-- keep -->\s*$")


# 流程片段整段换成上面那句后仍超（如任务标识被改得极长）时，整条截到预算内并以这句
# 结尾；pi、omp、OpenCode 的同名写法逐字相同。
MESSAGE_CUT_NOTE = "[This turn's message is cut here: it would be over 8,000 bytes.]"


def cap_message(text: str, room: int) -> str:
    if _utf8_len(text) <= room:
        return text
    keep = room - _utf8_len(MESSAGE_CUT_NOTE) - 1
    return text.encode("utf-8")[:keep].decode("utf-8", "ignore") + "\n" + MESSAGE_CUT_NOTE


def strip_keep_marks(fragment: str) -> str:
    return "\n".join(KEEP_MARK_RE.sub("", line) for line in fragment.split("\n"))


def fit_fragment(fragment: str, room: int, key: str) -> str:
    """The fragment, marks removed, within ``room`` bytes: lines not marked
    to keep (``KEEP_MARK_RE``) are dropped from the end first, and the note
    says how many and where to read them. When even the marked lines do not
    fit, or no line is marked at all (an older workflow file the user kept),
    the whole fragment gives way to ``fragment_too_long_note``."""
    raw = fragment.split("\n")
    keep = [bool(KEEP_MARK_RE.search(line)) for line in raw]
    lines = [KEEP_MARK_RE.sub("", line) for line in raw]
    text = "\n".join(lines)
    if _utf8_len(text) <= room:
        return text
    if not any(keep):
        return fragment_too_long_note(key)
    kept = [True] * len(lines)
    for index in range(len(lines) - 1, -1, -1):
        if keep[index]:
            continue
        kept[index] = False
        text = "\n".join(
            [line for line, show in zip(lines, kept) if show]
            + [fragment_cut_note(kept.count(False), key)]
        )
        if _utf8_len(text) <= room:
            return text
    return fragment_too_long_note(key)


def build_breadcrumb(
    task_id: Optional[str],
    status: str,
    templates: dict[str, str],
    source: str | None = None,
    breadcrumb_key: str | None = None,
    task_has_log: bool = False,
    repo_has_task_log: bool = False,
    ticket_line: str = "",
    read_rules: str = READ_RULES_REMINDER,
    short_reminders: bool = False,
) -> str:
    """Build the <workflow-state>...</workflow-state> block.

    - Known status (tag present in workflow.md) → detailed template body
    - Unknown status (no tag, or workflow.md missing) → generic
      "Refer to workflow.md for current step." line
    - `no_task` pseudo-status (task_id is None) → header omits task info
    - ``task_has_log`` (the current task carries its decision log, see
      ``has_decision_log``) →
      DECISION_LOG_REMINDER as the block's last line,
      DECISION_LOG_REPORT_REMINDER just before it, and in accept
      DECISION_LOG_ARCHIVE_REMINDER before that
    - ``repo_has_task_log`` (no current task, but some task under
      ``.atw/tasks/`` has a decision log) →
      DECISION_LOG_NO_TASK_REPORT_REMINDER as the block's last line
    - ``short_reminders`` (the message is over budget) → the decision-log
      reminders above give way to DECISION_LOG_SHORT_REMINDER /
      DECISION_LOG_NO_TASK_SHORT_REMINDER
    """
    lookup_key = breadcrumb_key or status
    body = templates.get(lookup_key)
    if body is None and lookup_key != status:
        body = templates.get(status)
    if body is None:
        body = "Refer to workflow.md for current step."
    if short_reminders:
        if repo_has_task_log:
            body = f"{body}\n{DECISION_LOG_NO_TASK_SHORT_REMINDER}"
        if task_has_log:
            body = f"{body}\n{DECISION_LOG_SHORT_REMINDER}"
    elif repo_has_task_log:
        body = f"{body}\n{DECISION_LOG_NO_TASK_REPORT_REMINDER}"
    if task_has_log and not short_reminders:
        if status == "accept":
            body = f"{body}\n{DECISION_LOG_ARCHIVE_REMINDER}"
        body = f"{body}\n{DECISION_LOG_REPORT_REMINDER}\n{DECISION_LOG_REMINDER}"
    header = f"Status: {status}" if task_id is None else f"Task: {task_id} ({status})"
    if ticket_line:
        header = f"{header}\n{ticket_line}"
    if read_rules:
        header = f"{header}\n{read_rules}"
    return f"<workflow-state>\n{header}\n{body}\n</workflow-state>"


def _select_platform_blocks(root: Path, body: str, platform: str | None, config: dict) -> str:
    """Keep only this platform's `[Platform]` block in a breadcrumb body.

    The accept breadcrumb gives the cross-model review input once per tool;
    a host handed all of them has picked another tool's form. A platform
    with no block of its own gets every line (each names its tool). An
    install whose scripts predate the helper gets the body unchanged.
    """
    scripts_dir = root / ".atw" / "scripts"
    if str(scripts_dir) not in sys.path:
        sys.path.insert(0, str(scripts_dir))
    try:
        from common.workflow_phase import (  # type: ignore[import-not-found]
            resolve_effective_platform,
            select_platform_blocks,
        )
    except Exception:
        return body
    effective = resolve_effective_platform(platform, config) if platform else None
    return select_platform_blocks(body, effective)


# 片段里写的取规则命令补上当前平台，读出的规则只剩当前工具的写法（工单 01 的读法）
_STEP_COMMAND_RE = re.compile(
    r"(python3 \./\.atw/scripts/get_context\.py --mode phase --step [^`\s]+)(?=`|[ \t]+#|[ \t]*$)",
    re.MULTILINE,
)


def name_platform_in_step_commands(body: str, platform: str | None) -> str:
    """Append ``--platform <platform>`` to every step-rules command in a body.

    An unknown platform leaves the command as written; read that way, every
    tool's form comes whole, without marker lines.
    """
    if not platform:
        return body
    return _STEP_COMMAND_RE.sub(lambda m: f"{m.group(1)} --platform {platform}", body)


def _is_general_project(root: Path) -> bool:
    """Whether this is a `general` project, as `common.config` reads the mode.

    An install whose scripts predate project modes is a dev project.
    """
    scripts_dir = root / ".atw" / "scripts"
    if str(scripts_dir) not in sys.path:
        sys.path.insert(0, str(scripts_dir))
    try:
        from common.config import get_project_mode  # type: ignore[import-not-found]

        return get_project_mode(root) == "general"
    except Exception:
        return False


def _noob_mode_reminder(root: Path, platform: str | None) -> str:
    """The `<noob-mode>` block while noob mode is on for this developer, else "".

    Riding on the per-turn breadcrumb is the point of the feature: a skill
    loaded once fades over a long conversation, this is said again every turn.
    An install whose scripts predate the helper simply has no noob mode.
    """
    scripts_dir = root / ".atw" / "scripts"
    if str(scripts_dir) not in sys.path:
        sys.path.insert(0, str(scripts_dir))
    try:
        from common.noob_mode import noob_mode_reminder  # type: ignore[import-not-found]

        return noob_mode_reminder(root, platform)
    except Exception:
        return ""


# ---------------------------------------------------------------------------
# Entry
# ---------------------------------------------------------------------------

def _load_hook_input() -> dict:
    """Read hook JSON without trusting host runners to close stdin.

    Kiro IDE `runCommand` and similar hook runners can leave stdin open while
    sending no payload. A plain `json.load(sys.stdin)` then blocks forever.
    Normal hook runners write the complete JSON payload and close stdin, so the
    short daemon read preserves that path while failing closed to `{}` for
    non-piping hosts.
    """
    result_queue: "queue.Queue[str | Exception]" = queue.Queue(maxsize=1)

    def _read() -> None:
        try:
            result_queue.put(sys.stdin.read())
        except Exception as exc:
            result_queue.put(exc)

    reader = threading.Thread(target=_read, daemon=True)
    reader.start()
    try:
        raw = result_queue.get(timeout=0.2)
    except queue.Empty:
        return {}

    if isinstance(raw, Exception):
        return {}
    try:
        data = json.loads(raw) if raw.strip() else {}
    except (json.JSONDecodeError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def main() -> int:
    if os.environ.get("ATW_HOOKS") == "0" or os.environ.get("ATW_DISABLE_HOOKS") == "1":
        return 0

    data = _load_hook_input()

    cwd_str = data.get("cwd") or os.getcwd()
    cwd = Path(cwd_str)

    root = find_atw_root(cwd)
    if root is None:
        return 0  # not an ATW project

    config = _read_atw_config(root)
    if prompt_has_skip_keyword(data.get("prompt", ""), _resolve_skip_keyword(config)):
        return 0  # user opted out of the per-turn breadcrumb for this turn

    templates = load_breadcrumbs(root)
    platform = _detect_platform(data)
    marked_templates = {
        key: name_platform_in_step_commands(
            _select_platform_blocks(root, body, platform, config), platform
        )
        for key, body in templates.items()
    }
    templates = {key: strip_keep_marks(body) for key, body in marked_templates.items()}
    task = get_active_task(root, data)
    read_rules = name_platform_in_step_commands(READ_RULES_REMINDER, platform)
    status = "no_task" if task is None else task[1]
    breadcrumb_key = resolve_breadcrumb_key(status, platform, config)
    noob_mode = _noob_mode_reminder(root, platform)

    def compose(templates: dict[str, str], short_reminders: bool = False) -> str:
        if task is None:
            # No active task — still emit a breadcrumb nudging AI toward
            # atw-brainstorm + task.py create when user describes real work.
            breadcrumb = build_breadcrumb(
                None,
                "no_task",
                templates,
                breadcrumb_key=breadcrumb_key,
                repo_has_task_log=any_task_has_decision_log(root),
                read_rules=read_rules,
                short_reminders=short_reminders,
            )
        else:
            task_id, _, source, task_dir = task
            breadcrumb = build_breadcrumb(
                task_id,
                status,
                templates,
                None if platform == "codex" else source,
                breadcrumb_key=breadcrumb_key,
                task_has_log=has_decision_log(status, task_dir),
                ticket_line=current_ticket_line(root, task_dir),
                read_rules=read_rules,
                short_reminders=short_reminders,
            )
        if platform == "codex":
            parts: list[str] = []
            if task is None:
                parts.append(CODEX_NO_TASK_BOOTSTRAP_NOTICE)
            # The banner is about dispatching review sub-agents and the dev
            # implement commands; a general project installs neither.
            if not _is_general_project(root):
                parts.append(_codex_mode_banner(config))
            parts.append(breadcrumb)
            breadcrumb = "\n\n".join(parts)
        if noob_mode:
            breadcrumb = f"{breadcrumb}\n\n{noob_mode}"
        return breadcrumb

    breadcrumb = compose(templates)
    # 发出前量总长度：超了先把决定日志提醒换成短的，仍超再裁这一状态流程片段里
    # 没标必须保留的行（写明还有几行、去哪读全），标出的行也放不下就整段换成一句
    # 去哪读全；头部与小白模式段照旧在。
    if _utf8_len(breadcrumb) > PER_TURN_BUDGET_BYTES:
        breadcrumb = compose(templates, short_reminders=True)
    over = _utf8_len(breadcrumb) - PER_TURN_BUDGET_BYTES
    key = breadcrumb_key if breadcrumb_key in templates else status
    if over > 0 and key in templates:
        room = _utf8_len(templates[key]) - over
        templates = {**templates, key: fit_fragment(marked_templates[key], room, key)}
        breadcrumb = compose(templates, short_reminders=True)
    breadcrumb = cap_message(breadcrumb, PER_TURN_BUDGET_BYTES)

    # Kiro (CLI userPromptSubmit / IDE promptSubmit) adds a hook's stdout
    # directly to the conversation context — no JSON envelope. Emit the bare
    # breadcrumb text. Conditionally isolated: all other platforms keep the
    # hookSpecificOutput JSON path below unchanged.
    if platform == "kiro":
        print(breadcrumb)
        return 0

    # Gemini CLI 0.40.x rejects "UserPromptSubmit" — its per-turn event is
    # named "BeforeAgent". Other platforms (Claude/Cursor/Qoder/CodeBuddy/
    # Droid/Codex/Copilot) accept the original Claude-style name.
    hook_event_name = (
        "BeforeAgent" if platform == "gemini" else "UserPromptSubmit"
    )

    output = {
        "hookSpecificOutput": {
            "hookEventName": hook_event_name,
            "additionalContext": breadcrumb,
        }
    }
    print(json.dumps(output))
    return 0


if __name__ == "__main__":
    sys.exit(main())
