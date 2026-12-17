# TODO

Status: `todo` · `doing` · `blocked` · `idea` (not approved yet). Done items are removed.

Decisions (user):

- Carrying the brief and skills across `/clear` is opt-in, not the default.
- Headless `claude -p` is refused on this account, so experiments run as Claude Code subagents.
- No commits or pushes unless asked.

## Housekeeping

| Item | Status | Notes |
| --- | --- | --- |
| Commit the uncommitted work | todo | B.1, B.2, B.3, C.1, C.3, `get_compact_brief`, the SKILL.md rewrite, CLAUDE.md. Waits on the user. |
| Live test of the stubbing route | blocked | `clear_tool_outputs` with the plugin's hook running, which needs a machine no organization manages. Steps: `experiments/live-test.md`, started with `claude --plugin-dir .`. The managed routes are tested live. |

## Experiments (approved)

| Id | Item | Status | Notes |
| --- | --- | --- | --- |
| B.5 | Experiments that show the brief controls the summary and the context | blocked | The experiments under "B.5 experiments". 1 and 2 need real compactions, which subagents can't run (`compact` refuses in a subagent, `claude -p` is refused); 3–5 need a live session too. |

## Ideas (not approved yet)

| Id | Item | Notes |
| --- | --- | --- |
| A.2 | Clean restart from the brief | Compaction with no summarizer: the brief, the rules, the last exchanges. |
| A.3 | A subagent's brief in its report | A subagent's brief comes back to the parent with its report. |
| A.6 | Promote decisions to memory at session end | |
| B.4 | Next step in the footer | |
| B.6 | Brief kept as a file outside the repo | `~/.claude/projects/<project>/briefs/<session>.md`: the user can open and edit it, and the plugin keeps the brief's lifecycle. |
| B.7 | Whether the standing brief still goes to the summarizer | It is given back word for word after every compaction. Sending it costs little and keeps the summary on task; leaving it out makes the summary shorter. |
| C.2 | Spill large tool results to a file as they're written | `session.append` on `door: "tool-result"`. Opt-in. |

## B.5 experiments

Goal: show, with numbers, that Claude can steer what a compaction produces and what the context holds.

**What exists:** `verbatim.py`, `keepdrop.py` (hand-written briefs, manual `/compact`, Haiku, one seed, two compactions) and `selfbrief.py` (Claude writes its own brief); results under `experiments/results/`, the headline in README.

1. **The routes people actually hit** (`routes`). Same seed and brief through: `session.compact` hook (personal setup), autocompact (window lowered), the `compact` tool in-turn, idle precompute. Today only manual `/compact` is measured. Needs a non-managed machine for the hook route.
2. **Context, not just text** (`context`). Tokens in the context after each compaction per arm, from `/context` or the transcript's usage. Headline: "a keep-and-drop brief leaves X% fewer tokens and loses none of the keeps". With `clear_tool_outputs`: tokens after clearing against after a summary, and whether the conversation's own wording (a user's exact phrasing, a decision's reason) survives.
3. **Behaviour after the compaction** (`task`). Replace the recall probe with a task: fix the next failing test, which needs a kept fact (a test id, the upstream line). Measure success, and tool calls spent re-deriving what the summary lost.
4. **Three or four compactions** (extend keepdrop). Lists decayed at the second. Arms: brief only · brief + the list in a file the brief points to · brief + the brief check giving missing items back. Proves (or not) that the check stops the decay.
5. **`get_compact_brief` after compaction** (cheap). Ask Claude what its brief said: word for word with the tool, paraphrased from the summary without it.

**Grading:** markers stay the primary grade. The brief check's model is a second grader for items markers can't catch (a paraphrase, a reason), validated against the markers first.

**Cost guide** (Haiku, from the Dec runs): about $1.50 per keepdrop-style run. Routes at 4 routes × 3 runs ≈ $18; four compactions at 3 arms × 3 runs ≈ $25.
