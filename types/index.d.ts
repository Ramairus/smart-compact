// `turn` is the main-loop turn count when the grant was given or renewed.
// `label` is the three or four words the prompt footer shows.
export type Grant = { scope: string; label?: string; source: string; turn: number }

// Claude's own account of the task, merged into compactions it did not request itself.
// `next` is what the next scheduled firing should start with.
export type Brief = { instructions: string; turn: number; next?: string }

// One scheduled prompt's firings this session: how many, and the time (ms), main-loop
// turn and compaction count at the last one.
export type Firing = { count: number; at: number; turn: number; compactions: number }

export type PendingCompact = { instructions: string; resume?: string }

// One project's answers to skills' grant requests that hold for every load.
export type SkillChoices = { always: string[]; never: string[] }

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
    }
  }
}
