# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A Claude Code plugin (a "mod") that lets Claude compact its own context with the user's approval, and adds the same "Always keep" rules plus Claude's task brief to every compaction: the `compact` tool, manual `/compact`, autocompact and idle compaction. README.md is the user-facing spec of its behavior; keep it in step with code changes.

## Commands

```powershell
claude plugin validate .
```

```powershell
claude plugin test .
```

- `validate` checks the manifests in `.claude-plugin/`, the skill and the hooks config.
- `test` runs every `*.test.ts` under the folder, each file in its own child process with the `claude-code/testing` kit. It has no option to run a single test: to focus on one, temporarily narrow the file or copy the test into a scratch `*.test.ts`.
- Both should pass before a PR (CONTRIBUTING.md); logic changes get a test in `tests/`.
- `.claude-plugin/types/` (the `claude-code` engine typings that `tsconfig.json` extends) is generated and gitignored; don't edit it.

## Layout

- `hooks/hooks.json` loads one module, `hooks/register.tsx`, which holds all of the plugin's logic.
- `types/index.d.ts`: the shared types, the `PluginState['smart-compact']` declaration, and the `smartCompact` noun other plugins call (`SmartCompact*` types, declared on `EngineInterface`). Adding a state atom in `register.tsx` means adding its key here too.
- `skills/smart-compact/SKILL.md`: the bundled skill that tells Claude when and how to use the tools. Its `## Always keep` section is read at runtime and added to every compaction (a user copy at `~/.claude/skills/smart-compact/SKILL.md` overrides it).
- `.claude-plugin/plugin.json`: the version and the `userConfig` options (`grantCheck`, `grantMaxTurns`, `briefReminderCalls`, `reloadPatience`, `briefCheck`, `managed`), which `register()` reads from `options`. A new option needs an entry here, a default in `register()`, and a row in README's Options table.
- `experiments/`: Python benchmarks of what a compaction keeps and drops (see below).
- `issues/`: drafts of feature requests for anthropics/claude-code about engine limits the plugin works around. Not code.

## Architecture of `register.tsx`

- **Top half: pure, exported helpers** (instruction composition, grant-request parsing, window arithmetic, note texts, verdict parsing, snapshots). Tests import these directly. Put new logic that can be pure here and export it.
- **State** lives in engine atoms (`atom({ plugin: 'smart-compact', key })`), read and written with `read`/`update`. Most per-loop maps are keyed by agent loop: `MAIN` (`''`) for the main conversation, a subagent's `agentId` otherwise (see `withLoop`, `grantOf`, `briefOf`). Subagents get their own grant, brief, skills and call counts, and never open a dialog.
- **`register(on, options)`** at the bottom wires engine events (`session.start/end`, `prompt.submit`, `tool.call`, `tool.check`, `turn.step`, `turn.complete`, `skill.prompt`, `session.compact`, `agent.spawn`, `command.run`, `ui.render`, `ui.log`). The seven tools (`compact`, `set_compact_brief`, `get_compact_brief`, `clear_tool_outputs`, `context_fill`, `request_grant`, `release_grant`) are registered at `session.start` via `$.tool.register`, and `/compact-brief` via `$.command.register`.
- **API for other plugins:** `engine.create` adds the noun `smartCompact` to `$`; its method `fill` is an event (`smartCompact.fill`) answered by the plugin's own hook, since the loader refuses handing `next(e)`'s value to a closure. The test kit's `$` carries only the engine's own nouns, so the call itself has no test; `readFill` is tested through `context_fill`.
- **Brief check:** after a compaction whose brief has keep/drop lists, `startCheck` runs one `$.model.complete` call (`briefCheck` option) beside the work; quotes it returns are verified against the summary (`parseCheck`). The report is a toast for the user and a note for Claude.
- **Clearing tool outputs:** `clear_tool_outputs` and `compact { clear }` stub older results (`clearOutputs`); the `session.compact` hook answers with the stubbed conversation itself, no summary (`clearCompaction`).
- **Compaction routes**, in order of preference:
  1. In the turn: lower `CLAUDE_CODE_AUTO_COMPACT_WINDOW` for this process to just under the current fill (`arm`/`disarm`, `armWindow`) so autocompact fires before Claude's next request, then restore it once the compaction shows. If the turn ends first, the lowered window carries to the next turn, which the plugin starts with a short resume prompt.
  2. After the turn: `$.session.compact` (`runPending`, with retries); headless sessions get a `/compact` command instead.
  - Autocompact can also be put off by one request (`deferCompaction`, raising the window or setting `DISABLE_AUTO_COMPACT`) so the step that saved a brief lands in the summary.
- **Organization-managed Claude Code**: a security plugin passes over this plugin's `session.compact` and `skill.prompt` hooks. The `managed` option (`off`/`on`, the module variable `managed`) alone decides: off, both hooks are registered and no workaround runs; on, they are left out and the plugin writes its instructions into the conversation beside prompts and tool results (`standingNote`, `freshNote`), adds them to a typed `/compact`'s arguments, and gives the brief back in a note after a compaction it didn't shape. It detects a compaction by fingerprinting the conversation's opening message (`headOf`, `replacedHead`). `orgSetup` turns the option on once, the first time it finds managed settings (a `$.store` marker keeps it from doing so again), and toasts `ORG_NOTICE`.
- **Grants**: from `request_grant` or a skill's `SMART-COMPACT:REQUEST_GRANT:` line (parsed by `parseGrantRequest`, which also strips it from what Claude reads). A user grant outranks a skill's. Before each use under `grantCheck: judge`, a `model.fork` judges whether it still covers the work; grants also lapse after `grantMaxTurns`. Per-project Always/Never choices live in `$.store`.
- **Persistence**: grant, brief and loaded skills are snapshotted in `$.store` under `session:<id>` (`persist`/`restore`, the 20 most recent kept) so `/resume` brings them back.

## Tests

`tests/compact.test.ts` uses `test(name, [{ options }], async ($, on) => …)` from `claude-code/testing`. Engine calls the plugin makes (`model.fork`, `session.messages`, `session.usage`, `env.get`, `fs.read`, `ui.toast`, `session.append`, …) are stubbed with `on(...)` handlers; the `forks` helper near the top of the file sets up the common ones and records toasts, notes and judge calls.

## Wording is behavior

Tool descriptions, notes, reminders and SKILL.md are prompts that Claude or the summarizer reads, and their wording is tuned (several releases are wording-only). Change it deliberately, keep README, SKILL.md and the strings in `register.tsx` consistent, and measure larger changes with the benchmarks.

## Benchmarks (`experiments/`)

Headless `claude -p` runs that seed one conversation, fork it per arm and grade summaries by marker strings. They cost real money (about $0.30 per `verbatim.py` run, $1.50 per `keepdrop.py` run), so run them only when asked. Run Python with `-I`. `--dev` (keepdrop) uses the plugin from this checkout instead of the installed copy. Results go to the gitignored `experiments/results/`. Details in `experiments/README.md`.

## Releases

The version is in `.claude-plugin/plugin.json`. Release commits are titled `<version>: <summary of changes>`.
