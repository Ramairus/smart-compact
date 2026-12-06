// `turn` is the main-loop turn count when the grant was given or renewed.
// `label` is the three or four words the prompt footer shows.
export type Grant = { scope: string; label?: string; source: string; turn: number }

// Claude's own account of the task, merged into compactions it did not request itself.
// `next` is what the next scheduled firing should start with; `skills`, skills to load again
// after a compaction besides those the loop had loaded.
export type Brief = { instructions: string; turn: number; next?: string; skills?: string[] }

// The skills a compaction left a loop to load again, those of them its brief named, and the
// loop's other tool calls since; past a few with skills still missing, it is warned once.
export type Owed = { skills: string[]; brief: string[]; calls: number }

// One scheduled prompt's firings this session: how many, and the time (ms), main-loop
// turn and compaction count at the last one.
export type Firing = { count: number; at: number; turn: number; compactions: number }

// `written`: the instructions are in the conversation, beside the compact call (unless the
// session was known not to be headless).
export type PendingCompact = { instructions: string; resume?: string; written?: boolean; delayed?: boolean }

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

// The main loop's latest step this turn (-1 before the first) and how many messages it carried.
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
      steps: Steps
      stepAdds: StepAdds
      deferral: Deferral | null
      briefMissed: number
      deferNext: boolean
      armNext: { job: PendingCompact; step: number } | null
      lastWindow: string
      owedNote: PendingCompact | null
      lapsedNote: boolean
      reloads: Record<string, Owed>
    }
  }
}
