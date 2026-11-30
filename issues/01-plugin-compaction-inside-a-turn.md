# [FEATURE] Let a plugin compact at the next safe point inside a turn, not only between turns

_Draft for anthropics/claude-code. Observed on Claude Code 2.1.302 and 2.1.332 (Windows 11, terminal and stream-json), and 2.1.330 in the desktop app._

### Preflight Checklist

- [x] I have searched existing requests and this exact feature hasn't been requested yet
- [x] This is a single feature request (not multiple features)

### Problem Statement

`$.session.compact()` runs "between turns" and rejects while a turn runs. The natural caller is a model-facing tool: the model notices it has finished a phase and calls a plugin tool to compact. That call always arrives mid-turn, so the plugin has to:

1. queue the compaction and tell the model to end its turn;
2. wait for `turn.complete`, then call `$.session.compact`;
3. submit a resume prompt with `$.prompt.submit` so that the work continues.

That costs an extra model round trip and a visible "plugin sent a message" row for every compaction. Because the plugin's render hooks are skipped for rows its own code produced, it can't quiet that row either (see #102069). A model that keeps working after the tool call, instead of ending its turn, also delays the compaction indefinitely.

The engine already compacts inside a turn: autocompact runs just before the next request when the context is over its threshold (routing through "reactive", on 2.1.332), and idle compaction swaps in a precomputed summary when the next input arrives. Plugins can't ask for that same point.

Headless sessions (`-p`, stream-json, SDK hosts such as the desktop app) are the same problem in a sharper form: `$.session.compact` there always rejects with "not available in a headless (-p / SDK) session yet: compaction here runs inside a turn" (#105472, #102278). The workaround that works today, `$.command.run({ command: 'compact', args })`, also waits for the turn's end, reads `trigger: "manual"`, and shows as a user-typed `/compact` with the plugin's whole instructions in `<command-args>`.

### Proposed Solution

An option on the existing call:

```ts
await $.session.compact({ instructions, at: 'next-request' })
```

- `at: 'next-request'` (or `'boundary'`) is allowed while a turn runs. The engine compacts at the point where autocompact would: after the current tool results are in, before the next model request. Then the turn continues on the compacted conversation, with no resume prompt.
- The call resolves once the compaction stands (or with `{ skip }` if a hook vetoes it), like today.
- `trigger` stays `"plugin"`, and `session.compact` hooks see it as they do now.
- The same call works in headless sessions, since compaction there "runs inside a turn" already.
- Without `at`, the current between-turns behaviour is unchanged.

### Alternative Solutions

- **Between-turn support in headless mode only (#105472):** this fixes headless, but keeps the queue, end-turn and resume-prompt dance everywhere.
- **`$.command.run('compact', args)`:** works in a live headless session, but runs at turn end, reads as `manual`, and puts the instructions in the transcript as typed command arguments.
- **A built-in model-callable compact tool (#19877, #96713, #110415):** this would also do it, but a plugin API keeps policy (grants, judges, instructions) in plugins.

### Priority

Medium. Plugins that keep long sessions inside a context budget work today, but every compaction costs a round trip and a visible row.

### Feature Category

Plugins / hooks API

### Use Case Example

smart-compact gives Claude a `compact` tool, which runs only under a grant the user approved. When Claude finishes "bundle 3 of 7", it calls `compact` with what to keep. Today it then has to end its turn, the plugin compacts, and it submits "Continue after compaction: bundle 4". With `at: 'next-request'`, the tool would return, the engine would compact before Claude's next request, and Claude would carry on with bundle 4 in the same turn.

### Additional Context

- **Prompt cache:** #93732 raised that a compaction mid-session rebuilds the cache. Any compaction does that, including today's between-turn one. Compacting at the next request instead of after a resume prompt rebuilds it once and saves the resume prompt's request.
- **Mid-turn compaction already exists:** #77509 documents autocompact firing at turn starts, and on 2.1.332 a compaction runs reactively inside a turn.
- **Related:** #105472 (headless `$.session.compact`), #102278 (refused in the desktop app), #19877 (canonical "Claude-invocable /compact"), #96713, #110415, #100533 (let a hook request `/compact`), and #24606 (closed `compact()` request).
