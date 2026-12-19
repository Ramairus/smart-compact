# smart-compact

A Claude Code plugin that lets Claude compact its own context, with your approval, and applies the same "always keep" rules to every compaction: Claude's own, manual `/compact`, autocompact, and idle compaction.

## What a brief changes

Claude keeps a task brief: what the next summary must keep and what it must leave out. In benchmarks on one long debugging session (about 153K tokens, Haiku, manual `/compact`, 3–6 runs per arm), a keep-and-drop brief changed what the summary held:

| In the summary after compaction | no plugin | plugin, no brief | keep-and-drop brief |
| --- | --- | --- | --- |
| 14 failing test ids, as printed | 67% | 55% | **99%** |
| a 12-column schema | 70% | 61% | **100%** |
| one config line, character for character | 67% | 17% | **100%** |
| an abandoned experiment (should go) | 100% | 100% | **0–17%** |
| a deploy window the user corrected (should go) | 100% | 100% | **0–33%** |
| a finished, unrelated chore (should go) | 100% | 100% | **33%** |
| summary length (words) | 1,585 | 1,482 | **1,280** |

A brief written as a status report ("tried X, reverted it") changed nothing: it has to say what to keep and what to leave out. Long lists still wear down over repeated compactions, so whatever must outlive several belongs in a file.

Claude writes such a brief itself. In a follow-up run (December 2026, 3 runs per arm), Claude saved its own brief from the same conversation, told nothing about what would be graded. A Haiku subagent stood in for the compaction. Each self-written brief:

- named the test ids, the rule, the schema, the config line and the corrected deploy window to keep, and kept 5.7 of 6 such targets on average (no brief: 5.3, the hand-written brief: 6);
- cut the summary from 2,118 to 1,351 words;
- dropped every detail of the abandoned test run.

It kept a deliberate one-line trace of each dropped item ("the timezone fix was a dead end, don't retry it"; "supersedes the Tuesday window"), so only the hand-written brief, which says "nothing about X", removed all six.

## Install

```
/plugin marketplace add Ramairus/smart-compact
/plugin install smart-compact@smart-compact
```

## What it adds

- **Tools:** `compact`, `set_compact_brief`, `get_compact_brief`, `clear_tool_outputs`, `context_fill`, `request_grant`, `release_grant` (as `mcp__smart-compact__*`). `get_compact_brief` gives Claude back the brief it saved, part by part, word for word, with its age: after a compaction it checks what the brief says there instead of trusting the summary. A compaction runs inside the turn where it can: the plugin lowers the autocompact window for Claude Code's own process (`CLAUDE_CODE_AUTO_COMPACT_WINDOW`, nothing written to your settings) to just under the current fill, so autocompact runs before Claude's next request and the turn goes on from the summary, with no resume prompt (where an organization's setup passes the plugin's compaction hook over, the instructions go in with the call's result and the window goes down a step later, so the summary reads them); the window goes back as soon as the compaction shows. If the turn ends first (Claude had nothing left to do), the window stays lowered and the plugin starts the next turn at once with its short resume prompt, so autocompact runs before that turn's first request. No `/compact` row appears for it; with nothing to resume, Claude ends that turn without a reply. While it is lowered, a subagent of the same session past that threshold may compact too. Where it can't (autocompact off, a window that won't go that low, or no compaction came at the next turn either), the compaction runs after the turn ends, as before. It goes to your permission mode (your dialog, or the auto-mode classifier) unless a grant is active and still applies.
- **Mid-turn compaction:** autocompact already runs mid-turn without stopping the work, and idle compaction summarizes a session left idle for about an hour. Claude keeps a task brief with `set_compact_brief`: its own standing context, and lists of what the summary must keep and leave out. The plugin adds it to both, so what Claude knows survives. A toast says when one carried Claude's brief. You set when it runs with the autocompact window (`/autocompact`, `autoCompactWindow` in settings, or `CLAUDE_CODE_AUTO_COMPACT_WINDOW`). After the first autocompact, once that turn ends, the plugin offers to lower the window, unless you already set one. It asks once (or after an autocompact in a later session if you pick "Ask later") and applies your choice through `/autocompact`.
- **A brief in parts:** `set_compact_brief` takes its parts one at a time, and a part left out stays as saved (`""` or `[]` clears it):
  - `context`: the standing context (what the task is, what was decided and why, constraints). It goes to every summarizer, and after every compaction Claude's note gives it back word for word, so it never depends on the summary.
  - `keep` and `drop`: named items the next summary must carry ("the 14 failing test ids from the first run, as printed") or leave out ("the abandoned regex approach"). A drop item leaves no trace: a line worth keeping (a dead end not to retry) goes in `context`, and a superseded value isn't repeated in the brief at all, only the current one is given. For the summarizer only; `compact` takes them too.
  - `next`: one line for the next scheduled firing, and the `resume` of a `compact` call. `skills`: skills to load again after a compaction.
  - `keep_on_clear`: off unless you turn it on. Then a `/clear` carries the brief, its next step and skills (not the keep and drop lists, which name a conversation that is gone) into the session that follows.
- **Brief check:** after a compaction whose brief has keep or drop lists, a fast model (`briefCheck`, Haiku by default) compares the summary with them a second later, beside the work. It must quote where each kept item is, and the plugin checks the quote is really in the summary, so a paraphrase doesn't count as kept. You get a one-line toast (`Brief check: 4/5 kept · 1 lost`); Claude gets a note at its next tool call listing what was lost or only partly kept and what should have gone but is still there, so it can get those back from files or by running them again. `/compact-brief` shows the last report.
- **Clearing tool outputs:** `clear_tool_outputs { keep_recent?, tools?, reason }` takes older tool outputs out of the conversation without summarizing it. Each cleared result becomes a one-line stub naming the call (`[Output cleared by smart-compact: Read src/big.ts, about 500 tokens. Run it again if you need it.]`); everything else stays word for word: your messages, Claude's, the reasoning and the `keep_recent` (default 10) most recent outputs. Errors, the plugin's own calls and results under about 150 tokens stay too. It runs inside the turn where it can, otherwise when the turn ends, and you get a toast with what it freed. It is allowed without asking. With the `managed` option on (an organization's setup passes the plugin's compaction hook over), it refuses and points at `compact { clear }`: a summary told to leave those outputs out, which `compact` takes anywhere (`clear: true` or `{ keep_recent, tools }`).
- **Context fill:** `context_fill { top? }` tells Claude how full its context is: tokens in use of the window, how far off autocompact is, what fills it as `/context` counts it, the largest tool outputs still whole (with how many results ago), and what `clear_tool_outputs` would free. No model call, always allowed. In a subagent it reports the subagent's own tokens and window. Other plugins get the same figures from `await $.smartCompact.fill({ top?, agentId? })` (typed in `types/index.d.ts` as `SmartCompactFill`), and can hook the `smartCompact.fill` event.
- **Skill grants:** a skill asks for a grant with one line anywhere in its body:

  ```
  SMART-COMPACT:REQUEST_GRANT: <short context for the grant>
  ```

  The plugin reads that line itself each time the skill loads, so it doesn't depend on Claude calling a tool, and removes it from what Claude reads. The first time, you're asked: `Allow` (this load), `Always for <skill>`, `Not now`, or `Never for <skill>`. `Always` and `Never` are saved for this project, across sessions: later loads grant without asking, or are refused without asking. `/compact-brief` lists the project's saved choices with a Remove button each; removing an `Always` also ends that skill's active grant, and removing a `Never` makes the skill ask again. The older line `compact-permission: granted` still grants without asking.
- **Organizations:** where an organization manages Claude Code (Team and Enterprise machines with managed settings), Claude Code's built-in security plugin runs first and doesn't let a plugin you install yourself shape a skill load or a compaction it didn't start. The `managed` option (below) tells the plugin so: the first time it finds managed settings it turns the option on and says so, once. With it on, the plugin reaches those compactions another way:
  - a `/compact` you type carries the "Always keep" rules and Claude's brief in its arguments, with your own text last;
  - the rules and brief are written into the conversation (beside a prompt or a tool result, which you don't see), where the summary picks them up: once between compactions, and again with each new brief, in the result of the call that saves it. Autocompact leaves the exchange that sets it off out of the summary, so a copy written any earlier is read;
  - after a compaction it didn't shape, Claude's note gives the brief back word for word, so nothing in it depends on the summary.

  For skill loads, the bundled skill tells Claude what to do: when a loaded skill still shows its request line, Claude passes it on with `request_grant { skill, scope, label }`, and the plugin applies your saved Always or Never, or asks, exactly as on load. Nothing needs to change in your organization's settings. With the option off, none of this runs: the plugin's own hooks do the work. Turn it off if your organization enables the plugin itself (`enabledPlugins` in its managed settings); the plugin doesn't turn it on a second time.
- **No unwanted dialogs:** `request_grant { ask: false }` never opens a dialog: only an active grant or a saved Always applies. The skill tells Claude to use it when you asked it to work on its own, mid-way through a large task, and in subagents.
- **Subagents:** a subagent keeps its own brief with `set_compact_brief`, and its own autocompact gets the "Always keep" rules, that brief and the skills it loaded, then a note in its own conversation. Where an organization manages Claude Code, its autocompact isn't handed any of that, so the plugin puts the rules and its skills into its conversation at its first tool call (its brief is there already, as its `set_compact_brief` calls), and within three tool calls of an autocompact gives the brief back and restates the rules, beside a tool result. It gets brief reminders on its own count. It starts with its own copy of the grant held by whoever started it, and never asks you: a skill it loads grants only that subagent, and only through a grant it already holds or your saved Always. `compact` refuses in a subagent, since Claude Code lets a plugin compact only the main conversation; a subagent is compacted by autocompact alone.
- **Headless sessions:** in an Agent SDK session, or `claude -p --input-format stream-json`, `compact` works as in the terminal: Claude Code runs a plugin's compaction there as a `/compact` command, with the same instructions, and the work resumes afterwards. A one-shot `claude -p "..."` run ends with its turn, so a compaction queued in it is dropped (one line in the debug log).
- **Grants never downgrade:** a grant you gave through `request_grant` covers the session's task and outranks a skill's. A skill loaded while it's active keeps it and doesn't ask. `request_grant` while a skill grant is active asks to widen it. A skill's grant gives way to the next skill that requests one.
- **Grants that expire:** a grant from you or from a skill doesn't hold forever. Before each compaction under a grant, the session model judges from the conversation whether the grant still covers the current work, and withdraws it if not. Grants also lapse after a set number of turns. While a grant is active, the prompt footer names its task in a few words (`smart-compact: gradle-port bundles 01-16`).
- **Resume and /clear:** the main conversation's grant and brief belong to its session. They're saved under the session id as they change, and `/resume` or `claude --resume` brings them back, with the skills it had loaded. `/clear` starts a new session without them, unless the brief has `keep_on_clear` on (see "A brief in parts"); resuming the session from before the `/clear` brings its grant and brief back. A grant brought back by a resume is still checked before each compaction and still lapses after `grantMaxTurns`. Subagents, a queued compaction and scheduled-prompt counts start over. The 20 most recently saved sessions are kept.
- **Scheduled prompts:** a `/loop` or scheduled task fires its original prompt every time. The plugin leaves that text alone and tells Claude, beside it, which firing this is, how long since the last, whether the conversation was compacted since, and the next step Claude saved with `set_compact_brief { next }`.
- **Quiet transcript:** the plugin's tool calls show as their name and one short line (`Brief saved · /compact-brief to show`). Scheduled prompts show as one dim row in the same style; ctrl+o shows them in full. Claude Code doesn't let a plugin restyle rows it produced itself, so the plugin keeps those rows short instead: the prompt that resumes work after a compaction reads "Continue after compaction." (what to resume with reaches Claude in a note you don't see), and in the desktop app or another SDK host, where the plugin's fallback compaction (autocompact off, say) runs as a `/compact` command, the command carries one line while its instructions sit beside the `compact` call, out of sight. `/compact-brief` opens a pane with the current brief, grant scope, saved skill choices and the last brief check, even while Claude is working; Esc closes it. In it you can edit the brief text and next step, add or remove keep and leave-out items, and turn carrying across `/clear` on or off. Without the pane: `/compact-brief keep <item>`, `drop <item>`, `next <step>`, `clear keep|drop|next|all`, `carry on|off`. Claude doesn't see the pane; after you change the brief, it gets a note with the brief as you left it at its next tool call or prompt.
- **Brief reminders:** while a grant is active or a brief is saved, Claude gets a reminder you don't see after a run of tool calls with no new brief, asking whether a compaction now would keep what the next step needs and leave out what no longer matters.
- **Skill:** `smart-compact`, which tells Claude when and how to compact. Its `## Always keep` section is added to every compaction, including exact facts from tool output that can't be cheaply reproduced (never credentials). Claude's instructions or brief can say an item can go (long tool output that no longer matters, an abandoned approach, say), and the summarizer is told they win: it leaves such items out everywhere, the list of user messages included, without a note that it did, and keeps the rest of the same output. To use your own rules, copy it to `~/.claude/skills/smart-compact/SKILL.md` and edit it.

After a compaction, Claude is asked to load again, with its own Skill calls, the skills it had loaded and any its brief lists (`set_compact_brief { skills }`). A plugin can't load a skill into Claude's context itself, so this stays Claude's call: it may leave out a skill the work no longer needs. If it goes on working without some of them, it gets a warning naming them, once, and you see a short one: "Claude didn't reload all of its skills: pdf".

## Options

Set in `/config` or under `pluginConfigs` in settings:

| Option | Default | Meaning |
| --- | --- | --- |
| `grantCheck` | `judge` | `judge`: check each grant against the conversation before using it. `trust`: an active grant always applies. |
| `grantMaxTurns` | `30` | Turns after which a grant lapses whatever the check says. `0` for no limit. A skill renews its own grant when it is loaded again. |
| `briefReminderCalls` | `25` | Tool calls with no new brief before Claude is reminded to update it. `0` to turn off. |
| `briefCheck` | `haiku` | The model that checks the summary against the brief's keep and drop lists after a compaction (an alias or a model id), or `off`. One short call per compaction that has lists, beside the work. |
| `reloadPatience` | `0` | After a compaction, other tool calls Claude may make before it is warned about skills it hasn't loaded again. `0` warns at the first. |
| `managed` | `off` | `on`: the plugin leaves out the compaction and skill-load hooks an organization's security plugin passes over, so Claude Code stops saying at every compaction that they were skipped, and works around them. `off`: those hooks do the work, and no workaround runs. The first time the plugin finds managed settings it turns this on itself (through `claude plugin configure`, saved to your user settings) and tells you; after that the option is yours, and one you turn off stays off. |

## Develop

```
claude plugin validate .
claude plugin test .
```

## License

[MIT](LICENSE)
