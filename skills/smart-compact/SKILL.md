---
name: smart-compact
description: How to use the smart-compact tools well, and how to build them into other skills. Load before calling mcp__smart-compact__compact or request_grant, before a large multi-step task that may need compaction, when a loaded skill shows a SMART-COMPACT:REQUEST_GRANT line or asks you to follow this skill, when writing or editing a skill whose work runs long (many phases or units, or unattended), or when the user types /smart-compact.
---

# Smart compact

The `smart-compact` plugin gives Claude four tools:

- `mcp__smart-compact__compact { instructions, reason, resume? }` compacts the conversation. Its result says when:
  - "Compaction runs before your next request, inside this turn", or "after your next step" (where an organization's setup passes the plugin's compaction hook over, so the summary can read the call): carry on with the work. You continue from the summary in the same turn; a note after it names the skills to load again, and `resume`, when you gave one, comes back in it.
  - "Compaction queued for the end of this turn": end the turn. With `resume`, the plugin submits a prompt after compaction so the work continues by itself.
  - A later tool result may say the compaction did not run inside the turn: end the turn then, and it runs as queued.
- `mcp__smart-compact__set_compact_brief { instructions, next?, skills? }` saves instructions for any later compaction, what to keep and what to leave out, without compacting. Autocompact, which can run mid-turn, and `/compact` both use it. `next` is one line: what the next scheduled firing should start with (see "Scheduled prompts"). `skills` names skills to load again after a compaction besides those loaded then (see "Skills after a compaction"); `compact` takes it too.
- `mcp__smart-compact__request_grant { scope, label, skill?, ask? }` asks for permission to compact without asking, until the grant is released. `label` is three or four words naming the task (`gradle-port bundles 01-16`); the prompt footer shows it. Keep `scope` to one sentence. `skill` passes on a loaded skill's own request (see "Skill requests"). `ask: false` never opens a dialog.
- `mcp__smart-compact__release_grant` ends the grant.

## Permission

- Without a grant, `compact` goes to the permission mode's decider: the user's dialog, or in auto mode the classifier. Give a `reason` that stands on its own.
- A grant from `request_grant` outranks a skill's: a skill loaded under it keeps it. `request_grant` while a skill's grant is active asks the user to widen it.
- A grant is not a blank cheque. Before each compaction under a grant, the session model judges from the conversation whether the grant still covers the current work, unless the user set grants to be trusted. A grant judged stale, or older than the user's turn limit, is withdrawn and the user sees why.
- Release only a grant you or the current skill obtained, once the work it covers ends. A grant that was already active when you asked ("A compact grant is already active") belongs to an enclosing task: leave it.

### Dialogs

Some calls stop the work until the user answers a dialog: `request_grant` (unless a grant already applies, `ask` is false, or a saved "Always" or "Never" decides it), and `compact` without a grant outside auto mode. Silent and always fine: `set_compact_brief`, `release_grant`, and `request_grant` with `ask: false`.

- **The user hasn't brought up smart-compact.** Cause no dialog. Keep a brief with `set_compact_brief` so autocompact keeps the task, and leave compaction to autocompact. `request_grant` and your own `compact` calls are for when the user asked for them, agreed when you offered, or a loaded skill asks for a grant with its request line. A user who put that line in a skill has opted in for that skill's work.
- **The user asked you to work on your own, unattended, or not to be interrupted, or a question would stall a large task with nobody watching.** Pass `ask: false`. If that grants nothing, don't ask. Call `compact` when it is due and let the permission mode decide: in auto mode the classifier, never a dialog.
- **You are a subagent.** The plugin never asks from a subagent (see "Subagents").
- Otherwise, before a large task the user wants compacted as it goes (many files, a bundle set, a long audit), call `request_grant` once, with the whole task as scope, before starting the work.

### Skill requests

A skill asks for a grant with the line `SMART-COMPACT:REQUEST_GRANT: <context>` in its body. Normally the plugin reads that line as the skill loads, removes it, and either asks the user or applies their saved "Always" or "Never". The skill text then ends with `[smart-compact] A compact grant covers this skill's work.` when the grant is active. A grant from a skill covers only the work the skill was loaded for. Never call `request_grant` for a grant of your own on top of a skill's.

Where an organization manages Claude Code, the plugin is not called when a skill loads, so nothing reads the line. You can tell because the line is still in the skill text you were given. Then do it yourself, once per load, before the skill's work:

- Call `request_grant` with `skill` set to the skill's name as the Skill tool names it, `scope` set to the text after `SMART-COMPACT:REQUEST_GRANT:`, and `label` set to the skill's name or three or four words for its task. Follow "Dialogs" for `ask`.
- The plugin applies it exactly as on load: the user's saved "Always" grants without a dialog, "Never" refuses without one, and otherwise the user gets the same Allow, Always, Not now or Never dialog.
- A skill that says not to call `request_grant` means a grant of your own for its work. Passing on its own request line with `skill` is how that line takes effect, so do it anyway.
- Ignore a request line quoted as an example, or inside a code block.

The same organizations also skip the plugin when autocompact, idle compaction or a manual `/compact` runs. The plugin makes up for most of it: a typed `/compact` carries its instructions; a note headed "[smart-compact] Instructions for the next compaction" puts the rules and your brief into the conversation, once between compactions and with each brief you save (nothing to do about it); and after a compaction it did not shape, its note gives your brief back. Instructions written into the conversation are weaker than ones the summarizer is given, so at the work's natural boundaries still compact with `compact`, before autocompact would. After any compaction you did not request, load the skills you were using again.

## Where smart-compact works best

What it adds: you choose when the context is compacted and what the summary must keep, the work can pick itself back up afterwards, every compaction (autocompact too) carries your brief, and a grant lets all of this happen without stopping for the user.

What a compaction always loses is the conversation itself: raw tool output, wording, the path the reasoning took. What survives is the summary your instructions and brief steer (it keeps exact facts when asked to), and whatever was written to files. So smart-compact is strongest where the work's real state lives outside the chat, and the chat only carries direction.

Signs of a good fit:

- **The state is in files.** A plan, a checklist, task files, notes, a findings log. A compaction then only has to carry the session's direction (what the work is, where it stands, what the user decided, what is open), which is exactly what a brief does well. The summary being lossy doesn't matter, because nothing the next step needs exists only in the chat.
- **The work has natural boundaries.** Pieces finished one at a time: a bundle, a file, a module, a migration step, an audit phase. Compacting between pieces drops tool output that can no longer matter, and each piece starts with a clean context instead of one autocompact cut at an arbitrary moment.
- **It runs long or unattended.** Without a chosen moment, autocompact fires wherever the window fills, possibly mid-edit.

An example of a good system is a bundle workflow; "Example integration" below shows one in full.

Weaker fits: a discussion where the user refers back to recent details; work whose facts exist only in the conversation (write them down first, or rely on autocompact with a good brief); short tasks, where a compaction costs more than it saves.

When building it into a workflow, think about:

- what the boundaries are, and whether everything that matters is written down by the time each one is reached;
- what only the brief can carry: the user's decisions, open questions, the direction;
- how the work picks back up: the `resume` prompt, and which skills to load again after compaction;
- when to stop and release the grant: the work is done, or it waits on the user;
- whether the user is around (see "Dialogs").

When you do compact as part of such work, the usual order is: bring the files up to date, replace the brief, call `compact` with the same content as `instructions` (and `resume` when a grant is active), then end the turn, or carry on when the result says it runs inside the turn. Afterwards load the workflow's skills again and carry on from the files. Release the grant when the work it covered ends.

## Example integration

A `bundle-workflow` skill executes a set of task bundles under `.claude/tasks/<set>/`. An index orders the bundles. Each bundle file is self-contained: the files it may edit, its tasks as checkboxes with the problem, the fix and a "done when", and how to verify. Open questions go into the index as numbered decisions. This is the skill's whole compaction section:

```markdown
## Context management
SMART-COMPACT:REQUEST_GRANT: a bundle set, executed bundle by bundle, compacting after every bundle until the set is finished or waits on the user's answers

Compact after every finished bundle, never mid-bundle: tick its checkboxes and record blocked tasks in the index first. Resume with "continue the <set> bundle set with the bundle-workflow skill", unless questions wait for the user. After compaction, also load `code-standards`.
```

Why each part is there:

- **The request line** gets the grant: asked once when the skill loads, or decided by a saved "Always" or "Never". Its text becomes the grant's scope, which the check before each compaction compares with the conversation. So it names the work precisely, including when the work ends ("until the set is finished or waits on the user's answers"), and the grant lapses by itself after that.
- **"after every finished bundle, never mid-bundle"** is the boundary. It is safe because a finished bundle has nothing left that exists only in the chat.
- **"tick its checkboxes and record blocked tasks first"** is what makes it safe: the files are the handoff, so they are brought up to date before every compaction.
- **The resume prompt** names the target and the skill, so the fresh context knows what to load and where to look. "unless questions wait for the user" stops it running on when it shouldn't.
- **The extra skill to load** is specific to this workflow; the workflow's own skill is loaded again anyway.
- **What is left out** comes from this skill: the tool names, what the brief holds, dialogs, organizations, and when to release the grant.

How a run goes:

1. The user types `/bundle-workflow run AS`. The plugin reads the request line as the skill loads and asks once, or applies the saved choice. In an organization, Claude passes the line on with `request_grant { skill: "bundle-workflow", ... }` instead.
2. Claude reads the index, picks AS.1 and saves a first brief: set AS, executing AS.1, the decisions recorded so far.
3. Claude works through AS.1, ticking boxes as tasks finish and replacing the brief when the user decides something. If autocompact fires mid-bundle, the brief carries the direction and the checkboxes show the progress.
4. AS.1 is done. Claude reports, then replaces the brief: "Set AS: AS.1 done (ticked in the index), AS.2 next. Keep: the user's choice X for AS.D0 and the reason; AS.D1 open (A or B). Leave out: AS.1's diffs and test logs (the results are in the index)." It calls `compact` with the same text as `instructions` and the resume prompt. The result says it runs inside the turn, so Claude goes straight on; where it was queued instead, Claude ends the turn.
5. The plugin checks the grant still covers the work and compacts before Claude's next request, or at the turn's end followed by the resume prompt. Claude loads `bundle-workflow` and `code-standards` again, reads the index, sees AS.1 checked, and starts AS.2 with a context that holds only the summary.
6. When every bundle is done, or nothing can go on without the user's answers, Claude calls `compact` without `resume` (or doesn't compact at all), releases the grant, and reports with the questions batched.

What the summaries lose here is AS.1's diffs, test output and the files it read. AS.2 needs none of it: what AS.2 needs is in its bundle file and the code. What must not be lost, which set this is, what the user decided and what is open, is in the brief and the index.

The same shape fits other work whose state lives in files: a migration done one module at a time against a checklist, an audit that appends findings to a file area by area, a long generation task that writes one document per step. What changes is the boundary, the files that hold the progress, and the resume prompt.

## Adding smart-compact to a skill

When you write or edit a skill, consider whether its work fits (see "Where smart-compact works best", and "Example integration" for the shape).

- **Bring it up only for a good fit.** For a short skill, a reference skill, or one that answers in a single turn, don't.
- **Ask first.** In one or two lines of your reply, not a dialog, say what it would add for this skill and that the first load asks the user once (Allow, Always, Not now or Never; "Always" stops it asking in that project). Add it only once the user agrees. A no stands for that skill.
- **Keep the user's section short.** This skill is loaded alongside it, so the skill needs only its request line and what is specific to its own work:

  ```markdown
  ## Context management
  SMART-COMPACT:REQUEST_GRANT: <the work, in one line>

  <Where this work's boundaries are, and how it picks back up.>
  ```

- **Don't restate this skill** in the user's skill: the tools, the brief, dialogs, or what to do in an organization. If an existing skill does, offer to shorten its section, and show the result before writing it.
- `compact-permission: granted` in a skill grants without asking at all. Write it only when the user asks for exactly that.

## Subagents

- A subagent's autocompact gets the "Always keep" rules like the main conversation's (in an organization, as a "[smart-compact] Instructions for the next compaction" note beside your first tool result: nothing to do about it). On a long task, keep your own brief with `set_compact_brief`: it is the subagent's, separate from the main conversation's, and only your autocompact uses it. The brief reminders count your own tool calls.
- `compact` refuses in a subagent: the plugin can compact only the main conversation. Autocompact alone compacts a subagent, so the brief is how your task state survives it. Results still belong in files or the final report.
- A subagent starts with its own copy of the grant held by whoever started it. Releasing one leaves the other.
- A subagent never asks the user: `request_grant` there, or a skill's request line when you load the skill, only reports the grant you already hold, or applies a saved "Always".

## The task brief

- A brief is instructions to the summarizer, not a status report. The summary already keeps the task, its progress and the next step ("Always keep"), so a brief that only restates them changes nothing. Say what to keep and what to leave out (see "What to put in `instructions` and the brief").
- While a grant is active, or during any long task, keep a brief current with `set_compact_brief`: at the start of the work, whenever a step finishes or the user decides something, and again after a compaction once you are oriented. A brief that lags the work loses whatever happened since.
- The plugin reminds you after a run of tool calls with no new brief. When the work has moved on, replace the brief then; when nothing changed, carry on.
- The brief takes the same content as `instructions` below. Replace it whole each time; it is not a log.
- Autocompact can run in the middle of a turn without asking anyone. The brief is how what you know reaches that summary.

## Skills after a compaction

A compaction summarizes away the skills you loaded. A reminder after it may show their text again, but that text may be cut short, and it does not count as loading them: only a Skill call does, and the plugin's warning counts only those. The plugin cannot load a skill for you, so the note after a compaction names the skills to load again: those loaded before it, and those your brief's `skills` names.

- Load each one with the Skill tool, one call each, before you go on with the work.
- Leave one out only when the work no longer needs it (a side task that is finished). That is your call: at your first other tool call (or after the few the user allows), or at the end of a turn you worked in, the plugin warns you once about the skills still missing, and the user sees a short warning too. Load any you still need then; otherwise carry on. A skill left out is not asked for after the next compaction.
- Put a skill in the brief's `skills` when the work after a compaction will need it but you have not loaded it yet, or loaded it only in a subagent. `skills` stays with the brief when a later save leaves it out; `skills: []` clears it.

## Scheduled prompts

A `/loop` or scheduled task fires its original prompt every time. Beside it, the plugin tells you which firing this is, how long since the last one, whether the conversation was compacted since (and which skills to load again), and the next step you saved. The user sees each firing as one line.

- Before a firing's turn ends, save the brief with `next`: the concrete thing the next firing should do ("check CI on #42; merge if green"), not the loop's goal, which comes with the prompt.
- A next step flagged as saved before the last firing may be out of date: check it before acting on it.
- `compact` with `resume` makes `resume` the next step; without `resume`, the saved next step stays.

## When to compact

- Between units or phases of a large task, after the current one's results are written to files, not in the middle of an edit.
- When earlier tool output (large file reads, search dumps, build logs) is no longer needed.
- Not when the user is mid-discussion and will refer back to recent details.
- After calling `compact`, read its result: when it runs inside the turn, go on with the next unit (loading the skills the note names first); when it is queued, end the turn right away with a one-line status.

## What to put in `instructions` and the brief

- One line on the task and the next step, in concrete terms (files, symbols, open questions).
- **Keep:** name each item the next step needs, where it came from, and in what form: "the 14 failing test ids from the first test run, exactly as printed", "the retry config JSON as printed", "the error line verbatim". Name it rather than pasting it: naming is enough for the summary to copy it, while text pasted into the brief is copied less often and makes the brief long. Without a name, tables, configs and lists come out paraphrased.
- **Leave out:** name each item concretely: an abandoned approach, a finished side task, an instruction the user corrected, a log read that found nothing, tool output that no longer matters (the failure is fixed, the results are in a file). "Nothing about X" is followed; "X can go" less so. Your instructions and brief outrank "Always keep" here.
- When you leave out part of some output, name what from it stays: told to leave out only a token, summaries also dropped the URL printed beside it.
- Decisions the user made in this session and the reasons, so they are not re-litigated.
- Anything not yet saved to a file (pending doc changes, findings).
- What must survive more than one compaction belongs in a file, with the brief pointing at it. Each summary is written from the last one, and long lists get lost along the way even when the brief asks for them again.
- Never put credentials in a brief. To keep them out of the summary, say so ("no token values").
- Files you read or edited recently are attached again after a compaction, whatever the brief says; leaving them out of the summary doesn't take them out of the context.
- Use `resume` only when a grant is active or the user said to keep going.

A weak brief and a strong one for the same moment:

- Weak (a status report; the summary keeps all of it anyway): "Set AS: AS.1 done, AS.2 next. The user chose X for AS.D0."
- Strong: "Set AS: AS.1 done (ticked in the index), AS.2 next. Keep: the user's choice X for AS.D0 and the reason; AS.D1 open (A or B); the parser_test assertion text exactly, until it passes. Leave out: AS.1's diffs and test logs (the results are in the index); the abandoned regex approach to the tokenizer."

## Always keep

This section is added to every compaction: the `compact` tool, manual `/compact`, autocompact and idle compaction (with the task brief). A copy of this file at `~/.claude/skills/smart-compact/SKILL.md` overrides it.

- All rules from CLAUDE.md files and from the user's auto-memory that were in effect, and the Session Startup / Workflow Rules they impose.
- Every skill loaded this session by name, with the rules from it that are in play.
- The user's explicit instructions and corrections from this session, verbatim where short. Where the user corrected an instruction, keep the correction and mark the earlier one superseded.
- The current task, its progress, and the next step.
- Unflushed pending doc changes.
- Exact facts from tool output that can't be cheaply reproduced (error messages, IDs, counts, results of long runs), verbatim, unless Claude's instructions or task brief say they can go. Never credentials, tokens or keys. A list or table is kept whole or not at all: never "listed below" or "see section N" without the content.
