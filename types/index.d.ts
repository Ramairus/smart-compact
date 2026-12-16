// `turn` is the main-loop turn count when the grant was given or renewed.
// `label` is the three or four words the prompt footer shows.
export type Grant = { scope: string; label?: string; source: string; turn: number }

// Claude's task brief, in parts that are set one at a time. `context`: the standing context
// (the task, decisions and why, constraints), given back word for word after every compaction.
// `keep` and `drop`: named items the next summary must carry, or leave out; for the summarizer only.
// `next` is what the next scheduled firing should start with; `skills`, skills to load again
// after a compaction besides those the loop had loaded. `keepOnClear`: a /clear carries the
// brief, its next step and skills (not keep or drop) into the session that follows; opt-in.
export type Brief = {
  context: string
  turn: number
  keep?: string[]
  drop?: string[]
  next?: string
  skills?: string[]
  keepOnClear?: boolean
}

// What the check after a compaction found, comparing the summary with the brief's keep and drop
// lists: `turn` is the main-loop turn it ran in; `error` when it could not run.
export type CheckReport = {
  turn: number
  kept: string[]
  partial: { item: string; missing: string }[]
  lost: { item: string; missing: string }[]
  leftover: string[]
  error?: string
}

// What one set_compact_brief (or compact) call changes: a part left out stays as saved; an empty
// string or list clears that part.
export type BriefPatch = {
  context?: string
  keep?: string[]
  drop?: string[]
  next?: string
  skills?: string[]
  keepOnClear?: boolean
}

// The skills a compaction left a loop to load again, those of them its brief named, and the
// loop's other tool calls since; past a few with skills still missing, it is warned once.
export type Owed = { skills: string[]; brief: string[]; calls: number }

// One scheduled prompt's firings this session: how many, and the time (ms), main-loop
// turn and compaction count at the last one.
export type Firing = { count: number; at: number; turn: number; compactions: number }

// `written`: the instructions are in the conversation, beside the compact call (unless the
// session was known not to be headless). `carried`: a turn ended before it ran, so the window
// was lowered for the next turn's first request.
// Which tool outputs a compaction clears: all but the `keepRecent` most recent results, of `tools` only
// when given.
export type ClearSpec = { keepRecent: number; tools?: string[] }

// `clear`: the summarizer reads those outputs as one-line stubs; with `clearOnly` there is no summary,
// and the conversation stays with them stubbed.
export type PendingCompact = {
  instructions: string
  resume?: string
  written?: boolean
  delayed?: boolean
  carried?: boolean
  clear?: ClearSpec
  clearOnly?: boolean
}

// A lowered autocompact window: the variable's value before (absent when it was unset), the
// compaction it is for, and the main loop's step index and message count when it was lowered.
export type Armed = { prior?: string; job: PendingCompact; step: number; count: number }

// One main-loop step's tool results, in estimated tokens, whether one of them carried a fresh copy
// of the plugin's instructions (a step that brings an autocompact keeps them out of the summary), and
// whether switching autocompact off was tried in it and did not take.
export type StepAdds = { index: number; tokens: number; note: boolean; offTried?: boolean }

// An autocompact put off by one request so the step that saved a brief is summarized: the variable
// changed (the window raised, or autocompact switched off), its value before, and the step.
export type Deferral = { how: 'window' | 'off'; prior?: string; step: number }

// The main loop's latest step this turn (-1 before the first) and how many messages it carried
// (the last turn's latest, before the first: a turn's first request is compared with it).
export type Steps = { index: number; count: number }

// The main conversation's context fill at the last reading, and the highest since its opening
// message was last compared.
export type Fills = { last: number; peak: number }

// One project's answers to skills' grant requests that hold for every load.
export type SkillChoices = { always: string[]; never: string[] }

// What a resume of one session brings back of the main conversation's state, kept in the
// store under its session id; `at` (ms) is when it was last saved, for pruning.
export type SessionSnapshot = {
  at: number
  turns: number
  grant?: Grant
  brief?: Brief
  skills: string[]
  invoked: string[]
  shown: Record<string, string>
}

// One tool output still whole in the conversation: the call in a few words (`Read src/big.ts`),
// its tool, its estimated tokens, and how many tool results came after it (0: the latest).
export type SmartCompactOutput = { call: string; tool: string; tokens: number; ago: number }

// What `$.smartCompact.fill()` and the context_fill tool report about a conversation's context.
// `tokens`: the input the last response was answered over (absent before the first response).
// `window`: the model's context window. `threshold`: the fill at which autocompact runs (absent
// when it is off or not known); `left`, the tokens until then. `categories`: what the window
// holds, as /context counts it, largest first (main conversation only). `outputs`: the largest
// tool outputs still whole, largest first. `clearable`: what clear_tool_outputs with its defaults
// would clear. `agentId`: set when the figures are a subagent's.
export type SmartCompactFill = {
  tokens?: number
  window: number
  percent?: number
  threshold?: number
  left?: number
  categories: { name: string; tokens: number }[]
  outputs: SmartCompactOutput[]
  clearable: { count: number; tokens: number }
  agentId?: string
}

// The argument of `$.smartCompact.fill`: `top`, how many outputs to list (default 5);
// `agentId`, a subagent's loop instead of the main conversation's.
export type SmartCompactFillArgs = { top?: number; agentId?: string }

// The noun this plugin adds to `$`, for other plugins: `await $.smartCompact.fill()`.
// Its method is an event too (`smartCompact.fill`), which other plugins can hook.
export type SmartCompact = {
  fill: (args?: SmartCompactFillArgs) => Promise<SmartCompactFill>
}

declare module 'claude-code' {
  interface EngineInterface {
    smartCompact: SmartCompact
  }
}

declare module 'claude-code' {
  interface PluginState {
    'smart-compact': {
      grants: Record<string, Grant>
      briefs: Record<string, Brief>
      loaded: Record<string, string[]>
      calls: Record<string, number>
      loading: Record<string, string>
      pending: PendingCompact | null
      turns: number
      shown: Record<string, string>
      choices: SkillChoices
      invoked: string[]
      firings: Record<string, Firing>
      compactions: number
      owner: string
      headless: boolean
      interactive: boolean
      ownCompact: boolean
      windowOffer: 'idle' | 'due' | 'done'
      hooked: boolean
      heads: Record<string, string>
      fills: Fills
      noted: string
      checks: Record<string, number>
      composed: string
      expected: '' | 'own' | 'typed'
      armed: Armed | null
      folded: { at: number; turn: number } | null
      steps: Steps
      stepAdds: StepAdds
      deferral: Deferral | null
      briefMissed: number
      deferNext: boolean
      armNext: { job: PendingCompact; step: number } | null
      lastWindow: string
      owedNote: PendingCompact | null
      lapsedNote: '' | 'next' | 'end'
      reloads: Record<string, Owed>
      clearCarry: Brief | null
      clearNote: string
      briefChecks: Record<string, CheckReport>
      checkNotes: Record<string, string>
      editNote: string
      clearing: PendingCompact | null
    }
  }
}
