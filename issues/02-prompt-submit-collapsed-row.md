# [FEATURE] `$.prompt.submit({ summary })`: let the engine draw a plugin's prompt as one collapsed row

_Draft for anthropics/claude-code. Observed on the terminal with Claude Code 2.1.302 and 2.1.332 (Windows 11). The desktop app was not tested, see below._

### Preflight Checklist

- [x] I have searched existing requests and this exact feature hasn't been requested yet
- [x] This is a single feature request (not multiple features)

### Problem Statement

Plugins submit prompts the model needs, but the user rarely needs to read them in full: a resume after compaction, a scheduled check-in, or a relay of another session's result. Each one shows in the transcript as a full user-message row under "The <plugin> plugin sent a message", however long it is.

A plugin can't quiet its own row. The engine skips a plugin's `ui.render` hooks for rows its own code produced ("re-entry"). On 2.1.332 the debug log shows `hooks module <plugin> ui.render skipped: re-entry (the plugin's own code raised it; origin <plugin>)` for every draw of the row. A 30-line prompt submitted by a test mod was drawn in full, and its own `UserMessage` hook never ran. #102069 documents the same rule for `prompt.submit` and `command.run`. The rule makes sense (a plugin restyling its own output is hard to audit), so this asks for an engine-drawn form instead of an exception.

### Proposed Solution

An optional `summary` on `$.prompt.submit`:

```ts
await $.prompt.submit({ text: longPrompt, summary: 'Resumed after compaction' })
```

- The engine draws the row as one dim line, the way it draws a collapsed tool call: `● Resumed after compaction (smart-compact)`. On the terminal, a hint `ctrl+o to show` follows.
- ctrl+o (or verbose mode) expands it to the full text, as it does for tool results. #101803 reports channel messages whose expanded view loses the content; this one should expand properly.
- The model reads `text` unchanged.
- The engine draws the row, so the re-entry rule stays as it is, and the plugin's name is always shown.
- The same `summary` would serve Remote Control and the desktop app, which today show plugin prompts raw (#110531) or don't paint `UserMessage` rewrites at all (#102067).

### Alternative Solutions

- **Restyle with a plugin's own `ui.render` hook:** skipped by the re-entry rule for the plugin's own rows.
- **Let another plugin restyle it:** works, but it means shipping two plugins to draw one row.
- **`session.append` instead of a prompt:** appended rows aren't drawn, but they're held until the next prompt and don't start a turn, so they can't resume work.

### Priority

Low to medium: this is noise, not breakage. But every plugin that submits prompts produces it, and long ones push the user's own conversation off screen.

### Feature Category

Plugins / hooks API, Terminal UI

### Use Case Example

smart-compact compacts, then submits "Continue after compaction: <what to do next>" so the work goes on. The user should see one dim row saying the work resumed, and should open it with ctrl+o only if they want the details.

### Additional Context

- **Possible surface difference:** #111361 reports that on desktop 6.6395.0 a mod's own `UserMessage` hook *did* draw a one-line row for its own `$.prompt.submit` prompt, and that 6.6395.1 stopped. Either the rule differs by surface, or it changed. An engine-drawn `summary` avoids depending on it.
- **Closest request:** #104867 asks for long Stop-hook feedback collapsed by default, expandable, with an optional summary. It's the same pattern for a different row.
- **Precedent:** #31595 moved async hook output to verbose/ctrl+o only.
- **Related:** #102069 (re-entry for `prompt.submit`), #102067 (desktop doesn't paint `UserMessage` rewrites), #110531 (Remote Control shows plugin prompt wrappers raw), #99417 (silent consume in `prompt.submit`), #99169 (no echo for plugin `/color`).
