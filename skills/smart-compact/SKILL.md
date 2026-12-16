---
name: smart-compact
description: How to use the smart-compact tools well, and how to build them into other skills. Load before calling mcp__smart-compact__compact or request_grant, before a large multi-step task that may need compaction, when a loaded skill shows a SMART-COMPACT:REQUEST_GRANT line or asks you to follow this skill, when writing or editing a skill whose work runs long (many phases or units, or unattended), or when the user types /smart-compact.
---

# Smart compact

A compaction replaces the conversation with a summary. Tool output, exact wording and the path the reasoning took are lost; the summary and whatever is in files survive. This plugin lets you decide what survives, choose when it happens, and go on working afterwards.

| To | Use (`mcp__smart-compact__<name>`) |
| --- | --- |
| say what must survive any later compaction | `set_compact_brief`; `get_compact_brief` shows what is saved |
| compact now, at a good moment | `compact` |
| drop old tool outputs and keep the conversation | `clear_tool_outputs` |
| see how full the context is and what fills it | `context_fill` |
| compact without asking each time | `request_grant`, `release_grant` |

On any long task, keep a brief, whether or not you ever call `compact`: autocompact can run mid-turn without warning, and the brief is how what you know gets through it.

## The brief

Five parts, each with its own job:

| Part | What goes in it | Who reads it |
| --- | --- | --- |
| `context` | Your standing context: the task and which files hold its state, what was decided and why, constraints, open questions, dead ends not to retry | You, word for word, after every compaction. The summarizer, and subagents you start, read it too |
| `keep` | What the summary must copy from this conversation: exact text that no file holds | The summarizer; then the summary is checked against it |
| `drop` | What the summary must not mention | The summarizer; then the summary is checked against it |
| `next` | What the next `/loop` or scheduled firing should start with | You, beside that firing's prompt |
| `skills` | Skills the work will need after a compaction that you have not loaded yet, or only in a subagent | You, in the note after a compaction |

Give each fact one place. What you can state yourself goes in `context`; `keep` is for what has to be copied from the conversation.

Send only the parts that change. A part you send replaces that whole part, one you leave out stays as saved, and `""` or `[]` clears it. One setting goes with them: `keep_on_clear` carries `context`, `next` and `skills` across a `/clear`. Turn it on only when the user asks.

### When to update it

- **A long task starts**, or a grant becomes active: save a first brief.
- **A step finishes:** update what changed, and clear list items that are done with.
- **The user decides something** (picks an option, corrects you, rules something out): put the decision and its reason in `context` before you act on it. Don't wait for the plugin's reminder, which only counts tool calls.
- **After a compaction**, once you are oriented.
- **The plugin reminds you** after a run of tool calls: update what changed; when nothing did, carry on.

Before changing a list you don't remember exactly, read it with `get_compact_brief`. The user can edit the brief too (`/compact-brief`), and a note then gives you their version: work from it, and don't put back what they removed.

### `context`

Write it as you would brief someone taking the work over. Every summary already keeps the task, its progress and the next step (see "Always keep"), so put in what a summary loses or blurs: the reason behind each decision, so it is not argued again; what is still open; what was tried and failed, in one line each; what is not yet saved to a file.

### `keep`

- Name each item, where it came from and its form: "the 14 failing test ids from the first test run, exactly as printed", "the retry config JSON as printed". Unnamed, tables, configs and lists come out paraphrased.
- Name it, don't paste it. The summarizer can see the original and copies it from there; pasted text is copied less often and makes the brief long.
- What must outlive several compactions belongs in a file, with `context` pointing at it. Each summary is written from the last one, and long lists wear away even when the brief asks for them again.

### `drop`

- Name each item plainly: "the abandoned regex approach", "the build logs from before the fix". Good candidates are an abandoned approach, a finished side task, an instruction the user corrected, a log that showed nothing, output whose result is in a file. `drop` outranks "Always keep".
- A dropped item leaves no trace. When one line of it still helps, put that line in `context` ("the timezone override was a dead end, don't retry it").
- When only part of an output should go, name in `keep` what stays: told to drop a token, summaries also dropped the URL printed beside it.
- Don't write a superseded value anywhere in the brief, not even as "replaces X": the summary then keeps it. Give only the current one, in `context`, and drop "the earlier deploy windows".
- Files you read or edited recently are attached again after a compaction, whatever `drop` says.

Never put credentials in a brief. To keep them out of the summary, drop "token values".

### Example

A migration, after module 3 of 7:

- `context`: "Migrating the modules in docs/migration.md to the new client, one at a time; finished ones are ticked there. The user chose to keep the old retry limits, because the partner API throttles. Mocking the clock did not fix parser_test, don't retry it. Open: whether module 6 is migrated or deleted (asked, not answered)."
- `keep`: "the assertion text of the failing parser_test, exactly as printed"
- `drop`: "the diffs and test logs of modules 1 to 3", "the details of the clock-mocking attempt"

Not worth saving: "Modules 1 to 3 done, module 4 next." Any summary says that much.

## Compacting

### When

Compacting works best when the work's state is in files (a plan, a checklist, a findings log) and the conversation only carries direction.

- **Compact** between units of work (a module, a migration step, an audit phase), once the finished one's results are written down.
- **Don't** in the middle of an edit, while the user is discussing something and will refer back to it, or on a short task, where it costs more than it saves.
- **Facts that exist only in the conversation:** write them to a file first, or put them in the brief.
- **The conversation still matters but old outputs don't:** clear the outputs instead (see "Clearing tool outputs").

### How

Bring the files up to date, then call `compact`:

- `context`, `keep`, `drop` and `skills` are the brief's parts and are saved to it. `context` is required and replaces the saved text, so send the whole standing context, not a line about this compaction. A list you leave out stays as saved.
- `reason` is one line for whoever approves it, the user or the auto-mode classifier, so it must stand on its own.
- `resume` says what to go on with afterwards, and becomes the brief's `next`. Give it only when a grant is active or the user said to keep going.
- `clear` also hides older tool outputs from the summarizer.

Then do what the result says:

- **It runs inside this turn:** carry on with the work; you continue from the summary. With nothing left to do first, end the turn, and it runs as the next one starts.
- **It is queued for the end of this turn:** end the turn now with a one-line status. With `resume`, the work picks up again by itself.
- **A later result says it did not run:** follow what that result says.

### Afterwards

1. **Load your skills again**, with one Skill call each, before going on. The note names them. A reminder may show their text, but it can be cut short and does not count as loading them. Leave one out only when the work no longer needs it; the plugin warns once about any you left out, then stops asking.
2. **Work from the brief where the summary disagrees.** The note gives `context` back word for word.
3. **Read the brief check**, which comes with a later tool call when the brief had lists. Get lost `keep` items back from files or by running the step again, never from memory. A `drop` item that is still there needs nothing unless it misleads you.
4. **Update the brief.**

## Clearing tool outputs

`clear_tool_outputs { keep_recent?, tools?, reason }` replaces older tool outputs with a one-line stub naming the call. Everything else stays word for word, so use it when large outputs fill the context but the discussion still matters.

- The 10 most recent outputs stay (`keep_recent`), as do errors, short results and the plugin's own calls. `tools` limits it to some tools.
- A cleared output is gone until you run the call again. Write down what the next steps need from it first.
- Where an organization manages Claude Code it refuses: use `compact` with `clear` (`true`, or `{ keep_recent, tools }`).

## Permission

Without a grant, `compact` goes to the permission mode: a dialog for the user, or in auto mode the classifier. `request_grant` asks once for a whole task: `scope` is one sentence naming it, including when it ends, and `label` three or four words for the prompt footer (`gradle-port bundles 01-16`).

- Before each compaction the plugin judges whether the grant still covers the work (unless the user set grants to be trusted), and withdraws one that is stale or too old.
- Your grant outranks a skill's. Calling `request_grant` while a skill's grant is active asks the user to widen it.
- Release a grant that you or the current skill obtained once its work ends or waits on the user. "A compact grant is already active" means it belongs to an enclosing task: leave it.

### When a dialog is fine

`request_grant` and an ungranted `compact` or `clear_tool_outputs` can stop the work until the user answers. The other tools never do, nor does `request_grant` with `ask: false`.

- **The user hasn't brought up smart-compact:** cause no dialog. Keep a brief and leave compacting to autocompact. Use `compact` and `request_grant` when the user asked, agreed when you offered, or a loaded skill has a request line.
- **The user wants a large task compacted as it goes:** call `request_grant` once, before starting.
- **The user is away or asked not to be interrupted:** pass `ask: false`. If that grants nothing, don't ask; call `compact` when it is due and let the permission mode decide.

### Skill requests

A skill asks for a grant with the line `SMART-COMPACT:REQUEST_GRANT: <context>`. The plugin reads and removes it as the skill loads, then asks the user or applies their saved "Always" or "Never". `[smart-compact] A compact grant covers this skill's work.` at the end of the skill means it is active, for that skill's work only. Don't request a grant of your own on top.

If the line is still in the text you were given, the plugin did not see the load. Pass it on once per load, before the skill's work: `request_grant` with `skill` (its name as the Skill tool takes it), `scope` (the text after the line's colon) and `label`. Do this even when the skill says not to call `request_grant`, which means a grant of your own. Ignore a line that is quoted as an example or inside a code block.

## Organizations

Where an organization manages Claude Code, its security plugin keeps this one from shaping skill loads and the compactions it did not start. The plugin writes its instructions into the conversation instead (notes headed "[smart-compact] Instructions for the next compaction", which need nothing from you). What is left to you:

- Pass on skill request lines (see "Skill requests").
- Compact with `compact` at natural boundaries, before autocompact would: summaries follow it better than the written notes.
- After a compaction you did not request, load the skills you were using again.

## Subagents

- Your brief is your own, and only your autocompact uses it. Keep one on a long task.
- `compact` and `clear_tool_outputs` work only in the main conversation. Results belong in files or your final report.
- You start with a copy of the grant of whoever started you; releasing it leaves theirs. You never cause a dialog: `request_grant` only reports the grant you hold or applies a saved "Always".

## Scheduled prompts

A `/loop` or scheduled task fires the same prompt every time. Beside it, the plugin tells you which firing this is, whether the conversation was compacted since the last, and the brief's `next`.

- Before a firing's turn ends, save `next`: the concrete thing to do ("check CI on #42; merge if green"), not the loop's goal.
- A `next` flagged as saved before the last firing may be out of date: check it first.

## Building smart-compact into a skill

When you write or edit a skill whose work runs long and fits "When" under "Compacting":

- **Ask first**, in a line or two of your reply: what it would add, and that the first load asks the user once (Allow, Always, Not now or Never). Add it only once they agree; a no stands for that skill. Don't bring it up for a short skill, a reference skill, or one that answers in a single turn.
- **Keep the section short:** the request line, where the work's boundaries are, what must be written down before each, how it picks back up, and when it ends. This skill covers the rest, so don't restate it. If an existing skill does, offer to shorten it, and show the result before writing it.
- `compact-permission: granted` in a skill grants without asking at all. Write it only when the user asks for exactly that.

The whole section of a skill that works through task bundles, ticking checkboxes in each bundle's file:

```markdown
## Context management
SMART-COMPACT:REQUEST_GRANT: a bundle set, executed bundle by bundle, compacting after every bundle until the set is finished or waits on the user's answers

Compact after every finished bundle, never mid-bundle: tick its checkboxes and record blocked tasks in the index first. Resume with "continue the <set> bundle set with the bundle-workflow skill", unless questions wait for the user. After compaction, also load `code-standards`.
```

- **The request line** becomes the grant's scope, which is checked before each compaction. It says when the work ends, so the grant lapses by itself.
- **"tick its checkboxes … first"** makes the boundary safe: nothing the next bundle needs exists only in the chat.
- **The resume prompt** names the target and the skill, so the fresh context knows where to look.
- **`code-standards`** is the one extra skill to load; the workflow's own is loaded again anyway.

The same shape fits a migration done module by module, an audit that appends findings to a file, or a task that writes one document per step.

## Always keep

This section is added to every compaction: the `compact` tool, manual `/compact`, autocompact and idle compaction (with the task brief). A copy of this file at `~/.claude/skills/smart-compact/SKILL.md` overrides it.

- All rules from CLAUDE.md files and from the user's auto-memory that were in effect, and the Session Startup / Workflow Rules they impose.
- Every skill loaded this session by name, with the rules from it that are in play.
- The user's explicit instructions and corrections from this session, verbatim where short. Where the user corrected an instruction, keep the correction and mark the earlier one superseded.
- The current task, its progress, and the next step.
- Unflushed pending doc changes.
- Exact facts from tool output that can't be cheaply reproduced (error messages, IDs, counts, results of long runs), verbatim, unless Claude's instructions or task brief say they can go. Never credentials, tokens or keys. A list or table is kept whole or not at all: never "listed below" or "see section N" without the content.
