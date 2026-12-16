import { atom, read, update } from 'claude-code'
import type { EngineInterface, PromptOrigin, Register, SessionCompactInput, SessionCompactResult, SessionContextBreakdown, SessionMessage } from 'claude-code'

import type { Armed, Brief, BriefPatch, CheckReport, ClearSpec, Deferral, Fills, Firing, Grant, Owed, PendingCompact, SessionSnapshot, SkillChoices, SmartCompactFill, SmartCompactFillArgs, SmartCompactOutput, StepAdds, Steps } from '../types'

const PLUGIN = 'smart-compact'
const COMPACT_TOOL = `mcp__${PLUGIN}__compact`
const CLEAR_TOOL = `mcp__${PLUGIN}__clear_tool_outputs`
const FILL_TOOL = `mcp__${PLUGIN}__context_fill`

// Kept by agent loop: MAIN for the main conversation, a subagent's under its agentId.
const MAIN = ''
const grants = atom({ plugin: 'smart-compact', key: 'grants' } as const, {} as Record<string, Grant>)
const briefs = atom({ plugin: 'smart-compact', key: 'briefs' } as const, {} as Record<string, Brief>)
// Skills each loop loaded, and its tool calls since its brief was last saved.
const loaded = atom({ plugin: 'smart-compact', key: 'loaded' } as const, {} as Record<string, string[]>)
const calls = atom({ plugin: 'smart-compact', key: 'calls' } as const, {} as Record<string, number>)
// Skills a subagent's Skill call is loading now, so skill.prompt knows which loop loads them.
const loading = atom({ plugin: 'smart-compact', key: 'loading' } as const, {} as Record<string, string>)
const pending = atom({ plugin: 'smart-compact', key: 'pending' } as const, null as PendingCompact | null)
const turns = atom({ plugin: 'smart-compact', key: 'turns' } as const, 0)
// The full text each of our tool rows shows under ctrl+o, by tool_use_id.
const shown = atom({ plugin: 'smart-compact', key: 'shown' } as const, {} as Record<string, string>)
// The session's copy of this project's skill choices kept in $.store, for the pane.
const choices = atom({ plugin: 'smart-compact', key: 'choices' } as const, { always: [], never: [] } as SkillChoices)
// Slash commands typed this session: a skill run as `/name` counts as loaded for request_grant.
const invoked = atom({ plugin: 'smart-compact', key: 'invoked' } as const, [] as string[])
// Scheduled prompts (/loop, scheduled tasks) by their text, and the main conversation's compactions.
const firings = atom({ plugin: 'smart-compact', key: 'firings' } as const, {} as Record<string, Firing>)
const compactions = atom({ plugin: 'smart-compact', key: 'compactions' } as const, 0)
// The session id the values above belong to: '' until the plugin learns it, and after it ends.
const owner = atom({ plugin: 'smart-compact', key: 'owner' } as const, '')
// Whether this process is headless (-p / SDK), where the engine refuses $.session.compact and
// the plugin compacts through a /compact command instead. The process's: a resume keeps it.
const headless = atom({ plugin: 'smart-compact', key: 'headless' } as const, false)
// Whether $.session.compact has worked in this process, so it is known not to be headless. Until
// then the compact tool writes its instructions beside its call: the desktop app's prompts do not
// come as `sdk`, so a headless session may show itself only when $.session.compact refuses.
const interactive = atom({ plugin: 'smart-compact', key: 'interactive' } as const, false)
// True while the plugin's own /compact runs, so the session.compact hook leaves it alone.
const ownCompact = atom({ plugin: 'smart-compact', key: 'ownCompact' } as const, false)
// The autocompact window offer this session: 'due' after an autocompact, until the turn ends
// and it is asked; 'done' once asked (or put off), so it asks at most once a session.
const windowOffer = atom({ plugin: 'smart-compact', key: 'windowOffer' } as const, 'idle' as 'idle' | 'due' | 'done')
// Whether the plugin's session.compact hook runs. Where an organization manages Claude Code
// (Team and Enterprise machines with managed settings), its built-in security plugin sits
// outermost and sends session.compact and the classic hooks on past every plugin the person
// installed. The plugin then shapes compactions through what still reaches it: /compact's
// arguments, its instructions written into the conversation before a compaction is due, and a
// note after one. Set once the hook sees a compaction the plugin did not start. The process's.
const hooked = atom({ plugin: 'smart-compact', key: 'hooked' } as const, false)
// By loop: a fingerprint of the conversation's opening message, which every compaction replaces.
const heads = atom({ plugin: 'smart-compact', key: 'heads' } as const, {} as Record<string, string>)
// The main conversation's context fill at the last reading, and the fill from which a compaction
// may come before the plugin can act; the instructions last written into it, as a fingerprint.
const fills = atom({ plugin: 'smart-compact', key: 'fills' } as const, { last: 0, peak: 0 } as Fills)
const noted = atom({ plugin: 'smart-compact', key: 'noted' } as const, '')
// By loop: tool calls since its opening message was last compared.
const checks = atom({ plugin: 'smart-compact', key: 'checks' } as const, {} as Record<string, number>)
// The instructions a typed /compact carries, until the compaction shows, so the hook does not
// add them twice; and whose the compaction about to show is: the plugin's own already has its
// note, a typed one carried the brief, any other gets it back in the note.
const composed = atom({ plugin: 'smart-compact', key: 'composed' } as const, '')
const expected = atom({ plugin: 'smart-compact', key: 'expected' } as const, '' as '' | 'own' | 'typed')
// In-turn compaction: the lowered window and the job it is for; the main loop's latest step
// this turn; the note owed after the compaction showed; whether Claude is owed word that it
// did not come and runs at the turn's end instead.
const armed = atom({ plugin: 'smart-compact', key: 'armed' } as const, null as Armed | null)
const steps = atom({ plugin: 'smart-compact', key: 'steps' } as const, { index: -1, count: 0 } as Steps)
// Where what an in-turn compaction kept begins in $.session.messages(), which shows the messages it
// replaced until the turn ends; good for that turn only.
const folded = atom({ plugin: 'smart-compact', key: 'folded' } as const, null as { at: number; turn: number } | null)
// Where the hook is passed over: this step's tool results, the autocompact put off for a brief
// saved in the step that brings it, and the step whose brief a compaction ran without.
const stepAdds = atom({ plugin: 'smart-compact', key: 'stepAdds' } as const, { index: -1, tokens: 0, note: false } as StepAdds)
const deferral = atom({ plugin: 'smart-compact', key: 'deferral' } as const, null as Deferral | null)
const briefMissed = atom({ plugin: 'smart-compact', key: 'briefMissed' } as const, -1)
// A note appended at a turn's end, owed a deferral at the next prompt; and the autocompact window
// last seen (source, window, model limit), to tell when the user changes it.
const deferNext = atom({ plugin: 'smart-compact', key: 'deferNext' } as const, false)
// Where the hook is passed over, a compact call's job held until the step after the call (`step`).
const armNext = atom({ plugin: 'smart-compact', key: 'armNext' } as const, null as { job: PendingCompact; step: number } | null)
const lastWindow = atom({ plugin: 'smart-compact', key: 'lastWindow' } as const, '')
const owedNote = atom({ plugin: 'smart-compact', key: 'owedNote' } as const, null as PendingCompact | null)
const lapsedNote = atom({ plugin: 'smart-compact', key: 'lapsedNote' } as const, '' as '' | 'next' | 'end')
// By loop: the skills a compaction left it to load again, until it loads them or is warned.
const reloads = atom({ plugin: 'smart-compact', key: 'reloads' } as const, {} as Record<string, Owed>)
// A brief a /clear carries into the session that follows (keepOnClear), until it binds; and the
// note that tells Claude so, beside that session's first prompt.
const clearCarry = atom({ plugin: 'smart-compact', key: 'clearCarry' } as const, null as Brief | null)
const clearNote = atom({ plugin: 'smart-compact', key: 'clearNote' } as const, '')
// By loop: the last check of a summary against the brief, and its note, until the loop's next
// tool call or prompt reads it.
const briefChecks = atom({ plugin: 'smart-compact', key: 'briefChecks' } as const, {} as Record<string, CheckReport>)
const checkNotes = atom({ plugin: 'smart-compact', key: 'checkNotes' } as const, {} as Record<string, string>)
// The compaction runPending is running now, when it clears tool outputs: the hook reads it.
const clearing = atom({ plugin: 'smart-compact', key: 'clearing' } as const, null as PendingCompact | null)
// The note telling Claude the user changed its brief in /compact-brief, until its next tool call or prompt.
const editNote = atom({ plugin: 'smart-compact', key: 'editNote' } as const, '')
// The model the check runs on (the briefCheck option), or 'off'.
let checkModel = 'haiku'

const SKILL_PERMISSION = /^\s*compact-permission:\s*granted\s*$/im
const GRANT_REQUEST = /^[ \t]*SMART-COMPACT:REQUEST_GRANT[ \t]*:?[ \t]*(.*?)[ \t]*$/i
const FENCE = /^[ \t]*(```|~~~)/
const RETRIES = 5

// A skill's one-line grant request: its context, and the skill text without the line. A line
// inside a fenced code block is an example (the smart-compact skill shows one), not a request.
export function parseGrantRequest(text: string): { context: string; text: string } | undefined {
  let fenced = false
  let at = 0
  for (const line of text.split('\n')) {
    const end = at + line.length + 1
    if (FENCE.test(line)) fenced = !fenced
    else if (!fenced) {
      const match = GRANT_REQUEST.exec(line.replace(/\r$/, ''))
      if (match) return { context: match[1]!, text: text.slice(0, at) + text.slice(end) }
    }
    at = end
  }
  return undefined
}

// What a skill's load does to the grant held: a session grant from the user outranks any
// skill's and is never replaced by one; the skill's own grant is renewed; another skill's,
// equal in rank, gives way to the skill now loaded.
export function skillGrantAction(held: Grant | null, skill: string): 'grant' | 'renew' | 'keep' {
  if (!held) return 'grant'
  if (held.source === `skill:${skill}`) return 'renew'
  return held.source === 'user' ? 'keep' : 'grant'
}

// The store key for one project's skill choices; Windows paths compare without case.
export function choicesKey(root: string): string {
  const path = root.replace(/\\/g, '/').replace(/\/+$/, '')
  return `skills:${/^[a-z]:\//i.test(path) ? path.toLowerCase() : path}`
}

const names = (list: unknown): string[] => (Array.isArray(list) ? list.filter((s): s is string => typeof s === 'string') : [])

// Skills the user allowed, or refused, to grant on every load, in any session of this project.
async function loadChoices($: EngineInterface): Promise<SkillChoices> {
  const saved = (await $.store.get(choicesKey(await $.session.root()))) as Partial<SkillChoices> | undefined
  return { always: names(saved?.always), never: names(saved?.never) }
}

// Saves `choice` for `skill` in this project, or forgets the skill when it is undefined.
async function setChoice($: EngineInterface, skill: string, choice: keyof SkillChoices | undefined) {
  const { always, never } = await loadChoices($)
  const next: SkillChoices = {
    always: [...always.filter(s => s !== skill), ...(choice === 'always' ? [skill] : [])],
    never: [...never.filter(s => s !== skill), ...(choice === 'never' ? [skill] : [])],
  }
  const key = choicesKey(await $.session.root())
  await (next.always.length || next.never.length ? $.store.set(key, next) : $.store.delete(key))
  await update($, choices, () => next)
}

// A user copy at ~/.claude/skills/smart-compact/SKILL.md overrides the bundled skill.
async function rulesPaths($: EngineInterface): Promise<string[]> {
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))
  const bundled = `${$.plugin.root}/skills/smart-compact/SKILL.md`
  return home ? [`${home.replace(/\\/g, '/')}/.claude/skills/smart-compact/SKILL.md`, bundled] : [bundled]
}

// The "## Always keep" section of the smart-compact skill, or "" when the skill is missing.
export function alwaysKeep(skillText: string): string {
  const match = /^##\s+Always keep\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/im.exec(skillText)
  return match?.[1]?.trim() ?? ''
}

async function readRules($: EngineInterface): Promise<string> {
  for (const path of await rulesPaths($)) {
    try {
      return alwaysKeep(await $.fs.read(path))
    } catch {
      // Missing or unreadable: try the next one.
    }
  }
  return ''
}

// The instructions that follow the rules (Claude's own, its brief, the user's /compact text) can
// let a rule's item go, such as long tool output that no longer matters; the header says so.
export const RULES_HEADER = 'Always keep:'
export const RULES_HEADER_YIELDING = 'Always keep, unless the instructions below say an item can go:'
// How to leave an item out. Summaries kept what a brief dropped in the list of user messages and in
// notes that it was left out, and dropped its neighbours too (a URL printed beside a dropped token).
export const DROP_RULE =
  'What the instructions below say to leave out, leave out everywhere, the list of user messages included, ' +
  'and write no note that it was left out. Leave out only what they name: other facts from the same output stay.'

export function composeInstructions(rules: string, loaded: readonly string[], extra?: string): string {
  const parts = []
  const more = extra?.trim()
  if (rules) parts.push(`${more ? RULES_HEADER_YIELDING : RULES_HEADER}\n${rules}${more ? `\n\n${DROP_RULE}` : ''}`)
  if (loaded.length) parts.push(`Skills loaded this session (keep their active rules): ${loaded.join(', ')}`)
  if (more) parts.push(more)
  return parts.join('\n\n')
}

const items = (list: unknown): string[] => names(list).map(s => s.trim()).filter(Boolean)

// Whether a brief holds anything a compaction or a reader would use.
export function hasBrief(saved: Brief | null | undefined): saved is Brief {
  return Boolean(saved && (saved.context.trim() || saved.keep?.length || saved.drop?.length))
}

// A brief with `patch` applied: a part left out stays as saved, an empty string or list clears it.
// `turn` dates the save.
export function mergeBrief(saved: Brief | null, patch: BriefPatch, turn: number): Brief {
  const pick = <T,>(given: T | undefined, had: T | undefined) => (given === undefined ? had : given)
  const context = pick(patch.context, saved?.context) ?? ''
  const keep = patch.keep === undefined ? (saved?.keep ?? []) : items(patch.keep)
  const drop = patch.drop === undefined ? (saved?.drop ?? []) : items(patch.drop)
  const next = (pick(patch.next, saved?.next) ?? '').trim()
  const skills = patch.skills === undefined ? (saved?.skills ?? []) : reloadList([], [], names(patch.skills))
  const keepOnClear = pick(patch.keepOnClear, saved?.keepOnClear) === true
  return {
    context,
    turn,
    ...(keep.length ? { keep } : {}),
    ...(drop.length ? { drop } : {}),
    ...(next ? { next } : {}),
    ...(skills.length ? { skills } : {}),
    ...(keepOnClear ? { keepOnClear } : {}),
  }
}

// The brief's keep and leave-out lists, as the summarizer reads them.
export function briefLists(saved: Brief): string {
  const keep = saved.keep?.length ? `Keep, in the form each item names:\n${saved.keep.map(x => `- ${x}`).join('\n')}` : ''
  const drop = saved.drop?.length ? `Leave out (nothing about these):\n${saved.drop.map(x => `- ${x}`).join('\n')}` : ''
  return [keep, drop].filter(Boolean).join('\n')
}

// The brief as the summarizer reads it, without its header: the standing context, the lists, the
// next step; `skills` adds the skills to load again.
export function briefBody(saved: Brief, skills = true): string {
  const next = saved.next?.trim() ? `Next step: ${saved.next.trim()}` : ''
  const load = skills && saved.skills?.length ? `Skills to load again after a compaction: ${saved.skills.join(', ')}` : ''
  return [saved.context.trim(), briefLists(saved), next, load].filter(Boolean).join('\n')
}

const ageOf = (turn: number, now: number) => {
  const age = now - turn
  return age <= 0 ? 'this turn' : `${age} turn${age === 1 ? '' : 's'} ago`
}

export function briefSection(saved: Brief | null, now: number): string {
  if (!hasBrief(saved)) return ''
  // Instructions, not a dated snapshot the conversation overrides: a dropped item is still in the
  // conversation, so "newer conversation wins" would undo the drop. Facts still come from the conversation.
  return (
    `Claude's instructions for this summary (its task brief, written ${ageOf(saved.turn, now)}). Follow what it says to keep and what to leave out. ` +
    `Where the conversation has moved on since, take the facts from the conversation:\n${briefBody(saved)}`
  )
}

// What get_compact_brief gives back: the loop's brief as Claude saved it, part by part, with its
// age, or that none is saved.
export function briefReadout(saved: Brief | null, now: number, subagent = false): string {
  const whose = subagent ? 'this subagent' : 'this conversation'
  if (!saved || (!hasBrief(saved) && !saved.next?.trim())) return `No task brief is saved for ${whose}. Save one with set_compact_brief.`
  const parts = [
    saved.context.trim() ? `Brief:\n${saved.context.trim()}` : 'Brief: (none)',
    `Keep:${saved.keep?.length ? `\n${saved.keep.map(x => `- ${x}`).join('\n')}` : ' (none)'}`,
    `Leave out:${saved.drop?.length ? `\n${saved.drop.map(x => `- ${x}`).join('\n')}` : ' (none)'}`,
    saved.next?.trim() ? `Next step: ${saved.next.trim()}` : '',
    saved.skills?.length ? `Skills to load again after a compaction: ${saved.skills.join(', ')}` : '',
    saved.keepOnClear ? 'Kept across /clear: yes' : '',
  ]
  return (
    `Task brief for ${whose}, saved ${ageOf(saved.turn, now)}:\n\n${parts.filter(Boolean).join('\n\n')}\n\n` +
    'set_compact_brief changes only the parts you send: a list you send replaces that whole list, and an empty one clears it.'
  )
}

// What a subagent is told of the brief of the loop that spawned it: the standing context only.
// Keep and leave-out name that loop's conversation, which the subagent never saw.
export function inheritedBrief(saved: Brief | null): string {
  const text = saved?.context.trim()
  if (!text) return ''
  return (
    '[smart-compact] The task brief of the conversation that started you, for context. It is not yours: ' +
    `your own brief, if your work runs long, is set with set_compact_brief.\n${text}`
  )
}

// What comes back after every compaction: the standing brief word for word, since a summary may
// paraphrase or lose it. Keep and leave-out were the summarizer's, and are not repeated.
export function briefBack(saved: Brief | null): string {
  const text = saved?.context.trim()
  if (!text) return ''
  const next = saved?.next?.trim() ? `\nNext step: ${saved.next.trim()}` : ''
  return `Your task brief, word for word as you saved it (the summary above may have paraphrased it):\n${text}${next}`
}

// The check after a compaction: a cheap model compares the summary with the brief's lists. It quotes
// the opening and closing words of what it found, and a "kept" counts only when both are in the
// summary in order: told to judge freely, a small model took a paraphrase for a kept item.
export const CHECK_SYSTEM =
  'You check a conversation summary against a list of items. You compare texts only. Answer with one JSON object and nothing else.'

export function checkPrompt(brief: Brief, summary: string): string {
  const keep = (brief.keep ?? []).map((x, i) => `K${i + 1}: ${x}`).join('\n')
  const drop = (brief.drop ?? []).map((x, i) => `D${i + 1}: ${x}`).join('\n')
  return (
    `The summary below was asked to keep the K items and to leave out the D items.\n\n${[keep, drop].filter(Boolean).join('\n\n')}\n\n` +
    'For each K item: "kept" if the summary carries all of it in the form asked (word for word where the item says so), ' +
    '"partial" if only part of it, or a paraphrase where exact text was asked, "missing" if none. ' +
    'For "kept" and "partial", give "start" and "end": the first five words and the last five words of the passage that shows it ' +
    '(for a list, of the whole list), copied character for character from the summary. They are checked against the summary: ' +
    'words not in it count as "missing". For a K item that is not "kept", say in a few words what is missing.\n' +
    'For each D item: "present" if the summary contains it in any form (a mention, a copy, or a note that it was left out), "absent" otherwise.\n\n' +
    'Answer: {"K1": {"status": "...", "start": "...", "end": "...", "missing": "..."}, "D1": "present|absent"}\n\n' +
    `<summary>\n${summary}\n</summary>`
  )
}

const flat = (s: string) => s.replace(/[`*_]/g, '').replace(/\s+/g, ' ').trim()

// The check's answer, with every "kept" or "partial" whose words are not in the summary counted lost.
export function parseCheck(text: string, brief: Brief, summary: string, turn: number): CheckReport {
  const report: CheckReport = { turn, kept: [], partial: [], lost: [], leftover: [] }
  let data: Record<string, unknown>
  try {
    data = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) as Record<string, unknown>
  } catch {
    return { ...report, error: 'the check gave no readable answer' }
  }
  const body = flat(summary)
  ;(brief.keep ?? []).forEach((item, i) => {
    const got = (data[`K${i + 1}`] ?? {}) as Record<string, unknown>
    let status = String(got.status ?? 'missing')
    let missing = String(got.missing ?? '').trim()
    if (status === 'kept' || status === 'partial') {
      const [start, end] = [flat(String(got.start ?? '')), flat(String(got.end ?? ''))]
      const at = start ? body.indexOf(start) : -1
      if (at < 0 || !end || body.indexOf(end, at) < 0) {
        status = 'missing'
        missing ||= 'the words the check quoted are not in the summary'
      }
    }
    if (status === 'kept') report.kept.push(item)
    else if (status === 'partial') report.partial.push({ item, missing })
    else report.lost.push({ item, missing })
  })
  ;(brief.drop ?? []).forEach((item, i) => {
    if (String(data[`D${i + 1}`]).toLowerCase() === 'present') report.leftover.push(item)
  })
  return report
}

// One line for the user.
export function checkToast(report: CheckReport, subagent = false): string {
  const who = subagent ? "Subagent's brief check" : 'Brief check'
  if (report.error) return `${who} failed: ${report.error}`
  const total = report.kept.length + report.partial.length + report.lost.length
  const parts = [
    total ? `${report.kept.length}/${total} kept` : '',
    report.partial.length ? `${report.partial.length} partial` : '',
    report.lost.length ? `${report.lost.length} lost` : '',
    report.leftover.length ? `${report.leftover.length} to drop still there` : '',
  ].filter(Boolean)
  return `${who}: ${parts.join(' · ') || 'nothing to report'}`
}

// What Claude reads at its next step, when the check found something; '' when all held.
export function checkNote(report: CheckReport): string {
  if (report.error) return ''
  const lines = (list: { item: string; missing: string }[], how: string) =>
    list.map(x => `- ${how}: ${x.item}${x.missing ? ` (${x.missing})` : ''}`)
  const short = [...lines(report.lost, 'lost'), ...lines(report.partial, 'only partly kept')]
  const parts = []
  if (short.length)
    parts.push(
      `${short.join('\n')}\nThis is not in your context any more: get it again from files or by rerunning, not from memory, if the work still needs it.`,
    )
  if (report.leftover.length)
    parts.push(`The summary still holds what your brief said to leave out; disregard it:\n${report.leftover.map(x => `- ${x}`).join('\n')}`)
  if (!parts.length) return ''
  return `[smart-compact] A check of the last summary against your brief's keep and leave-out lists:\n${parts.join('\n\n')}`
}

// The note in the first prompt after a /clear that carried the brief.
export function clearCarryNote(saved: Brief): string {
  return (
    '[smart-compact] A /clear started this conversation, and your task brief was carried into it, as you or the ' +
    `user asked (keep and leave-out lists are not carried):\n\n${briefBody(saved)}`
  )
}

// The skills a loop loads again after a compaction: those it had loaded, those an earlier
// compaction left it to load and it has not yet, then those its brief names, each once.
export function reloadList(loaded: readonly string[], owed: readonly string[], brief: readonly string[]): string[] {
  return [...new Set([...loaded, ...owed, ...brief].map(s => s.trim()).filter(Boolean))]
}

// Other tool calls a loop may make after a compaction, skills still missing, before it is
// warned (the reloadPatience option): 0 warns at the first.
export const RELOAD_PATIENCE = 0

// What the compaction note asks: Claude's own Skill calls are the real load, which the plugin
// cannot make for it. Leaving one out is Claude's call; the warning makes sure it was one.
export function reloadAsk(skills: readonly string[], fromBrief: readonly string[]): string {
  if (!skills.length) return ''
  const before = skills.filter(s => !fromBrief.includes(s))
  const named = skills.filter(s => fromBrief.includes(s))
  const lists = [
    before.length ? `${before.join(', ')} (loaded before it)` : '',
    named.length ? `${named.join(', ')} (named in your task brief)` : '',
  ].filter(Boolean)
  return (
    `Load these skills again with the Skill tool, one call each, before you continue: ${lists.join('; ')}. ` +
    'A reminder after the compaction may show their text, but it may be cut short and does not count as loading them, so load them anyway. ' +
    'Leave one out only if the work no longer needs it.'
  )
}

export function reloadWarning(missing: readonly string[]): string {
  return (
    `[smart-compact] Warning: you have not loaded these skills again since the compaction: ${missing.join(', ')}. ` +
    'Load any the work still needs with the Skill tool now. If you left them out on purpose, carry on; this warning does not repeat.'
  )
}

export function reloadToast(missing: readonly string[], subagent: boolean): string {
  return `${subagent ? 'A subagent' : 'Claude'} didn't reload all of its skills: ${missing.join(', ')}`
}

const turnsAgo = (n: number) => (n <= 0 ? 'this turn' : `${n} turn${n === 1 ? '' : 's'} ago`)

export function elapsed(ms: number): string {
  const min = Math.round(ms / 60_000)
  if (min < 1) return 'under a minute'
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  return min % 60 ? `${h} h ${min % 60} min` : `${h} h`
}

// What the model reads beside a scheduled prompt's firing: which firing this is, what changed
// since the last one, and the next step Claude saved. `last` is undefined on the first firing.
export function firingNote(
  count: number,
  last: Firing | undefined,
  now: { at: number; turn: number; compactions: number },
  brief: Brief | null,
  skills: readonly string[],
): string {
  const lines = [
    last
      ? `[smart-compact] Firing ${count} of this scheduled prompt this session; the last was ${elapsed(now.at - last.at)} ago.`
      : '[smart-compact] First firing of this scheduled prompt this session.',
  ]
  if (last && now.compactions > last.compactions)
    lines.push(
      'The conversation was compacted since the last firing.' +
        (skills.length ? ` Load again any of these skills you still need: ${skills.join(', ')}.` : ''),
    )
  const next = brief?.next?.trim()
  if (next) {
    const stale = last && brief!.turn < last.turn ? ', before the last firing: check it still holds' : ''
    lines.push(`Next step you saved (${turnsAgo(now.turn - brief!.turn)}${stale}): ${next}`)
  } else if (!last || now.compactions > last.compactions)
    // Said once, and again after a compaction: a loop that needs no next step is not nagged.
    lines.push('No next step is saved. Before this firing ends, save one with set_compact_brief { next } so the next firing knows where to pick up.')
  return lines.join('\n')
}

// The prompt that resumes the work after the plugin's own compaction: short, since Claude Code
// shows it as a message from the plugin. What to resume with goes in the note beside it.
const RESUME_PROMPT = 'Continue after compaction.'
// What a /compact the plugin runs itself carries, where its instructions are already in the
// conversation beside the compact call: Claude Code shows a command's arguments as a message.
export const SHORT_ARGS = "Keep what smart-compact's instructions for this compaction, beside its compact call above, list."
// A lowered window that brought no compaction: it is lowered again for the next turn's first request
// ('next'), or, where that chance went too, the compaction runs once this turn ends ('end').
const LAPSED_NOTES = {
  next:
    '[smart-compact] The compaction did not run inside the turn: it runs as the next turn starts instead. ' +
    'Carry on with the work, or end the turn if nothing is left.',
  end: '[smart-compact] The compaction did not run inside the turn: it runs once this turn ends instead. End the turn now.',
} as const
// What the compact call's result adds: a turn that ends before the compaction runs carries it over.
const endEarly = (resume?: string) =>
  ' If nothing is left to do before then, end the turn: the plugin starts the next one at once and the compaction runs as it starts' +
  (resume ? ', and the work resumes automatically.' : '.')
// An in-turn autocompact keeps the latest messages after the summary as they were, the compact
// call among them, so the summary was written from what came before it.
const IN_TURN_KEPT =
  'This compaction came from your compact call, which is kept after the summary as it was: the summary was ' +
  'written from what came before that call, so where they disagree, the call and its instructions are right.'
const OWN_HEAD = "[smart-compact] Instructions for this compaction, which runs once this turn ends. They are written into the conversation for the summarizer, in case Claude Code runs it as a /compact command. Nothing to do about them; end the turn."

const NOTE_HEAD = 'The conversation was just compacted.'
const MISSED_NOTE =
  'It came in the step that saved your latest brief, which it kept out of the summary, so the summary ' +
  'followed the brief before it. Where the new brief names command output or file contents, fetch them ' +
  'again if you need them exactly.'
const STANDING_HEAD = '[smart-compact] Instructions for the next compaction of this conversation.'

// A subagent's tool calls compare its opening message every CHECK_EVERY calls.
const CHECK_EVERY = 3

// A short stable fingerprint of a value, to tell whether it changed.
export function fingerprint(value: unknown): string {
  const text = JSON.stringify(value ?? null)
  let hash = 0
  for (let i = 0; i < text.length; i++) hash = (Math.imul(31, hash) + text.charCodeAt(i)) | 0
  return `${text.length}:${hash >>> 0}`
}

// The plugin's instructions as the conversation carries them where its hook does not reach the
// summarizer: whoever summarizes reads them there; Claude has nothing to do about them.
export function standingNote(instructions: string): string {
  return (
    `${STANDING_HEAD} Claude Code does not pass the plugin's instructions to the summarizer here, so they are ` +
    'written into the conversation. Nothing to do now; whoever summarizes this conversation follows them.\n\n' +
    instructions
  )
}

// How a scheduled prompt's row reads until ctrl+o: a dim tool-call row with a title and a short
// detail; undefined for every other row, which the engine draws as it would. The plugin's own
// resume prompt is not among them: the engine skips a plugin's render hooks for rows its own
// code produced, so that row keeps the engine's drawing. (The compaction note is a
// session.append row, which the transcript does not draw.)
export function quietRow(origin: PromptOrigin, text: string): { title: string; detail: string } | undefined {
  if (origin.kind === 'scheduled-trigger') return { title: 'Scheduled prompt', detail: clip(text, 40) }
  return undefined
}

const FIRINGS_KEEP = 20

export type Verdict = { valid: boolean; why: string }

// The judge's reply: VALID or STALE first, then one line of why. Anything else counts as stale.
export function parseVerdict(text: string): Verdict {
  const match = /^\W*(VALID|STALE)\b[\s\-–—:.*_]*(.*)/i.exec(text.trim())
  if (!match) return { valid: false, why: 'the check gave no clear answer' }
  return { valid: match[1]!.toUpperCase() === 'VALID', why: match[2]!.split('\n')[0]!.trim() }
}

export function judgePrompt(held: Grant, age: number, reason: string): string {
  return [
    '[smart-compact permission check. Do not call tools; reply with one line.]',
    `Earlier, permission to compact this conversation without asking the user was granted for: "${held.scope}"`,
    `(granted by ${held.source === 'user' ? 'the user' : held.source}, ${age} turn${age === 1 ? '' : 's'} ago).`,
    `Claude now wants to compact because: "${reason}".`,
    'Judge from the conversation: is the current work still the work that permission covered,',
    'and has the user said nothing since that withdraws, narrows or contradicts it?',
    'A permission from a skill covers only the work that skill was loaded for.',
    'Reply VALID or STALE, then " - " and a short reason.',
  ].join('\n')
}

// At most four words; a grant saved before labels existed falls back to its scope.
export function grantLabel(held: Grant): string {
  const words = (held.label?.trim() || held.scope).split(/\s+/).filter(Boolean)
  return words.slice(0, 4).join(' ') + (words.length > 4 ? '…' : '')
}

// The footer label while a grant is active. A footer mode label, not $.ui.status: the engine
// draws a plugin status line among its pinned notices, with a warning sign and the plugin's name.
export function grantMode(held: Grant): string {
  return `${PLUGIN}: ${grantLabel(held)}`
}

// A map kept by loop with one loop's entry set, or removed when `value` is null.
function withLoop<T>(map: Record<string, T>, agentId: string | undefined, value: T | null): Record<string, T> {
  const key = agentId ?? MAIN
  const { [key]: _, ...rest } = map
  return value === null ? rest : { ...rest, [key]: value }
}

async function grantOf($: EngineInterface, agentId?: string): Promise<Grant | null> {
  return (await read($, grants))[agentId ?? MAIN] ?? null
}

async function setGrant($: EngineInterface, next: Grant | null, agentId?: string) {
  await update($, grants, map => withLoop(map, agentId, next))
  if (!agentId) await persist($)
}

async function briefOf($: EngineInterface, agentId?: string): Promise<Brief | null> {
  return readBrief((await read($, briefs))[agentId ?? MAIN]) ?? null
}

// Applies `patch` to the loop's brief: a part left out stays as saved, an empty one clears it.
async function saveBrief($: EngineInterface, patch: BriefPatch, agentId?: string): Promise<Brief> {
  const brief = mergeBrief(await briefOf($, agentId), patch, await read($, turns))
  await update($, briefs, map => withLoop(map, agentId, brief))
  await setCalls($, 0, agentId)
  if (!agentId) await persist($)
  return brief
}

// A tool call's brief parts, as a patch: only those it gave.
export function briefPatch(input: Record<string, unknown>): BriefPatch {
  const patch: BriefPatch = {}
  // `instructions` was the part's name up to 0.10.0: a skill or a running conversation may still use it.
  const context = input.context ?? input.instructions
  if (typeof context === 'string') patch.context = context
  if (Array.isArray(input.keep)) patch.keep = names(input.keep)
  if (Array.isArray(input.drop)) patch.drop = names(input.drop)
  if (typeof input.next === 'string') patch.next = input.next
  if (input.skills !== undefined) patch.skills = names(input.skills)
  if (typeof input.keep_on_clear === 'boolean') patch.keepOnClear = input.keep_on_clear
  return patch
}

const SESSION_PREFIX = 'session:'
const SESSIONS_KEEP = 20

export const sessionKey = (id: string) => `${SESSION_PREFIX}${id}`

// A brief as it was stored, or undefined when it is not one. Up to 0.10.0 its `context` was called
// `instructions`.
export function readBrief(value: unknown): Brief | undefined {
  if (!value || typeof value !== 'object') return undefined
  const { instructions, ...rest } = value as Brief & { instructions?: unknown }
  const context = rest.context ?? instructions
  return typeof context === 'string' ? { ...rest, context } : undefined
}

// A snapshot as the store gave it back, or undefined when it is not one.
export function readSnapshot(value: unknown): SessionSnapshot | undefined {
  const saved = value as Partial<SessionSnapshot> | null | undefined
  if (!saved || typeof saved !== 'object') return undefined
  const brief = readBrief(saved.brief)
  return {
    at: Number(saved.at) || 0,
    turns: Number(saved.turns) || 0,
    ...(typeof saved.grant?.scope === 'string' ? { grant: saved.grant } : {}),
    ...(brief ? { brief } : {}),
    skills: names(saved.skills),
    invoked: names(saved.invoked),
    shown: saved.shown && typeof saved.shown === 'object' ? saved.shown : {},
  }
}

// The saved sessions to forget, oldest first, so that `keep` remain.
export function overflow(savedAt: Record<string, number>, keep = SESSIONS_KEEP): string[] {
  const oldest = Object.entries(savedAt).sort((a, b) => a[1] - b[1])
  return oldest.slice(0, Math.max(0, oldest.length - keep)).map(([key]) => key)
}

// The main conversation's grant and brief, and what reading them needs, for a resume of
// this session; undefined when it holds neither, so nothing is worth keeping.
async function snapshot($: EngineInterface): Promise<SessionSnapshot | undefined> {
  const [grant, brief] = [await grantOf($), await briefOf($)]
  if (!grant && !brief) return undefined
  return {
    at: await $.clock.now(),
    turns: await read($, turns),
    ...(grant ? { grant } : {}),
    ...(brief ? { brief } : {}),
    skills: await skillsOf($),
    invoked: await read($, invoked),
    shown: await read($, shown),
  }
}

// Saves the session's state under its id, where a resume of it finds it. Never throws:
// a failed save costs only the resume, never the call that changed the state.
async function persist($: EngineInterface) {
  try {
    const id = await read($, owner)
    if (!id) return
    const key = sessionKey(id)
    const saved = await snapshot($)
    const had = (await $.store.get(key)) !== undefined
    if (!saved) {
      if (had) await $.store.delete(key)
      return
    }
    await $.store.set(key, saved)
    if (had) return
    const keys = (await $.store.keys()).filter(k => k.startsWith(SESSION_PREFIX))
    if (keys.length <= SESSIONS_KEEP) return
    const savedAt: Record<string, number> = {}
    for (const k of keys) savedAt[k] = readSnapshot(await $.store.get(k))?.at ?? 0
    for (const k of overflow(savedAt)) await $.store.delete(k)
  } catch (error) {
    $.ui.log(`${PLUGIN}: saving the session's grant and brief failed: ${String(error)}`, { to: 'debug' })
  }
}

// Sets the session's state to what `saved` holds, or to a fresh session's. Subagents, a
// queued compaction and scheduled prompts belong to the process's run, so start over.
async function restore($: EngineInterface, saved: SessionSnapshot | undefined) {
  await update($, grants, () => (saved?.grant ? { [MAIN]: saved.grant } : {}))
  await update($, briefs, () => (saved?.brief ? { [MAIN]: saved.brief } : {}))
  await update($, loaded, () => (saved?.skills.length ? { [MAIN]: saved.skills } : {}))
  await update($, turns, () => saved?.turns ?? 0)
  await update($, invoked, () => saved?.invoked ?? [])
  await update($, shown, () => saved?.shown ?? {})
  await update($, calls, () => ({}))
  await update($, loading, () => ({}))
  await update($, pending, () => null)
  await update($, firings, () => ({}))
  await update($, compactions, () => 0)
  await update($, folded, () => null)
  await update($, heads, () => ({}))
  await update($, fills, () => ({ last: 0, peak: 0 }))
  await update($, noted, () => '')
  await update($, checks, () => ({}))
  await update($, expected, () => '')
  await update($, composed, () => '')
  await update($, reloads, () => ({}))
  await update($, briefChecks, () => ({}))
  await update($, checkNotes, () => ({}))
  await update($, editNote, () => '')
}

// Binds the state to session `id`. A resumed session gets back what was saved under its id;
// a new one (a /clear, a fresh start) has nothing saved and starts empty. session.end
// unbinds, so a switch normally finds no owner; one it missed is saved and replaced here.
async function bind($: EngineInterface, id: string) {
  const current = await read($, owner)
  if (!id || current === id) return
  if (current) await persist($)
  const saved = readSnapshot(await $.store.get(sessionKey(id)))
  if (current || saved) await restore($, saved)
  await update($, owner, () => id)
  if (!saved) await takeCarried($)
  else await update($, clearCarry, () => null)
}

async function unbind($: EngineInterface, id: string, reason?: string) {
  await update($, owner, current => current || id)
  await persist($)
  // A /clear carries the brief on, only where Claude or the user turned keepOnClear on.
  const saved = await briefOf($)
  const carry = reason === 'clear' && saved?.keepOnClear ? mergeBrief(null, { context: saved.context, next: saved.next, skills: saved.skills, keepOnClear: true }, 0) : null
  await update($, clearCarry, () => carry)
  await restore($, undefined)
  await update($, owner, () => '')
}

// The session after a /clear that carried the brief takes it, and Claude is told at its first prompt.
async function takeCarried($: EngineInterface) {
  const carried = await read($, clearCarry)
  if (!carried) return
  await update($, clearCarry, () => null)
  if (await briefOf($)) return
  await update($, briefs, map => withLoop(map, undefined, carried))
  await update($, clearNote, () => clearCarryNote(carried))
  await persist($)
}

async function callsOf($: EngineInterface, agentId?: string): Promise<number> {
  return (await read($, calls))[agentId ?? MAIN] ?? 0
}

async function setCalls($: EngineInterface, count: number, agentId?: string) {
  await update($, calls, map => withLoop(map, agentId, count))
}

async function skillsOf($: EngineInterface, agentId?: string): Promise<string[]> {
  return (await read($, loaded))[agentId ?? MAIN] ?? []
}

async function noteSkill($: EngineInterface, skill: string, agentId?: string) {
  await update($, loaded, map => {
    const list = map[agentId ?? MAIN] ?? []
    return list.includes(skill) ? map : withLoop(map, agentId, [...list, skill])
  })
  await settleReload($, skill, agentId)
}

// A skill the loop loaded again after a compaction is no longer owed.
async function settleReload($: EngineInterface, skill: string, agentId?: string) {
  const due = (await read($, reloads))[agentId ?? MAIN]
  if (!due?.skills.includes(skill)) return
  const left = due.skills.filter(s => s !== skill)
  await update($, reloads, map => withLoop(map, agentId, left.length ? { ...due, skills: left } : null))
}

async function owedOf($: EngineInterface, agentId?: string): Promise<string[]> {
  return (await read($, reloads))[agentId ?? MAIN]?.skills ?? []
}

// After one of the loop's other tool calls (`tool`) or at its turn's end (`end`): the warning
// for skills it has not loaded again, once it made more than `patience` calls, or ended a turn
// in which it made any. Given once; the skills left out then drop from the loop's list.
async function checkReload($: EngineInterface, at: 'tool' | 'end', patience: number, agentId?: string): Promise<string | undefined> {
  const due = (await read($, reloads))[agentId ?? MAIN]
  if (!due) return undefined
  const made = at === 'tool' ? due.calls + 1 : due.calls
  if (at === 'tool' && made <= patience) {
    await update($, reloads, map => withLoop(map, agentId, { ...due, calls: made }))
    return undefined
  }
  if (made === 0) return undefined
  await update($, reloads, map => withLoop(map, agentId, null))
  $.ui.toast(reloadToast(due.skills, agentId !== undefined))
  return reloadWarning(due.skills)
}

type SkillGrant = { outcome: 'granted' | 'renewed' | 'kept'; grant: Grant } | { refused: string }

// What a skill's grant request comes to, whether the plugin read the skill's request line
// itself or Claude passed it on through request_grant. `trustAlways` is false when the
// plugin cannot tell the skill was loaded, so a saved "Always" alone never grants then.
async function grantForSkill(
  $: EngineInterface,
  skill: string,
  context: string,
  how: { canAsk: boolean; trustAlways: boolean; preApproved?: boolean; agentId?: string },
): Promise<SkillGrant> {
  const held = await grantOf($, how.agentId)
  const action = skillGrantAction(held, skill)
  if (action === 'keep') return { outcome: 'kept', grant: held! }
  const saved = await loadChoices($)
  if (!how.preApproved && saved.never.includes(skill)) return { refused: `the user chose "Never" for ${skill} in this project` }
  const asks = action === 'grant' && !how.preApproved && !(how.trustAlways && saved.always.includes(skill))
  if (asks) {
    if (!how.canAsk) return { refused: `no saved "Always" for ${skill} applies, and the request allowed no dialog` }
    const [always, never] = [`Always for ${skill}`, `Never for ${skill}`]
    let answer: string
    try {
      answer = await $.ui.ask(
        `Skill ${skill} asks to let Claude compact without asking during its work` +
          (context ? `: ${context}` : '') +
          `. Allow it? "Always" and "Never" hold for every load of ${skill} in this project.`,
        { options: ['Allow', always, 'Not now', never], header: 'Compact' },
      )
    } catch {
      return { refused: 'the question was dismissed, or no one could be asked' }
    }
    if (answer === never) await setChoice($, skill, 'never')
    if (answer !== 'Allow' && answer !== always) return { refused: `the user answered: ${answer}` }
    if (answer === always) await setChoice($, skill, 'always')
  }
  const granted: Grant = {
    scope: action === 'renew' ? held!.scope : context || `skill ${skill}`,
    label: action === 'renew' ? held!.label : skill,
    source: `skill:${skill}`,
    turn: await read($, turns),
  }
  await setGrant($, granted, how.agentId)
  // The user who just answered the dialog needs no toast; a grant they did not see does.
  if (action === 'grant' && !asks && !how.agentId) $.ui.toast(`Compact permission granted for skill ${skill}`)
  return { outcome: action === 'grant' ? 'granted' : 'renewed', grant: granted }
}

// The engine's refusal of $.session.compact in a headless session that is still running:
// there a compaction runs as a /compact command, which the plugin then queues instead.
export function isHeadlessRefusal(error: unknown): boolean {
  return /\bheadless\b/i.test(String(error))
}

// What follows a failed queued compaction: another try (a turn may still have been running),
// or none, because the session is over (a one-shot -p run ends with its turn) or the tries ran out.
export function afterFailure(error: unknown, attempt: number): 'retry' | 'gone' | 'give-up' {
  if (/no session is bound/i.test(String(error))) return 'gone'
  return attempt < RETRIES ? 'retry' : 'give-up'
}

// Why compact refuses in a subagent: the engine lets a plugin compact only the main
// conversation. A subagent's own autocompact still carries its brief.
export const SUBAGENT_COMPACT =
  "compact runs on the main conversation only; a subagent's conversation is compacted by autocompact alone. " +
  'Save your task state with set_compact_brief: your autocompact keeps it. Put results in files or your final report.'

// The first line of a long input, cut short for the tool row.
export function clip(text: string, max = 48): string {
  const whole = text.trim()
  const line = whole.split('\n')[0]!
  return line.length > max || line !== whole ? `${line.slice(0, max).trimEnd()}…` : line
}

export const BRIEF_COMMAND = 'compact-brief'
const SHOW = `/${BRIEF_COMMAND} to show`
export const BRIEF_USAGE = `/${BRIEF_COMMAND} [keep <item> | drop <item> | next <step> | clear keep|drop|next|all | carry on|off]`

// Whether two briefs hold the same parts, whenever they were saved.
export function sameBrief(a: Brief | null, b: Brief | null): boolean {
  const parts = (x: Brief | null) =>
    x && (hasBrief(x) || x.next || x.skills?.length || x.keepOnClear) ? JSON.stringify({ ...x, turn: 0, context: x.context.trim() }) : ''
  return parts(a) === parts(b)
}

// What `/compact-brief <args>` asks for, as a patch on the saved brief and a line for the user;
// null with no arguments (the pane only).
export function parseBriefEdit(
  args: string,
  saved: Brief | null,
): { patch: BriefPatch; done: string } | { error: string } | null {
  const text = args.trim()
  if (!text) return null
  const verb = text.split(/\s+/)[0]!.toLowerCase()
  const value = text.slice(verb.length).trim()
  const usage = { error: `Usage: ${BRIEF_USAGE}` }
  if (verb === 'keep' || verb === 'drop') {
    if (!value) return usage
    const list = saved?.[verb] ?? []
    const name = verb === 'keep' ? 'keep list' : 'leave-out list'
    if (list.includes(value)) return { patch: {}, done: `Already on the ${name}.` }
    return { patch: { [verb]: [...list, value] }, done: `Added to the ${name}.` }
  }
  if (verb === 'next') return value ? { patch: { next: value }, done: 'Next step set.' } : usage
  if (verb === 'clear') {
    const cleared: Record<string, { patch: BriefPatch; done: string }> = {
      keep: { patch: { keep: [] }, done: 'Keep list cleared.' },
      drop: { patch: { drop: [] }, done: 'Leave-out list cleared.' },
      next: { patch: { next: '' }, done: 'Next step cleared.' },
      all: { patch: { context: '', keep: [], drop: [], next: '', skills: [] }, done: 'Brief cleared.' },
    }
    return cleared[value.toLowerCase()] ?? usage
  }
  if (verb === 'carry') {
    const on = value.toLowerCase()
    if (on !== 'on' && on !== 'off') return usage
    return { patch: { keepOnClear: on === 'on' }, done: `A /clear ${on === 'on' ? 'carries' : 'no longer carries'} the brief.` }
  }
  return usage
}

// What Claude reads at its next step after the user changed its brief.
export function briefEditNote(saved: Brief, now: number): string {
  const what = hasBrief(saved) || saved.next ? `It now reads:\n\n${briefReadout(saved, now)}` : 'It is empty now.'
  return `[smart-compact] The user edited your task brief in /${BRIEF_COMMAND}. Work from it as they left it. ${what}`
}

// Clearing tool outputs. A result shorter than CLEAR_MIN_CHARS is left: its stub would save little.
export const CLEAR_MIN_CHARS = 600
export const CLEAR_KEEP_RECENT = 10
export const CLEARED_HEAD = '[Output cleared by smart-compact:'

// What a call's `clear` input asks for: true for the defaults, or { keep_recent, tools }.
export function clearSpec(input: unknown): ClearSpec | undefined {
  if (input === true) return { keepRecent: CLEAR_KEEP_RECENT }
  if (!input || typeof input !== 'object') return undefined
  const given = input as { keep_recent?: unknown; tools?: unknown }
  const keep = Number(given.keep_recent)
  const tools = names(given.tools)
  return {
    keepRecent: Number.isFinite(keep) && keep >= 0 ? Math.floor(keep) : CLEAR_KEEP_RECENT,
    ...(tools.length ? { tools } : {}),
  }
}

// A call in a few words: the tool, and the argument that says what it read or ran.
export function callLabel(tool: string, input: Record<string, unknown> | undefined): string {
  for (const field of ['file_path', 'path', 'command', 'pattern', 'url', 'query', 'description']) {
    const value = input?.[field]
    if (typeof value === 'string' && value.trim()) return `${tool} ${clip(value, 60)}`
  }
  return tool
}

const tokensOf = (text: string) => Math.ceil(text.length / 4)

// The conversation with the outputs `spec` names replaced by a one-line stub: every result but the
// `keepRecent` most recent, of the named tools only when `tools` is given; never errors, the
// plugin's own calls, short results or ones already cleared. A message whose results change loses
// its engine handle, so the engine builds it from these blocks; the others stand as they are.
export function clearOutputs(
  messages: readonly SessionMessage[],
  spec: ClearSpec,
): { messages: SessionMessage[]; cleared: number; tokens: number } {
  const calls = new Map(messages.flatMap(m => m.toolUses.map(u => [u.tool_use_id, u] as const)))
  const results = messages.flatMap(m => m.toolResults ?? [])
  const older = results.slice(0, Math.max(0, results.length - spec.keepRecent))
  const stubs = new Map<string, string>()
  let tokens = 0
  for (const r of older) {
    const call = calls.get(r.tool_use_id)
    if (!call || r.isError || r.text.length < CLEAR_MIN_CHARS || r.text.startsWith(CLEARED_HEAD)) continue
    if (call.tool.startsWith(`mcp__${PLUGIN}__`)) continue
    if (spec.tools?.length && !spec.tools.includes(call.tool)) continue
    const size = tokensOf(r.text)
    tokens += size
    stubs.set(r.tool_use_id, `${CLEARED_HEAD} ${callLabel(call.tool, call.input)}, about ${size} tokens. Run it again if you need it.]`)
  }
  if (!stubs.size) return { messages: [...messages], cleared: 0, tokens: 0 }
  const out = messages.map(m => {
    if (!m.toolResults?.some(r => stubs.has(r.tool_use_id))) return m
    const { handle: _h, uuid: _u, ...rest } = m
    return {
      ...rest,
      toolResults: m.toolResults.map(r => {
        const stub = stubs.get(r.tool_use_id)
        return stub ? { tool_use_id: r.tool_use_id, text: stub, isError: false } : r
      }),
    }
  })
  return { messages: out, cleared: stubs.size, tokens }
}

// What the summarizer is told, beside the stubs, and where the hook is passed over in their place.
export function clearInstruction(spec: ClearSpec): string {
  const which = spec.tools?.length ? `of ${spec.tools.join(', ')} ` : ''
  return (
    `Leave out the raw outputs ${which}of every tool call except the ${spec.keepRecent} most recent: they can be run again. ` +
    'Keep what was concluded from them.'
  )
}

// What Claude reads after its tool outputs were cleared.
export function clearedNote(cleared: number, tokens: number): string {
  return (
    `[smart-compact] ${cleared} older tool output${cleared === 1 ? '' : 's'} (about ${tokens} tokens) ${cleared === 1 ? 'was' : 'were'} cleared. ` +
    'The rest of the conversation is as it was; each cleared call stays, with a one-line stub. Run one again if you need its output.'
  )
}

export const FILL_TOP = 5

// The largest tool outputs still whole in the conversation, largest first; errors, cleared stubs
// and results whose call is not in the conversation any more are left out.
export function bigOutputs(messages: readonly SessionMessage[], top = FILL_TOP): SmartCompactOutput[] {
  const calls = new Map(messages.flatMap(m => m.toolUses.map(u => [u.tool_use_id, u] as const)))
  const results = messages.flatMap(m => m.toolResults ?? [])
  const outputs: SmartCompactOutput[] = []
  results.forEach((r, i) => {
    const call = calls.get(r.tool_use_id)
    if (!call || r.isError || r.text.startsWith(CLEARED_HEAD)) return
    outputs.push({ call: callLabel(call.tool, call.input), tool: call.tool, tokens: tokensOf(r.text), ago: results.length - 1 - i })
  })
  return outputs.sort((a, b) => b.tokens - a.tokens || b.ago - a.ago).slice(0, Math.max(0, top))
}

// The messages still in the context: all, or from `at` on.
export function inLatestView(messages: readonly SessionMessage[], at: number | undefined): readonly SessionMessage[] {
  return at ? messages.slice(at) : messages
}

// What a conversation's context holds: the figures `$.session.usage()` gave (or a subagent's row),
// and its tool outputs from its messages.
export function contextFill(
  context: { tokens?: number; window: number; percent?: number; breakdown?: SessionContextBreakdown },
  messages: readonly SessionMessage[],
  top = FILL_TOP,
  agentId?: string,
): SmartCompactFill {
  const b = context.breakdown
  const threshold = b?.isAutoCompactEnabled ? b.autoCompactThreshold : undefined
  const percent = context.percent ?? (context.tokens !== undefined && context.window ? Math.round((100 * context.tokens) / context.window) : undefined)
  const clearable = clearOutputs(messages, { keepRecent: CLEAR_KEEP_RECENT })
  return {
    ...(context.tokens !== undefined ? { tokens: context.tokens } : {}),
    window: context.window,
    ...(percent !== undefined ? { percent } : {}),
    ...(threshold !== undefined ? { threshold } : {}),
    ...(threshold !== undefined && context.tokens !== undefined ? { left: Math.max(0, threshold - context.tokens) } : {}),
    categories: (b?.categories ?? [])
      .filter(c => c.kind === 'used' && c.tokens > 0)
      .map(c => ({ name: c.name, tokens: c.tokens }))
      .sort((x, y) => y.tokens - x.tokens),
    outputs: bigOutputs(messages, top),
    clearable: { count: clearable.cleared, tokens: clearable.tokens },
    ...(agentId ? { agentId } : {}),
  }
}

const ago = (n: number) => (n === 0 ? 'the latest result' : n === 1 ? '1 result ago' : `${n} results ago`)

const tk = (n: number) => (n < 1000 ? String(n) : kTokens(n))

// What Claude reads from context_fill.
export function fillReport(fill: SmartCompactFill): string {
  const whose = fill.agentId ? 'Your context (this subagent)' : 'Context'
  const lines: string[] = []
  if (fill.tokens === undefined) lines.push(`${whose}: no response has reported its fill yet. Window ${tk(fill.window)} tokens.`)
  else lines.push(`${whose}: ${tk(fill.tokens)} of ${tk(fill.window)} tokens (${fill.percent ?? 0}%).`)
  if (fill.threshold !== undefined)
    lines.push(
      fill.left !== undefined
        ? `Autocompact runs at about ${tk(fill.threshold)}: about ${tk(fill.left)} tokens left.`
        : `Autocompact runs at about ${tk(fill.threshold)}.`,
    )
  else if (!fill.agentId) lines.push('Autocompact is off, or its threshold is not known.')
  if (fill.categories.length) lines.push(`What fills it: ${fill.categories.map(c => `${c.name} ${tk(c.tokens)}`).join(' · ')}.`)
  if (fill.outputs.length) {
    lines.push('Largest tool outputs still in the conversation:')
    for (const o of fill.outputs) lines.push(`- ${o.call}: about ${tk(o.tokens)} tokens (${ago(o.ago)})`)
  } else lines.push('No tool outputs in the conversation.')
  if (fill.clearable.count)
    lines.push(
      `clear_tool_outputs with its defaults would clear ${fill.clearable.count} output${fill.clearable.count === 1 ? '' : 's'}, about ${tk(fill.clearable.tokens)} tokens` +
        `${fill.agentId ? ' (main conversation only)' : ''}.`,
    )
  return lines.join('\n')
}

// The last check's report, for the pane: its headline, then each item that fell short.
export function checkLines(report: CheckReport, now: number): string[] {
  const age = now - report.turn
  const when = age <= 0 ? 'this turn' : `${age} turn${age === 1 ? '' : 's'} ago`
  const item = (how: string) => (x: { item: string; missing: string }) => `  ${how}: ${x.item}${x.missing ? ` (${x.missing})` : ''}`
  return [
    `${checkToast(report)} (${when})`,
    ...report.lost.map(item('lost')),
    ...report.partial.map(item('partly kept')),
    ...report.leftover.map(x => `  still there: ${x}`),
  ]
}

// What the call row of one of our tools shows: the tool's name, and for compact and
// request_grant one short field. Briefs, scopes and instructions are read in the pane.
export function shortInput(tool: string, input: Record<string, unknown>): Record<string, unknown> {
  if (tool.endsWith('__compact') && typeof input.reason === 'string') return { reason: clip(input.reason) }
  if (tool.endsWith('__request_grant') && typeof input.label === 'string') return { label: input.label }
  return {}
}

// The tool's output with its text replaced for display, or undefined when the shape is unknown.
export function withDisplayText(output: unknown, text: string): unknown {
  if (typeof output === 'string') return text
  const blocks = Array.isArray(output) ? output : (output as { content?: unknown } | null)?.content
  if (!Array.isArray(blocks)) return undefined
  const first = blocks.findIndex(b => b?.type === 'text')
  if (first < 0) return undefined
  const next = blocks.flatMap((b, i) => (b?.type !== 'text' ? [b] : i === first ? [{ ...b, text }] : []))
  return Array.isArray(output) ? next : { ...(output as object), content: next }
}

const SHOWN_KEEP = 50

// The one line a call's result row shows in place of the model's result.
async function remember($: EngineInterface, id: string | undefined, text: string) {
  if (!id) return
  await update($, shown, map => Object.fromEntries([...Object.entries(map), [id, text]].slice(-SHOWN_KEEP)))
}

export function briefReminder(calls: number, hasBrief: boolean): string {
  return hasBrief
    ? `[smart-compact] Your task brief was saved ${calls} tool calls ago. If a compaction ran now, would it keep what the next step needs and leave out what no longer matters? If not, send the parts that changed with set_compact_brief; otherwise carry on.`
    : '[smart-compact] A compact grant is active but no task brief is saved. Save one now with set_compact_brief so an autocompact keeps the task state.'
}

// Whether the grant still covers this compaction: past its age limit it lapses, otherwise
// the session's own model judges it over the conversation unless the user chose to trust grants.
async function grantStands(
  $: EngineInterface,
  held: Grant,
  reason: string,
  options: { grantCheck: string; grantMaxTurns: number },
): Promise<Verdict> {
  const age = (await read($, turns)) - held.turn
  if (options.grantMaxTurns > 0 && age > options.grantMaxTurns)
    return { valid: false, why: `granted ${age} turns ago, over the ${options.grantMaxTurns}-turn limit` }
  if (options.grantCheck === 'trust') return { valid: true, why: 'grants are trusted' }
  const reply = await $.model.fork({ prompt: judgePrompt(held, age, reason) })
  if (!reply.isAnswered) return { valid: false, why: `the check could not run (${reply.reason})` }
  return parseVerdict(reply.text)
}

// The rules, the loop's skills, its brief and `extra`: what every compaction of the loop is told.
async function standingInstructions($: EngineInterface, agentId?: string, extra?: string): Promise<string> {
  const saved = briefSection(await briefOf($, agentId), await read($, turns))
  return composeInstructions(await readRules($), await skillsOf($, agentId), [saved, extra].filter(Boolean).join('\n\n'))
}

// Where the hook is passed over: the main conversation's instructions as a note to write, unless
// a copy of these very instructions is already in this stretch of the conversation (`noted`,
// cleared by every compaction). What they say counts, not the brief's age, which grows every turn.
async function freshNote($: EngineInterface): Promise<string | undefined> {
  const instructions = await standingInstructions($)
  if (!instructions) return undefined
  const saved = await briefOf($)
  const [rules, skills] = [await readRules($), await skillsOf($)]
  const lists = saved ? briefLists(saved) : ''
  const key = fingerprint([rules, skills, saved?.context, lists, saved?.next])
  if ((await read($, noted)) === key) return undefined
  await update($, noted, () => key)
  // `noted` starts over in every process: a headless turn, a resume. The conversation since the last
  // compaction may hold these instructions already; then no copy is written, and none is put off for.
  // The brief's age line changes every turn, so its parts are matched, not the note whole.
  const parts = [STANDING_HEAD, rules, saved?.context ?? '', lists, saved?.next ?? '', skills.join(', ')].filter(Boolean)
  if (await carries($, parts)) return undefined
  return standingNote(instructions)
}

// Whether one text block of the main conversation since its last compaction holds every part.
async function carries($: EngineInterface, parts: readonly string[]): Promise<boolean> {
  const api = await $.session.messages({ as: 'api' })
  if (!Array.isArray(api)) return false
  for (const message of api) {
    const blocks = typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content
    for (const block of blocks) {
      const text = (block as { text?: unknown }).text
      if (typeof text === 'string' && parts.every(part => text.includes(part))) return true
    }
  }
  return false
}

// The note the compacted loop reads next: the main conversation's, or a subagent's own.
// `carry`: the summary was written without the plugin's instructions, so the brief Claude saved,
// which the summary may have lost, comes back: a subagent's here, the main conversation's in the
// instructions note that follows this one (freshNote: the compaction cleared `noted`).
async function compactionNote($: EngineInterface, agentId?: string, carry = false): Promise<string> {
  await setCalls($, 0, agentId)
  if (!agentId) await update($, compactions, n => n + 1)
  if (!agentId) await update($, noted, () => '')
  const saved = await briefOf($, agentId)
  // The loop's skills start over: those it loads again come back, those it leaves out drop.
  const fromBrief = saved?.skills ?? []
  const skills = reloadList(await skillsOf($, agentId), await owedOf($, agentId), fromBrief)
  await update($, loaded, map => withLoop(map, agentId, null))
  await update($, reloads, map => withLoop(map, agentId, skills.length ? { skills, brief: fromBrief.filter(s => skills.includes(s)), calls: 0 } : null))
  const head = [
    NOTE_HEAD,
    reloadAsk(skills, fromBrief),
    (await grantOf($, agentId)) || saved ? 'Refresh the task brief with set_compact_brief once you are oriented.' : '',
  ]
    .filter(Boolean)
    .join(' ')
  // A brief saved in the step that brought this compaction, which the plugin could not put off.
  const missed = !agentId && (await read($, briefMissed)) >= 0
  if (missed) await update($, briefMissed, () => -1)
  const note = missed ? `${head}

${MISSED_NOTE}` : head
  startCheck($, agentId)
  const brief = carry ? briefSection(saved, await read($, turns)) : ''
  // The summarizer had the brief: the standing part still comes back word for word.
  if (!brief) return [note, briefBack(saved)].filter(Boolean).join('\n\n')
  const lost = "The summary was written without the plugin's instructions, so it may have lost your task brief."
  // Giving a brief back after the summary cannot bring back what the summary already dropped.
  const check =
    'Check that the summary has what the brief says to keep. Anything it lacks was not carried: get it again from files or by rerunning, not from memory.'
  return agentId
    ? `${note}\n\n${lost} ${check} ${brief}`
    : `${note}\n\n${lost} ${check} The brief is given back in the instructions below.`
}

async function appendNote($: EngineInterface, text: string, agentId?: string) {
  // A loop that ended meanwhile refuses the row; the compaction stands either way.
  await $.session
    .append({ message: { type: 'user', content: [{ type: 'text', text }] }, agentId })
    .catch(error => $.ui.log(`${PLUGIN}: post-compaction note failed: ${String(error)}`, { to: 'debug' }))
}

async function afterCompaction($: EngineInterface, agentId?: string, carry = false) {
  await appendNote($, await compactionNote($, agentId, carry), agentId)
}

// The summary text at the opening of a loop's view, or undefined before any compaction.
async function summaryOf($: EngineInterface, agentId?: string): Promise<string | undefined> {
  const api = agentId ? await $.session.messages({ as: 'api', agentId }) : await $.session.messages({ as: 'api' })
  if (!Array.isArray(api)) return undefined
  for (const message of api.slice(0, 2))
    for (const block of message.content) {
      const text = (block as { text?: unknown }).text
      if (block.type === 'text' && typeof text === 'string' && text.includes(SUMMARY_HEAD)) return text
    }
  return undefined
}

// After a compaction whose brief names items to keep or leave out, the check runs beside the work
// (a second later, once the summary is in place) and never holds it up.
function startCheck($: EngineInterface, agentId?: string) {
  if (checkModel === 'off') return
  $.clock.after(1000, () =>
    runCheck($, agentId).catch(error => $.ui.log(`${PLUGIN}: the brief check failed: ${String(error)}`, { to: 'debug' })),
  )
}

async function runCheck($: EngineInterface, agentId?: string) {
  const brief = await briefOf($, agentId)
  if (!brief?.keep?.length && !brief?.drop?.length) return
  const summary = await summaryOf($, agentId)
  if (!summary) return $.ui.log(`${PLUGIN}: no summary to check against the brief`, { to: 'debug' })
  const reply = await $.model.complete({
    model: checkModel,
    system: CHECK_SYSTEM,
    prompt: checkPrompt(brief, summary),
    maxTokens: 2000,
    effort: 'low',
    timeoutMs: 120_000,
  })
  const turn = await read($, turns)
  const report: CheckReport = reply.isAnswered
    ? parseCheck(reply.text, brief, summary, turn)
    : { turn, kept: [], partial: [], lost: [], leftover: [], error: `the check could not run (${reply.reason})` }
  await update($, briefChecks, map => withLoop(map, agentId, report))
  $.ui.toast(checkToast(report, Boolean(agentId)))
  const note = checkNote(report)
  if (note) await update($, checkNotes, map => withLoop(map, agentId, note))
}

// The check's note for a loop, once: it rides the loop's next tool result or prompt.
async function takeCheckNote($: EngineInterface, agentId?: string): Promise<string[]> {
  const note = (await read($, checkNotes))[agentId ?? MAIN]
  if (!note) return []
  await update($, checkNotes, map => withLoop(map, agentId, null))
  return [note]
}

// The user's edit of the main brief in /compact-brief: saved, and Claude told at its next step.
// An edit that changes nothing is not noted.
async function userEdit($: EngineInterface, patch: BriefPatch): Promise<boolean> {
  const before = await briefOf($)
  const now = await read($, turns)
  const after = mergeBrief(before, patch, now)
  if (sameBrief(before, after)) return false
  await saveBrief($, patch)
  await update($, editNote, () => briefEditNote(after, now))
  return true
}

async function takeEditNote($: EngineInterface): Promise<string[]> {
  const note = await read($, editNote)
  if (!note) return []
  await update($, editNote, () => '')
  return [note]
}

// A compaction that clears tool outputs: the summarizer reads the stubs, or with `clearOnly` there
// is no summary, and the conversation stays with its old outputs stubbed. `inTurn`: the note rides
// Claude's next step (runPending, after the turn, writes none of its own for a clear-only job).
// What a loop's context holds now: the main conversation's from `$.session.usage()`, or a
// subagent's from its `$.agent.list()` row, whose autocompact threshold is not known.
async function readFill($: EngineInterface, args: SmartCompactFillArgs = {}): Promise<SmartCompactFill> {
  const asked = Number(args.top)
  const top = args.top !== undefined && Number.isFinite(asked) && asked >= 0 ? Math.floor(asked) : FILL_TOP
  if (args.agentId) {
    const row = (await $.agent.list()).find(a => a.id === args.agentId)
    const window = row?.contextWindowSize ?? (await $.session.usage()).context.window
    const messages = await $.session.messages({ agentId: args.agentId })
    return contextFill({ ...(row?.tokenCount ? { tokens: row.tokenCount } : {}), window }, messages, top, args.agentId)
  }
  const { context } = await $.session.usage({ breakdown: 'summary' })
  const fold = await read($, folded)
  const at = fold && fold.turn === (await read($, turns)) ? fold.at : undefined
  return contextFill(context, inLatestView(await $.session.messages(), at), top)
}

// A summary just replaced the conversation inside the turn, all but the last exchange.
async function markFolded($: EngineInterface) {
  const turn = await read($, turns)
  const at = (await $.session.messages().catch(() => [])).findLastIndex(m => m.role === 'assistant')
  await update($, folded, () => (at > 0 ? { at, turn } : null))
}

async function clearCompaction(
  $: EngineInterface,
  e: SessionCompactInput,
  next: (e: SessionCompactInput) => Promise<SessionCompactResult>,
  job: PendingCompact,
): Promise<SessionCompactResult> {
  await update($, hooked, () => true)
  // Handed no transcript, the compaction is the fallback the instructions already carry: a summary
  // told to leave those outputs out.
  if (!Array.isArray(e.messages)) return next({ ...e, instructions: job.instructions })
  const done = clearOutputs(e.messages, job.clear!)
  if (!job.clearOnly) return next({ ...e, instructions: job.instructions, messages: done.messages })
  if (!done.cleared) return { skip: 'no tool outputs to clear' }
  // Taken: runPending, which set it, then writes no compaction note of its own.
  await update($, clearing, () => null)
  $.ui.toast(`Cleared ${done.cleared} tool output${done.cleared === 1 ? '' : 's'} · about ${kTokens(done.tokens)} tokens`)
  await appendNote($, clearedNote(done.cleared, done.tokens))
  return { messages: done.messages }
}

// How every compaction's summary opens; the engine puts it at the start of the loop's view.
const SUMMARY_HEAD = 'This session is being continued from a previous conversation'

// The summary at the opening of a loop's view now, as a fingerprint; 'none' before any
// compaction; undefined when the view cannot be read or is still empty. Only the summary is
// fingerprinted: the opening message also carries reminders the engine updates as it goes.
async function headOf($: EngineInterface, agentId?: string): Promise<string | undefined> {
  const api = agentId ? await $.session.messages({ as: 'api', agentId }) : await $.session.messages({ as: 'api' })
  if (!Array.isArray(api) || !api.length) return undefined
  for (const message of api.slice(0, 2))
    for (const block of message.content) {
      const text = (block as { text?: unknown }).text
      if (block.type === 'text' && typeof text === 'string' && text.includes(SUMMARY_HEAD)) return fingerprint(text)
    }
  return 'none'
}

// Whether the summary went from `before` to `now` by a compaction: a summary that is new.
export function replacedHead(before: string | undefined, now: string): boolean {
  return before !== undefined && now !== 'none' && now !== before
}

// Records a loop's summary; true when a compaction left a new one since the last record.
// The first record has nothing to compare with.
async function compactedSince($: EngineInterface, agentId?: string): Promise<boolean> {
  const now = await headOf($, agentId)
  if (now === undefined) return false
  const key = agentId ?? MAIN
  const before = (await read($, heads))[key]
  await update($, heads, map => ({ ...map, [key]: now }))
  return replacedHead(before, now)
}

// Where the hook does not run, what the main conversation reads now. A compaction shows in
// $.session.messages only once its turn is over (a typed /compact, after it ran), so the opening
// message is compared when a prompt arrives and when a turn ends; the first tool call records it.
// After a compaction: the note, the toast when the brief comes back, and the window offer. Then
// the plugin's instructions, whenever this stretch of the conversation has no copy of them yet:
// beside a prompt or a tool result, or at a turn's end in a row that goes with the next prompt.
async function watchMain($: EngineInterface, at: 'prompt' | 'tool' | 'end'): Promise<string[]> {
  if (await read($, hooked)) return []
  const fill = (await $.session.usage()).context.tokens
  const before = await read($, fills)
  // `peak`: the highest fill since the opening message was last compared. A compaction leaves
  // the fill unknown until the next response, or below that peak; only then is the whole view
  // read, and when a compaction of the plugin's or a typed one is still to show.
  if (fill !== undefined && (fill !== before.last || fill > before.peak))
    await update($, fills, f => ({ ...f, last: fill, peak: Math.max(f.peak, fill) }))
  const out: string[] = []
  const known = (await read($, heads))[MAIN] !== undefined
  if (at !== 'tool') {
    const whose = await read($, expected)
    const signal = !known || fill === undefined || fill < before.peak || whose !== ''
    await update($, fills, f => ({ ...f, peak: fill ?? 0 }))
    // A first record has nothing to compare with, so nothing expected can be told apart.
    if (!known && whose) await update($, expected, () => '')
    if (signal && (await compactedSince($))) {
      // Cleared only once it showed: a check before that leaves it for the next one.
      await update($, expected, () => '')
      await update($, composed, () => '')
      await update($, fills, f => ({ ...f, last: fill ?? 0 }))
      // Whoever compacted, the summary took the last copy of the instructions with it.
      await update($, noted, () => '')
      if (whose !== 'own') {
        const saved = await briefOf($)
        out.push(await compactionNote($, undefined, whose !== 'typed'))
        if (whose !== 'typed') {
          if (hasBrief(saved)) $.ui.toast("Compacted · Claude's task brief handed back")
          await update($, windowOffer, state => (state === 'idle' ? 'due' : state))
        }
      }
    }
  } else if (!known) await compactedSince($)
  // The instructions, once in every stretch between compactions and again whenever they change:
  // autocompact keeps the exchange that brings it out of the summary, so a copy written any
  // earlier is read by the summarizer. A new brief brings its own (set_compact_brief).
  const note = await freshNote($)
  if (note) out.push(note)
  return out
}

// The same for a subagent, whose fill the plugin cannot read, but whose compactions show in its
// view as they happen. Its first tool call puts the rules and its skills into its conversation
// (its brief is there already, as its set_compact_brief calls); every CHECK_EVERY calls after,
// it compares the opening message, and after a compaction gives the brief back and the rules again.
async function watchSub($: EngineInterface, agentId: string): Promise<string[]> {
  if (await read($, hooked)) return []
  const count = (await read($, checks))[agentId]
  const n = (count ?? 0) + 1
  const check = count === undefined || n >= CHECK_EVERY
  await update($, checks, map => ({ ...map, [agentId]: check ? 0 : n }))
  if (!check) return []
  const rules = composeInstructions(await readRules($), await skillsOf($, agentId))
  if (count === undefined) {
    await compactedSince($, agentId)
    return rules ? [standingNote(rules)] : []
  }
  if (!(await compactedSince($, agentId))) return []
  return [await compactionNote($, agentId, true), ...(rules ? [standingNote(rules)] : [])]
}

// Compacts the main conversation with `instructions`: through $.session.compact, or in a
// headless session through the /compact command, which reports no skip. `written`: the
// instructions are in the conversation already, so the command carries a short line instead.
async function compactNow($: EngineInterface, instructions: string, written = false): Promise<{ skip?: string }> {
  if (!(await read($, headless))) {
    try {
      const done = await $.session.compact({ instructions })
      await update($, interactive, () => true)
      return done
    } catch (error) {
      if (!isHeadlessRefusal(error)) throw error
      await update($, headless, () => true)
    }
  }
  await update($, ownCompact, () => true)
  try {
    await $.command.run({ command: 'compact', args: written ? SHORT_ARGS : instructions })
    return {}
  } finally {
    await update($, ownCompact, () => false)
  }
}

function runPending($: EngineInterface, job: PendingCompact, attempt = 0) {
  $.clock.after(attempt === 0 ? 250 : 2000, async () => {
    try {
      // The opening message before, so the watch can tell this compaction when it shows.
      if (!(await read($, hooked)) && (await read($, heads))[MAIN] === undefined) await compactedSince($)
      // The hook reads the job, and takes it once it cleared the outputs without a summary.
      if (job.clear) await update($, clearing, () => job)
      let cleared = false
      const done = await compactNow($, job.instructions, job.written).finally(async () => {
        cleared = Boolean(job.clearOnly) && (await read($, clearing)) === null
        await update($, clearing, () => null)
      })
      if (done.skip !== undefined) {
        $.ui.toast(`Compaction skipped: ${done.skip}`)
        return
      }
      // Cleared without a summary: the hook wrote its own note.
      if (cleared) return
      // The note reaches Claude beside the resume prompt, which stays short.
      const note = await compactionNote($)
      await appendNote($, job.resume ? `${note}

Resume with: ${job.resume}` : note)
      // The plugin's own, so the watch does not note it again when it shows.
      if (!(await read($, hooked))) await update($, expected, () => 'own')
      if (job.resume) await $.prompt.submit({ text: RESUME_PROMPT })
    } catch (error) {
      const step = afterFailure(error, attempt)
      if (step === 'retry') runPending($, job, attempt + 1)
      // Nothing is left to compact: the run ended with the turn that queued it.
      else if (step === 'gone') $.ui.log(`${PLUGIN}: queued compaction dropped: the session ended`, { to: 'debug' })
      else $.ui.log(`${PLUGIN}: compaction failed: ${String(error)}`)
    }
  })
}

const WINDOWS = [200_000, 150_000, 100_000]
const WINDOW_ASKED = 'windowAsked'

export const kTokens = (n: number) => `${Math.round(n / 1000)}k`

// Up to two autocompact windows below the current one, the larger first.
export function windowChoices(current: number): number[] {
  return WINDOWS.filter(w => w < current).slice(0, 2)
}

// Once per install, after an autocompact and at the end of its turn, when the question is
// relevant: offer to lower the window, unless the user already set one. The change goes
// through /autocompact, which saves it to user settings and applies it now.
async function offerWindow($: EngineInterface) {
  if (await $.store.get(WINDOW_ASKED)) return
  const breakdown = (await $.session.usage({ breakdown: 'summary' })).context.breakdown
  if (!breakdown) return
  const choices = windowChoices(breakdown.rawMaxTokens)
  if (breakdown.autocompactSource === 'env' || breakdown.autocompactSource === 'settings' || !choices.length) {
    await $.store.set(WINDOW_ASKED, true)
    return
  }
  const labels = choices.map((w, i) => (i === 0 ? `${kTokens(w)} (recommended)` : kTokens(w)))
  let answer: string
  try {
    answer = await $.ui.ask(
      `smart-compact: autocompact runs near ${kTokens(breakdown.rawMaxTokens)} tokens. ` +
        "An earlier compaction keeps Claude's task brief closer to the work it summarizes. Lower the window?",
      { options: [...labels, 'Keep current', 'Ask later'], header: 'Autocompact' },
    )
  } catch {
    return // Dismissed or no one to ask: offer again after an autocompact in a later session.
  }
  if (answer === 'Ask later') return
  await $.store.set(WINDOW_ASKED, true)
  const chosen = choices[labels.indexOf(answer)]
  if (chosen === undefined) return
  const { text } = await $.command.run({ command: 'autocompact', args: kTokens(chosen) })
  $.ui.toast(text ?? `Autocompact window set to ${kTokens(chosen)}. Change it with /autocompact.`)
}

const STRING = { type: 'string' }
const CLEAR_INPUT = {
  description:
    'Optional. Clear older tool outputs before the summarizer reads them: each becomes a one-line stub, so the summary cannot copy them and costs less. ' +
    `true clears all but the ${CLEAR_KEEP_RECENT} most recent results; { keep_recent, tools } chooses. Where the hook is passed over, the summary is told to leave them out.`,
  anyOf: [
    { type: 'boolean' },
    { type: 'object', properties: { keep_recent: { type: 'number' }, tools: { type: 'array', items: STRING } } },
  ],
}
const SKILLS_INPUT = {
  type: 'array',
  items: STRING,
  description:
    'Optional. Skills to load again after a compaction besides those loaded then, by the names the Skill tool takes. ' +
    'Left out, the brief keeps the skills it named; [] clears them.',
}

// In-turn compaction. The compact call lowers the autocompact window for this process alone
// (CLAUDE_CODE_AUTO_COMPACT_WINDOW, which outranks settings and is read at each check), so that
// the threshold falls just under the current fill: autocompact then runs before the next request
// and the turn goes on from the summary, with no turn end and no resume prompt. The variable is
// put back as soon as the compaction shows: by the plugin's hook, or where another plugin passes
// that by, by the next request carrying fewer messages. When no compaction came by the step after next, or the window
// cannot be lowered that far, the compaction runs once the turn ends, as before.
const WINDOW_ENV = 'CLAUDE_CODE_AUTO_COMPACT_WINDOW'
// How far under the current fill the threshold goes; the next request carries more.
const ARM_MARGIN = 1_000
// The main loop's steps (turn.step) a compaction may take to show once the window is lowered.
const ARM_STEPS = 2

// The window that puts the threshold `margin` under `tokens`, for a threshold that sits a fixed
// buffer under its window; undefined when it would not lower the window.
export function armWindow(tokens: number, window: number, threshold: number, margin = ARM_MARGIN): number | undefined {
  const target = tokens - margin + (window - threshold)
  return target > 0 && target < window ? target : undefined
}

// Whether a lowered window has had its chance: the request after the compact call (step
// `step + 1`) is where autocompact runs.
export const armLapsed = (armedAt: number, index: number, steps = ARM_STEPS) => index >= armedAt + steps

// Lowers the window for `job`; false, with nothing changed, where the threshold cannot be put
// under the fill: autocompact off, no fill read yet, a variable the engine holds, or a floor.
async function arm($: EngineInterface, job: PendingCompact): Promise<boolean> {
  const held = await read($, armed)
  if (held) {
    await update($, armed, a => (a ? { ...a, job } : a))
    return true
  }
  const { context } = await $.session.usage({ breakdown: 'summary' })
  const before = context.breakdown
  const tokens = context.tokens
  if (!before?.isAutoCompactEnabled || before.autoCompactThreshold === undefined || tokens === undefined) return false
  const target = armWindow(tokens, before.rawMaxTokens, before.autoCompactThreshold)
  if (target === undefined) return false
  const prior = await $.env.get('CLAUDE_CODE_AUTO_COMPACT_WINDOW')
  try {
    if ((await $.env.set('CLAUDE_CODE_AUTO_COMPACT_WINDOW', String(target)))?.deny !== undefined) return false
    const after = (await $.session.usage({ breakdown: 'summary' })).context.breakdown
    if (after?.isAutoCompactEnabled && after.autoCompactThreshold !== undefined && after.autoCompactThreshold < tokens) {
      const at = await read($, steps)
      await update($, armed, () => ({ prior, job, step: at.index, count: at.count }))
      return true
    }
  } catch (error) {
    $.ui.log(`${PLUGIN}: lowering the autocompact window failed: ${String(error)}`, { to: 'debug' })
  }
  // Not armed: the variable goes back to what it was.
  await $.env
    .set('CLAUDE_CODE_AUTO_COMPACT_WINDOW', prior)
    .catch(error => $.ui.log(`${PLUGIN}: restoring ${WINDOW_ENV} failed: ${String(error)}`))
  return false
}

// Puts the window back; what was armed, or null when nothing was.
async function disarm($: EngineInterface): Promise<Armed | null> {
  const held = await read($, armed)
  if (!held) return null
  await update($, armed, () => null)
  const out = await $.env
    .set('CLAUDE_CODE_AUTO_COMPACT_WINDOW', held.prior)
    .catch(error => ({ deny: String(error) }))
  if (out?.deny !== undefined) $.ui.log(`${PLUGIN}: restoring ${WINDOW_ENV} failed: ${out.deny}`)
  return held
}

// Where the hook is passed over, a new brief's instructions ride the result of the call that saved
// it. Autocompact keeps the exchange that brings it out of the summary, so when that call's step
// (its tool results, siblings included) carries the conversation past the threshold, the compaction
// is put off by one request: the step is then behind the exchange kept, and summarized.
const OFF_ENV = 'DISABLE_AUTO_COMPACT'
// The fill a step's results are projected to within this of the threshold counts as reaching it.
const DEFER_MARGIN = 2_000
// Room left under the model's own limit for the one request that runs over the threshold.
const DEFER_HEADROOM = 8_000
// A step's results as the engine counts them, against an estimate from characters: dense logs,
// hex and numbers run up to about three times higher.
const DEFER_PESSIMISM = 3
// Log lines and code run denser than prose: a low figure errs towards putting the compaction off.
const CHARS_PER_TOKEN = 3

export const estimateTokens = (chars: number) => Math.ceil(chars / CHARS_PER_TOKEN)

// The window that puts the threshold `margin` above `tokens`, for a threshold that sits a fixed
// buffer under its window; undefined when it would not raise the window.
export function deferWindow(tokens: number, window: number, threshold: number, margin = DEFER_MARGIN): number | undefined {
  const target = tokens + margin + (window - threshold)
  return target > window ? target : undefined
}

// After a main-loop tool call: adds its result to the step's count (`note`: it carried a fresh copy
// of the plugin's instructions). A step that carries one puts the next autocompact off by one
// request, whether or not one is due: autocompact keeps the exchange that brings it out of the
// summary, and the engine counts a step's results higher than any estimate from characters; with
// none due the deferral changes nothing. The count only guards that one request against the
// model's own limit; past the guard, the deferral goes and the miss is noted.
async function countStep($: EngineInterface, chars: number, note = false) {
  const at = (await read($, steps)).index
  await update($, stepAdds, s =>
    s.index === at
      ? { ...s, tokens: s.tokens + estimateTokens(chars), note: s.note || note }
      : { index: at, tokens: estimateTokens(chars), note },
  )
  const step = await read($, stepAdds)
  if (!step.note || (await read($, armed))) return
  const { context } = await $.session.usage({ breakdown: 'summary' })
  if (context.tokens === undefined) return
  const projected = context.tokens + DEFER_PESSIMISM * step.tokens
  const held = await read($, deferral)
  if (held) {
    if (held.step === at && !roomFor(projected, context.window)) {
      await undefer($)
      await update($, briefMissed, () => at)
    }
    return
  }
  const done = await deferCompaction($, projected, at, context.window, step.offTried)
  if (done === 'offFailed' || done === 'failed') await update($, stepAdds, s => ({ ...s, offTried: true }))
  if (done === 'deferred') $.ui.log(`${PLUGIN}: autocompact put off by one request, so the new note is summarized`, { to: 'debug' })
  else if (done === 'failed') await update($, briefMissed, () => at)
}

// The same for a note that goes out with a prompt: the turn's first request is put off, and the
// deferral goes at that turn's first step (any index past -1).
async function deferTurnStart($: EngineInterface, chars: number) {
  if (await read($, armed)) return
  const { context } = await $.session.usage({ breakdown: 'summary' })
  if (context.tokens === undefined) return
  const done = await deferCompaction($, context.tokens + DEFER_PESSIMISM * estimateTokens(chars), -1, context.window, false)
  if (done === 'deferred') $.ui.log(`${PLUGIN}: autocompact put off by one request, so the new note is summarized`, { to: 'debug' })
}

// Whether the one request that may run over the threshold fits under the model's own limit.
const roomFor = (projected: number, limit: number) => projected + DEFER_HEADROOM <= limit

// The characters a tool result adds to the conversation, its notes included.
const resultChars = (out: { text?: string; result?: unknown; context?: readonly string[] }) =>
  (out.text ?? (typeof out.result === 'string' ? out.result : JSON.stringify(out.result ?? ''))).length +
  (out.context ?? []).join('').length

// Puts the next autocompact off by one request: autocompact switched off for it (unless that was
// tried in this step and did not take), or else a window raised past the projection. Each is read
// back. 'unneeded': the threshold is already past the projection, for now (a sibling result may
// change that); 'offFailed': the switch did not take and no raise is needed yet; 'failed': nothing
// holds, or the request could reach the model's limit. Nothing changed then.
async function deferCompaction(
  $: EngineInterface,
  projected: number,
  step: number,
  limit: number,
  offTried?: boolean,
): Promise<'deferred' | 'unneeded' | 'offFailed' | 'failed'> {
  const now = (await $.session.usage({ breakdown: 'summary' })).context.breakdown
  if (!now?.isAutoCompactEnabled || now.autoCompactThreshold === undefined || !roomFor(projected, limit)) return 'failed'
  if (!offTried && (await trySet($, 'off', '1', after => !after.isAutoCompactEnabled))) {
    await update($, deferral, d => d && { ...d, step })
    return 'deferred'
  }
  const target = deferWindow(projected, now.rawMaxTokens, now.autoCompactThreshold)
  if (target === undefined) return offTried ? 'unneeded' : 'offFailed'
  if (target <= limit && (await trySet($, 'window', String(target), after =>
    after.autoCompactThreshold !== undefined && after.autoCompactThreshold >= projected))) {
    await update($, deferral, d => d && { ...d, step })
    return 'deferred'
  }
  return 'failed'
}

// Where the user set the autocompact window (by settings, /autocompact or the variable) so near the
// model's limit that the one request a deferral lets over the threshold has little room, a note
// that misses a summary is likelier: said once per window, at the session's start and when it changes.
const MIN_ROOM = 50_000
const USER_SET = new Set(['env', 'settings', 'clientdata'])

export function windowWarning(window: number, threshold: number, limit: number, minRoom = MIN_ROOM): string | undefined {
  const room = limit - threshold
  if (room >= minRoom) return undefined
  const advised = limit - minRoom + (window - threshold)
  return (
    `smart-compact: your autocompact window (${kTokens(window)}) leaves ${kTokens(room)} under the model's ` +
    `${kTokens(limit)} limit. When Claude saves its brief just before a compaction, the plugin puts the ` +
    `compaction off by one request so the summary reads the brief; with this little room it may not. ` +
    `A window of ${kTokens(advised)} or less leaves room. Change it with /autocompact.`
  )
}

// Where an organization manages Claude Code (managed settings), its security plugin passes the
// plugin's session.compact and skill.prompt hooks over, and Claude Code says so at every compaction
// and skill load. The plugin cannot leave those hooks out within a load: they are fixed then, a
// plugin writes no settings, and the hook that could answer its own option (settings.read) is
// passed over too. So with `managed` left at 'auto', it sets the option to 'yes' itself, through
// Claude Code's own `claude plugin configure`; the change reloads it without those hooks. 'no'
// keeps them. Either way the session gets one notice.
export const ORG_NOTICE =
  "smart-compact: this Claude Code is managed by an organization, whose security plugin passes some of the plugin's " +
  'hooks over. The plugin works around them, so a few features may be a teeny bit less reliable here.'
const ORG_NOTICED = 'orgNoticedFor'
const ORG_TRIED = 'managedTriedFor'

// The installed plugin whose directory is `root`, by its full id; undefined for a copy loaded from
// a folder of its own (--plugin-dir), or output that is not the list.
export function ownPluginId(listJson: string, root: string): string | undefined {
  const norm = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  try {
    const list = JSON.parse(listJson) as { id?: unknown; installPath?: unknown }[]
    if (!Array.isArray(list)) return undefined
    const hit = list.find(p => typeof p.installPath === 'string' && norm(p.installPath) === norm(root))
    return typeof hit?.id === 'string' ? hit.id : undefined
  } catch {
    return undefined
  }
}

async function hasPolicy($: EngineInterface): Promise<boolean> {
  const policy = await $.settings.read({ source: 'policy' })
  return Boolean(policy && typeof policy === 'object' && Object.keys(policy).length)
}

// Whether a compaction the plugin did not start is expected to pass its hook over: told so, or
// managed settings found (the option is not set yet in that first session, nor for a copy loaded
// from a folder), until the hook is seen to run. 'no' is the user saying that it runs.
async function passedOver($: EngineInterface, managed: string): Promise<boolean> {
  if (managed === 'yes') return true
  if (managed === 'no' || (await read($, hooked))) return false
  return hasPolicy($).catch(() => false)
}

async function orgSetup($: EngineInterface, managed: string) {
  if (managed !== 'yes' && !(await hasPolicy($))) return
  const id = await $.session.id()
  if ((await $.store.get(ORG_NOTICED)) !== id) {
    await $.store.set(ORG_NOTICED, id)
    $.ui.toast(ORG_NOTICE)
  }
  // One try a session: a failure is tried again in the next one.
  if (managed !== 'auto' || (await $.store.get(ORG_TRIED)) === id) return
  await $.store.set(ORG_TRIED, id)
  // `configure` takes the full id (name@marketplace), which only the installed list gives, by path.
  const listed = await $.process
    .run(['claude', 'plugin', 'list', '--json'])
    .catch(error => ({ exitCode: -1, stdout: '', stderr: String(error) }))
  const own = listed.exitCode === 0 ? ownPluginId(listed.stdout, $.plugin.root) : undefined
  if (!own) {
    $.ui.log(`${PLUGIN}: managed settings found, but this copy is not an installed plugin (${$.plugin.root}); the Organization-managed option is left as it is`, { to: 'debug' })
    return
  }
  const ran = await $.process
    .run(['claude', 'plugin', 'configure', own, '--values-stdin'], { stdin: JSON.stringify({ managed: 'yes' }) })
    .catch(error => ({ exitCode: -1, stdout: '', stderr: String(error) }))
  $.ui.log(
    ran.exitCode === 0
      ? `${PLUGIN}: managed settings found; the Organization-managed option is set, and the plugin reloads without the hooks they pass over`
      : `${PLUGIN}: setting the Organization-managed option failed (${ran.stderr.trim().slice(0, 200) || `exit ${ran.exitCode}`}); tried again next session`,
    { to: 'debug' },
  )
}

async function watchWindow($: EngineInterface, at: 'start' | 'change') {
  if ((await read($, deferral)) || (await read($, armed))) return
  const { context } = await $.session.usage({ breakdown: 'summary' })
  const now = context.breakdown
  if (!now) return
  const seen = `${now.autocompactSource}:${now.rawMaxTokens}:${context.window}`
  const before = await read($, lastWindow)
  await update($, lastWindow, () => seen)
  // The first reading counts as a change: the session's start may come before the breakdown does.
  if (before === seen) return
  if (!now.isAutoCompactEnabled || now.autoCompactThreshold === undefined || !USER_SET.has(now.autocompactSource)) return
  const text = windowWarning(now.rawMaxTokens, now.autoCompactThreshold, context.window)
  const key = `windowWarned:${seen}`
  if (!text || (await $.store.get(key))) return
  await $.store.set(key, true)
  $.ui.toast(text)
}

// The two variables a deferral changes, read and written by their literal names.
const readDeferVar = ($: EngineInterface, how: Deferral['how']) =>
  how === 'window' ? $.env.get('CLAUDE_CODE_AUTO_COMPACT_WINDOW') : $.env.get('DISABLE_AUTO_COMPACT')
const writeDeferVar = ($: EngineInterface, how: Deferral['how'], value: string | undefined) =>
  how === 'window' ? $.env.set('CLAUDE_CODE_AUTO_COMPACT_WINDOW', value) : $.env.set('DISABLE_AUTO_COMPACT', value)
const deferVarName = (how: Deferral['how']) => (how === 'window' ? WINDOW_ENV : OFF_ENV)

// Sets the variable `how` names to `value` and keeps it, recorded as the deferral, when the
// breakdown read back passes `holds`; otherwise puts the variable back.
async function trySet(
  $: EngineInterface,
  how: Deferral['how'],
  value: string,
  holds: (after: { isAutoCompactEnabled: boolean; autoCompactThreshold?: number }) => boolean,
): Promise<boolean> {
  const prior = await readDeferVar($, how)
  try {
    if ((await writeDeferVar($, how, value))?.deny === undefined) {
      const after = (await $.session.usage({ breakdown: 'summary' })).context.breakdown
      if (after && holds(after)) {
        await update($, deferral, () => ({ how, prior, step: -1 }))
        return true
      }
    }
  } catch (error) {
    $.ui.log(`${PLUGIN}: setting ${deferVarName(how)} failed: ${String(error)}`, { to: 'debug' })
  }
  await writeDeferVar($, how, prior).catch(error => $.ui.log(`${PLUGIN}: restoring ${deferVarName(how)} failed: ${String(error)}`))
  return false
}

// Puts a deferral back; called once the request after the deferring step has gone out, and at a
// turn's end or the next prompt in case it did not.
async function undefer($: EngineInterface) {
  const held = await read($, deferral)
  if (!held) return
  await update($, deferral, () => null)
  const out = await writeDeferVar($, held.how, held.prior).catch(error => ({ deny: String(error) }))
  if (out?.deny !== undefined) $.ui.log(`${PLUGIN}: restoring ${deferVarName(held.how)} failed: ${out.deny}`)
}

// The note after an in-turn compaction, with the resume line Claude gave. `carry`: the hook was
// passed over, so the summarizer never had the instructions, and the brief comes back whole.
async function inTurnNote($: EngineInterface, job: PendingCompact, carry = false): Promise<string> {
  const note = await compactionNote($, undefined, carry)
  const next = job.carried ? afterCarried(job) : job.resume ? `Continue with: ${job.resume}` : ''
  return [note, job.delayed || job.carried ? '' : IN_TURN_KEPT, next].filter(Boolean).join('\n\n')
}

// What a compaction carried to the next turn leaves Claude to do: that turn is the plugin's resume
// prompt, so without a resume line it only ends, and the user's last question still waits.
const afterCarried = (job: PendingCompact) =>
  job.resume
    ? `Continue with: ${job.resume}`
    : 'Nothing to resume. End this turn now with no reply: it only ran the compaction you asked for, ' +
      'and whatever you last asked the user still waits for their answer.'

// The armed compaction showed without the plugin's hook: the watch is told it was the plugin's
// own, and the note waits for the next tool result or the turn's end.
async function shownInTurn($: EngineInterface) {
  const held = await disarm($)
  if (!held) return
  if (!(await read($, hooked))) await update($, expected, () => 'own')
  await update($, owedNote, () => held.job)
  await markFolded($)
  $.ui.toast('Compacted inside the turn')
}

// The armed compaction did not come: it waits for the turn's end (carryOver), and Claude is told so.
async function lapsed($: EngineInterface) {
  const held = await disarm($)
  if (!held) return
  await update($, pending, () => held.job)
  await update($, owedNote, () => null)
  await update($, lapsedNote, () => (held.job.carried ? 'end' : 'next'))
}

// At a turn's end, a compaction still owed: the window goes down for the next turn, and the resume
// prompt starts it at once, so autocompact runs before its first request and Claude Code shows no
// /compact row for it. A job that already had that chance, or a window that cannot go under the
// fill, runs as the plugin's own compaction instead.
async function carryOver($: EngineInterface, job: PendingCompact) {
  const carried = !job.carried && (await arm($, { ...job, carried: true }).catch(error => {
    $.ui.log(`${PLUGIN}: lowering the autocompact window failed: ${String(error)}`, { to: 'debug' })
    return false
  }))
  if (!carried) return runPending($, job)
  // Where the hook is passed over, the note after the compaction waits for a tool call: what to do
  // goes in now, beside the prompt, which stays short. Where it runs, the note after it says so.
  if (!(await read($, hooked))) await appendNote($, `[smart-compact] After the compaction: ${afterCarried(job)}`)
  $.clock.after(250, () =>
    $.prompt.submit({ text: RESUME_PROMPT }).catch(error => $.ui.log(`${PLUGIN}: resume prompt failed: ${String(error)}`)),
  )
}

// At a main-loop tool call: a lowered window the request after the compact call went out with,
// and no compaction showed, has lapsed. Then whatever note is owed about it.
async function inTurnNotes($: EngineInterface): Promise<string[]> {
  const held = await read($, armed)
  if (held && (await read($, steps)).index > held.step) await lapsed($)
  const out: string[] = []
  const owed = await read($, owedNote)
  if (owed) {
    await update($, owedNote, () => null)
    out.push(await inTurnNote($, owed, true))
  }
  const lapse = await read($, lapsedNote)
  if (lapse) {
    await update($, lapsedNote, () => '')
    out.push(LAPSED_NOTES[lapse])
  }
  return out
}

// The engine's notices about this plugin that the user has nothing to act on: its hooks module
// loaded again, or another plugin passed one of its hooks by where the plugin makes up for it
// (an organization's security plugin, for skill loads and compactions). The text comes with or
// without the plugin's name in front.
const QUIET_NOTICES = [/^reloaded \(\d+ hooks?:/, /^its (skill\.prompt|session\.compact) hook was skipped\b/]
export const isQuietNotice = (text: string) => {
  const own = text.startsWith(`${PLUGIN}: `) ? text.slice(PLUGIN.length + 2) : text
  return QUIET_NOTICES.some(re => re.test(own))
}

export const register: Register = (on, options) => {
  // The API other plugins call: `await $.smartCompact.fill()` (types/index.d.ts).
  // The noun's method is an event, answered by this plugin's own hook below, which has a `$`; the
  // method itself runs only if that hook was passed over.
  on('engine.create', async (_$, e, next) => ({
    ...(await next(e)),
    smartCompact: { fill: async () => Promise.reject(new Error('smart-compact did not answer smartCompact.fill')) },
  }))
  on('smartCompact.fill', async ($, e) => ({ value: await readFill($, e ?? {}) }))
  const check = {
    grantCheck: String(options.grantCheck ?? 'judge'),
    grantMaxTurns: Number(options.grantMaxTurns ?? 30),
  }
  const briefEvery = Number(options.briefReminderCalls ?? 25)
  const reloadPatience = Math.max(0, Number(options.reloadPatience ?? RELOAD_PATIENCE) || 0)
  // An organization-managed Claude Code passes the plugin's session.compact and skill.prompt hooks
  // over at every compaction and skill load, and Claude Code says so each time. Told so, the plugin
  // leaves them out and works around them from the start, as it does there anyway.
  const managedOption = String(options.managed ?? 'auto')
  const managed = managedOption === 'yes'
  checkModel = String(options.briefCheck ?? 'haiku').trim() || 'off'

  on('session.start', async ($, e, next) => {
    await orgSetup($, managedOption).catch(error => $.ui.log(`${PLUGIN}: checking for managed settings failed: ${String(error)}`, { to: 'debug' }))
    await watchWindow($, 'start').catch(error => $.ui.log(`${PLUGIN}: checking the window failed: ${String(error)}`, { to: 'debug' }))
    await $.tool.register({
      name: 'compact',
      description:
        'Compacts this conversation like /compact <instructions>: before your next request where it can (after your next step where Claude Code passes the plugin\'s compaction hook over), and ' +
        'the turn goes on from the summary; if the turn ends first, as the next turn starts, which the plugin starts at once; otherwise once the current turn ends. The result says which. ' +
        'Load the smart-compact skill first for the rules. Runs without asking only while a grant is active ' +
        'and still judged to cover the current work; otherwise the permission mode decides (the auto-mode ' +
        'classifier, or the user). With `resume`, what to continue with is given back after compaction (as a prompt, when it ran at the end of the turn). ' +
        'Main conversation only: a subagent keeps a brief with set_compact_brief for its autocompact instead.',
      inputSchema: {
        type: 'object',
        properties: {
          context: {
            ...STRING,
            description:
              "The standing context: what the task is, what was decided and why, constraints. Replaces the saved brief's `context`, so include what of those still applies. " +
              'Items for the summary to keep or leave out go in `keep` and `drop`.',
          },
          reason: { ...STRING, description: 'One line for the user on why now.' },
          resume: { ...STRING, description: 'Optional. What to continue with after compaction.' },
          keep: {
            type: 'array',
            items: STRING,
            description: 'Optional. Items this summary must carry; replaces the brief\'s keep list. Left out, the saved list applies.',
          },
          drop: {
            type: 'array',
            items: STRING,
            description: 'Optional. Items this summary must leave out; replaces the brief\'s drop list. Left out, the saved list applies.',
          },
          skills: SKILLS_INPUT,
          clear: CLEAR_INPUT,
        },
        required: ['context', 'reason'],
      },
      isDeferred: false,
    })
    await $.tool.register({
      name: 'clear_tool_outputs',
      description:
        'Clears older tool outputs from this conversation without summarizing it: each cleared result becomes a one-line stub naming the call, ' +
        'and everything else (your messages, the user\'s, the reasoning, recent outputs) stays word for word. Use it when large outputs you no longer need ' +
        '(file reads, search dumps, logs) fill the context but the conversation itself still matters. Runs before your next request where it can, otherwise when the turn ends. ' +
        'Results under about 150 tokens, errors and the plugin\'s own calls are left. Not where an organization\'s setup passes the plugin\'s compaction hook over: ' +
        'there, use compact with `clear` instead. Main conversation only.',
      inputSchema: {
        type: 'object',
        properties: {
          keep_recent: {
            type: 'number',
            description: `Optional. How many of the most recent tool results stay whole. Default ${CLEAR_KEEP_RECENT}.`,
          },
          tools: {
            type: 'array',
            items: STRING,
            description: 'Optional. Clear only the outputs of these tools (Read, Bash, Grep, mcp__server__tool). Left out, any tool.',
          },
          reason: { ...STRING, description: 'One line for the user on why now.' },
        },
        required: ['reason'],
      },
      isDeferred: false,
    })
    await $.tool.register({
      name: 'set_compact_brief',
      description:
        'Saves your task brief: what has to survive when this conversation is compacted. Nothing is compacted now; every later compaction uses it: ' +
        'the compact tool, /compact, idle compaction, and autocompact, which can run mid-turn without warning.\n\n' +
        'Each part has its own job. `context` is for you: it comes back word for word after every compaction. ' +
        '`keep` and `drop` steer the summary: what it must carry, and what it must not mention. ' +
        '`next` and `skills` say how the work picks back up.\n\n' +
        'Send only the parts that change: a part you send replaces that whole part, one you leave out stays as saved, and "" or [] clears it.\n\n' +
        'Call it when a long task starts, when a step finishes, as soon as the user decides something or corrects you, and once you are oriented after a compaction. ' +
        'get_compact_brief shows what is saved. In a subagent, it saves the subagent\'s own brief.',
      inputSchema: {
        type: 'object',
        properties: {
          context: {
            ...STRING,
            description:
              'Your standing context, as you would brief someone taking the work over: what the task is and which files hold its state, what was decided and why, constraints, open questions, dead ends not to retry. ' +
              'Comes back to you word for word after every compaction, and subagents you start are shown it. What the summary should keep or leave out goes in `keep` and `drop`, not here.',
          },
          keep: {
            type: 'array',
            items: STRING,
            description:
              'What the next summary must copy from this conversation, one item per entry: exact text that no file holds and the next step needs. Not what `context` already says. Name each item, where it came from and its form, rather than pasting it: "the 14 failing test ids from the first run, as printed".',
          },
          drop: {
            type: 'array',
            items: STRING,
            description:
              'What the next summary must not mention at all, one item per entry, each named plainly: "the abandoned regex approach", "the build logs from before the fix". ' +
              'It leaves no trace: when one line of it still helps (a dead end not to retry), put that line in `context`. ' +
              "Don't repeat a superseded value anywhere in the brief, here included: give only the current one, in `context`.",
          },
          next: {
            ...STRING,
            description:
              'For /loop and scheduled tasks. One line: the concrete thing the next firing should start with, shown to you beside its prompt ("check CI on #42; merge if green").',
          },
          skills: SKILLS_INPUT,
          keep_on_clear: {
            type: 'boolean',
            description:
              'Set it only when the user asks. true: a /clear carries `context`, `next` and `skills` (not `keep` or `drop`) into the conversation that follows. Off by default.',
          },
        },
      },
      isDeferred: false,
    })
    await $.tool.register({
      name: 'context_fill',
      description:
        'Reports how full your context is: the tokens in use of the window, how far off autocompact is, what fills it as /context counts it, ' +
        'and the largest tool outputs still in the conversation, with what clear_tool_outputs would free. ' +
        'Read it before deciding whether to compact or clear, or before a step that will read a lot. No model call, nothing changes. ' +
        "In a subagent, reports the subagent's own context.",
      inputSchema: {
        type: 'object',
        properties: { top: { type: 'number', description: `Optional. How many of the largest tool outputs to list. Default ${FILL_TOP}.` } },
      },
      isDeferred: false,
    })
    await $.tool.register({
      name: 'get_compact_brief',
      description:
        'Shows the task brief saved with set_compact_brief, with when it was saved, its next step and its skills. ' +
        'Read it before changing a list you do not remember exactly, since a list you send replaces the saved one, or after a compaction to see its keep and drop lists. ' +
        "In a subagent, shows the subagent's own brief.",
      inputSchema: { type: 'object', properties: {} },
      isDeferred: false,
    })
    await $.tool.register({
      name: 'request_grant',
      description:
        'Asks for permission to compact without asking each time until release_grant. Opens a dialog for the user ' +
        'unless a grant already applies, a saved skill choice decides it, `ask` is false, or the caller is a subagent. ' +
        'With `skill`, requests the grant a loaded skill asks for with its SMART-COMPACT:REQUEST_GRANT line.',
      inputSchema: {
        type: 'object',
        properties: {
          scope: {
            ...STRING,
            description: 'The task the grant covers; with `skill`, the text after the skill\'s SMART-COMPACT:REQUEST_GRANT: line.',
          },
          label: { ...STRING, description: 'Three or four words naming that task, for the prompt footer.' },
          skill: {
            ...STRING,
            description: 'The loaded skill whose SMART-COMPACT:REQUEST_GRANT line this passes on, as the Skill tool names it.',
          },
          ask: {
            type: 'boolean',
            description:
              'false: never open a dialog. Only a grant already active or the user\'s saved "Always" for `skill` applies. Default true.',
          },
        },
        required: ['scope', 'label'],
      },
      isDeferred: false,
    })
    await $.tool.register({
      name: 'release_grant',
      description: 'Ends the active compact grant once the task it covered is done.',
      inputSchema: { type: 'object', properties: {} },
      isDeferred: false,
    })
    await $.command.register({
      name: BRIEF_COMMAND,
      description: "View and edit Claude's task brief; shows the compact grant and saved skill choices",
      argumentHint: 'keep <item> | drop <item> | next <step> | clear keep|drop|next|all | carry on|off',
      immediate: true,
    })
    // A process started with --resume gets back that session's grant and brief.
    await $.session
      .id()
      .then(id => bind($, id))
      .catch(error => $.ui.log(`${PLUGIN}: restoring the session's grant and brief failed: ${String(error)}`, { to: 'debug' }))
    return next(e)
  })

  // The permission decision for compact. A grant that still stands allows it; a lapsed or
  // stale one is withdrawn, and the call goes to the mode's decider: the auto-mode
  // classifier, which reads the conversation and the call's reason, or the user's dialog.
  on('tool.check', { tool: COMPACT_TOOL }, async ($, e, next) => {
    if (e.agentId) return { decision: 'deny', reason: SUBAGENT_COMPACT }
    const engine = await next(e)
    if (engine.decision === 'deny' || (engine.decision === 'allow' && engine.rule)) return engine
    const held = await grantOf($)
    if (!held) return { decision: 'ask', reason: 'No compact grant is active.' }
    const { reason = '' } = (e.input ?? {}) as { reason?: string }
    const verdict = await grantStands($, held, reason, check)
    if (verdict.valid) return { decision: 'allow', reason: `Compact grant (${held.scope}): ${verdict.why}` }
    await setGrant($, null)
    $.ui.toast(`Compact grant withdrawn: ${verdict.why}`)
    return { decision: 'ask', reason: `The compact grant for "${held.scope}" no longer applies: ${verdict.why}` }
  }).catch(() => ({ decision: 'ask' as const, reason: 'The compact grant check failed.' }))

  // Clearing summarizes nothing where the hook runs, and what it clears can be run again. Until the
  // hook is known to run, the compaction it brings may summarize instead: it is decided as compact's.
  on('tool.check', { tool: CLEAR_TOOL }, async ($, e, next) => {
    if (e.agentId) return { decision: 'deny', reason: SUBAGENT_COMPACT }
    if (await read($, hooked)) return { decision: 'allow', reason: 'Clearing tool outputs summarizes nothing.' }
    if (await passedOver($, managedOption)) return { decision: 'allow', reason: 'Nothing is cleared here: the call says to use compact.' }
    const engine = await next(e)
    if (engine.decision === 'deny' || (engine.decision === 'allow' && engine.rule)) return engine
    return (await grantOf($)) ? { decision: 'allow', reason: 'A compact grant is active.' } : { decision: 'ask', reason: 'No compact grant is active.' }
  }).catch(() => ({ decision: 'ask' as const, reason: 'The compact grant check failed.' }))

  // The other tools change nothing the user has not been asked about, or ask themselves.
  for (const name of ['set_compact_brief', 'get_compact_brief', 'context_fill', 'request_grant', 'release_grant'])
    on('tool.check', { tool: `mcp__${PLUGIN}__${name}` }, () => ({ decision: 'allow' as const }))

  on('tool.call', { tool: FILL_TOOL }, async ($, e) => ({
    result: fillReport(await readFill($, { top: (e as unknown as { top?: number }).top, agentId: e.agentId })),
  }))

  on('tool.call', { tool: CLEAR_TOOL }, async ($, e) => {
    if (e.agentId) return { result: SUBAGENT_COMPACT }
    if (await passedOver($, managedOption))
      return {
        result:
          "Nothing cleared: an organization's setup passes the plugin's compaction hook over here, so outputs cannot be cleared without a summary. " +
          'Call compact with `clear` instead: the summary is told to leave those outputs out.',
      }
    const given = e as unknown as { keep_recent?: unknown; tools?: unknown }
    const asked = clearSpec({ keep_recent: given.keep_recent, tools: given.tools })!
    const preview = clearOutputs(await $.session.messages(), asked)
    if (!preview.cleared)
      return { result: `Nothing to clear: no tool output older than the ${asked.keepRecent} most recent is long enough to be worth it${asked.tools ? ' among those tools' : ''}.` }
    // Where the hook does not run after all, this is the compaction that comes: told to leave the outputs out.
    const instructions = [composeInstructions(await readRules($), await skillsOf($), briefBody((await briefOf($)) ?? { context: '', turn: 0 }, false)), clearInstruction(asked)]
      .filter(Boolean)
      .join('\n\n')
    const job: PendingCompact = { instructions, clear: asked, clearOnly: true }
    const size = `${preview.cleared} output${preview.cleared === 1 ? '' : 's'}, about ${kTokens(preview.tokens)} tokens`
    const inTurn = await arm($, job).catch(error => {
      $.ui.log(`${PLUGIN}: lowering the autocompact window failed: ${String(error)}`, { to: 'debug' })
      return false
    })
    if (inTurn) {
      await update($, pending, () => null)
      await remember($, e.tool_use_id, `Clearing ${size} before the next request`)
      return { result: `Clearing ${size} before your next request. Carry on with the work; a note says when it is done.` }
    }
    await update($, pending, () => job)
    await remember($, e.tool_use_id, `Clearing ${size} when the turn ends`)
    return { result: `Clearing ${size} once this turn ends. Carry on, or end the turn if the work is done.` }
  })

  on('tool.call', { tool: COMPACT_TOOL }, async ($, e) => {
    const input = e as unknown as { context: string; reason: string; resume?: string; skills?: unknown; clear?: unknown }
    // The call's context becomes the brief's, and its keep and drop lists replace the saved ones;
    // lists it leaves out stay. The resume prompt is the next step too; without one, the next step
    // saved before stands.
    const patch = briefPatch(e as unknown as Record<string, unknown>)
    delete patch.next
    if (input.resume !== undefined) patch.next = input.resume
    const brief = await saveBrief($, patch)
    const clear = clearSpec(input.clear)
    const composed = composeInstructions(await readRules($), await skillsOf($), briefBody(brief, false))
    const instructions = clear ? [composed, clearInstruction(clear)].filter(Boolean).join('\n\n') : composed
    // Headless, the compaction runs as a /compact command, whose arguments Claude Code shows as a
    // message: the instructions go into the conversation here, beside this call, instead. Unless
    // the session is known not to be headless, since the desktop app may show it only at turn end.
    const written = !(await read($, interactive))
    const job: PendingCompact = { instructions, resume: input.resume, ...(written ? { written } : {}), ...(clear ? { clear } : {}) }
    if (!(await read($, hooked))) {
      // Where the hook is passed over, the in-turn autocompact gets no instructions, and it keeps the
      // exchange that brings it out of the summary. So the instructions ride this result, and the
      // window goes down at the next step: the compaction comes a request later, this call summarized.
      // Should the turn end first, the window goes down for the next turn's first request (carryOver).
      const note = await freshNote($)
      const at = (await read($, steps)).index
      await update($, armNext, () => ({ job: { ...job, delayed: true }, step: at }))
      await update($, pending, () => null)
      await remember($, e.tool_use_id, `Compacting after the next step · ${SHOW}`)
      return {
        result:
          'Compaction runs after your next step, inside this turn. Carry on with the work: you continue from ' +
          'the summary, and a note after it says which skills to load again.' + endEarly(input.resume),
        ...(note ? { context: [note] } : {}),
      }
    }
    const inTurn = await arm($, job).catch(error => {
      $.ui.log(`${PLUGIN}: lowering the autocompact window failed: ${String(error)}`, { to: 'debug' })
      return false
    })
    if (inTurn) {
      await update($, pending, () => null)
      await remember($, e.tool_use_id, `Compacting before the next request · ${SHOW}`)
      // Nothing is written beside this call: the compaction keeps it after the summary, unread by
      // the summarizer. Where the hook is passed over, the note gives the brief back instead.
      return {
        result:
          'Compaction runs before your next request, inside this turn. Carry on with the work: you continue ' +
          'from the summary, and a note after it says which skills to load again.' + endEarly(input.resume),
      }
    }
    await update($, pending, () => job)
    await remember($, e.tool_use_id, `Compaction queued · ${SHOW}`)
    return {
      result:
        'Compaction queued for the end of this turn. End the turn now' +
        (input.resume ? '; the work resumes automatically afterwards.' : '.'),
      ...(written ? { context: [`${OWN_HEAD}

${instructions}`] } : {}),
    }
  })

  on('tool.call', { tool: `mcp__${PLUGIN}__set_compact_brief` }, async ($, e) => {
    const patch = briefPatch(e as unknown as Record<string, unknown>)
    if (!Object.keys(patch).length)
      return { result: 'Nothing saved: give at least one of context, keep, drop, next, skills or keep_on_clear.' }
    const saved = await saveBrief($, patch, e.agentId)
    const instructions = briefBody(saved)
    await remember($, e.tool_use_id, e.agentId ? 'Subagent brief saved' : `Brief saved · ${SHOW}`)
    if (e.agentId) return { result: 'Brief saved as this subagent\'s own. Your next autocompact keeps it.' }
    const clear = patch.keepOnClear === undefined ? '' : saved.keepOnClear ? ' A /clear carries it into the next conversation.' : ' A /clear drops it.'
    const result = `Brief saved. The next compaction keeps it, including an autocompact mid-turn.${clear}`
    // Where the hook is passed over, the new brief goes into the conversation with this very
    // result: autocompact keeps only the exchange that brings it out of the summary, and this one
    // is behind whatever comes next.
    const note = (await read($, hooked)) ? undefined : await freshNote($)
    if (!note) return { result }
    await countStep($, result.length + note.length + instructions.length, true).catch(error =>
      $.ui.log(`${PLUGIN}: counting the step failed: ${String(error)}`, { to: 'debug' }),
    )
    return { result, context: [note] }
  })

  on('tool.call', { tool: `mcp__${PLUGIN}__get_compact_brief` }, async ($, e) => {
    const saved = await briefOf($, e.agentId)
    await remember($, e.tool_use_id, saved ? `Brief read · ${SHOW}` : 'No brief saved')
    return { result: briefReadout(saved, await read($, turns), Boolean(e.agentId)) }
  })

  on('tool.call', { tool: `mcp__${PLUGIN}__request_grant` }, async ($, e) => {
    const { scope, label, skill, ask } = e as unknown as { scope: string; label?: string; skill?: string; ask?: boolean }
    // A subagent never opens a dialog: whoever spawned it passed on their grant, if they held one.
    const canAsk = ask !== false && !e.agentId
    if (skill) {
      // Where skill.prompt passes over this plugin, Claude passes the skill's request line on here.
      const known = (await skillsOf($, e.agentId)).includes(skill) || (await read($, invoked)).includes(skill)
      const got = await grantForSkill($, skill, scope, { canAsk, trustAlways: known, agentId: e.agentId })
      if ('refused' in got) return { deny: `Not granted: ${got.refused}.` }
      await setCalls($, 0, e.agentId)
      await remember($, e.tool_use_id, `Grant active · ${SHOW}`)
      return {
        result:
          got.outcome === 'kept'
            ? `A compact grant is already active (${got.grant.scope}); it covers ${skill}'s work.`
            : `Compact grant active for ${skill}: ${grantLabel(got.grant)}. Keep the task brief current with set_compact_brief.`,
      }
    }
    const current = await grantOf($, e.agentId)
    // A skill's grant may be raised to the user's; the user's own is already the widest.
    if (current?.source === 'user') return { result: 'A compact grant is already active.' }
    if (!canAsk) {
      if (current) return { result: `A compact grant is already active (${current.scope}).` }
      return {
        deny: e.agentId
          ? 'Not granted: a subagent cannot ask the user, and the agent that started it held no grant.'
          : 'Not granted: no grant is active, and the request allowed no dialog.',
      }
    }
    let answer: string
    try {
      answer = await $.ui.ask(`Allow Claude to compact without asking during: ${scope}?`, {
        options: ['Allow', 'Ask each time'],
        header: 'Compact',
      })
    } catch {
      return { deny: 'The user dismissed the grant request.' }
    }
    if (answer !== 'Allow') return { deny: `Not granted. The user answered: ${answer}` }
    const held: Grant = { scope, label, source: 'user', turn: await read($, turns) }
    await setGrant($, held)
    await setCalls($, 0)
    await remember($, e.tool_use_id, `Grant active · ${SHOW}`)
    return { result: `Compact grant active: ${grantLabel(held)}. Keep the task brief current with set_compact_brief.` }
  })

  on('tool.call', { tool: `mcp__${PLUGIN}__release_grant` }, async ($, e) => {
    await setGrant($, null, e.agentId)
    return { result: 'Compact grant released.' }
  })

  // Skills loaded through the Skill tool are recorded here as well: where an organization
  // manages Claude Code, skill.prompt passes over this plugin and records nothing. A
  // subagent's load is marked while it runs, since skill.prompt does not say which loop loads.
  on('tool.call', { tool: 'Skill' }, async ($, e, next) => {
    if (e.agentId) await update($, loading, map => ({ ...map, [e.skill]: e.agentId! }))
    try {
      const out = await next(e)
      if (out.deny === undefined) await noteSkill($, e.skill, e.agentId)
      return out
    } finally {
      if (e.agentId) await update($, loading, ({ [e.skill]: _, ...rest }) => rest)
    }
  }).catch(($, e, next) => next(e))

  on('command.run', async ($, e, next) => {
    await update($, invoked, list => (list.includes(e.command) ? list : [...list, e.command]))
    // A skill typed as /name after a compaction is loaded again, wherever skill.prompt is passed over.
    await settleReload($, e.command)
    return next(e)
  }).catch(($, e, next) => next(e))

  // A /compact the user types (the plugin's own never reaches its hooks). Where session.compact
  // passes over this plugin, the arguments carry its instructions, the user's text last, and
  // the note follows the compaction.
  on('command.run', { command: 'compact' }, async ($, e, next) => {
    if (await read($, hooked)) return next(e)
    const instructions = await standingInstructions($, undefined, e.args)
    // The opening message before, so the compaction shows when the next prompt arrives.
    if ((await read($, heads))[MAIN] === undefined) await compactedSince($)
    await update($, composed, () => instructions)
    await update($, expected, () => 'typed')
    try {
      return await next({ ...e, args: instructions })
    } catch (error) {
      await update($, expected, () => '')
      await update($, composed, () => '')
      throw error
    }
  }).catch(($, e, next) => next(e))

  // A subagent starts with its own copy of the grant of the loop that spawned it, so it
  // never needs a dialog for work that loop was already allowed to do.
  on('agent.spawn', async ($, e, next) => {
    // The spawning loop's standing brief goes with the task, as context the subagent does not own.
    const inherited = typeof e.prompt === 'string' ? inheritedBrief(await briefOf($, e.parentAgentId)) : ''
    const out = await next(inherited ? { ...e, prompt: `${e.prompt}\n\n${inherited}` } : e)
    const held = await grantOf($, e.parentAgentId)
    if (out.agentId && held) await setGrant($, held, out.agentId)
    return out
  }).catch(($, e, next) => next(e))

  // What a loop's model reads beside a tool result, which the user never sees: where the hook
  // does not run, the note after a compaction mid-turn and the instructions near one; and while
  // the loop holds a grant or a brief, every briefEvery calls, a reminder to bring the brief up to date.
  on('tool.call', async ($, e, next) => {
    // A dialog the plugin opens (AskUserQuestion) is no work of the loop's.
    if (next.origin.plugin === PLUGIN) return next(e)
    const out = await next(e)
    if (out.deny !== undefined) return out
    // Skills a compaction left owed: checked first, so a compaction found at this call does not
    // count it. A Skill call is the reload itself, not other work.
    const warning =
      e.tool === 'Skill' || e.tool.startsWith(`mcp__${PLUGIN}__`)
        ? undefined
        : await checkReload($, 'tool', reloadPatience, e.agentId).catch(error => {
            $.ui.log(`${PLUGIN}: skill reload check failed: ${String(error)}`, { to: 'debug' })
            return undefined
          })
    // An in-turn compaction's note, or word that it did not come, rides the next tool result.
    const turnNotes = e.agentId ? [] : await inTurnNotes($).catch(error => {
      $.ui.log(`${PLUGIN}: in-turn compaction check failed: ${String(error)}`, { to: 'debug' })
      return [] as string[]
    })
    turnNotes.push(...(await takeCheckNote($, e.agentId).catch(() => [] as string[])))
    if (!e.agentId) turnNotes.push(...(await takeEditNote($).catch(() => [] as string[])))
    if (e.tool.startsWith(`mcp__${PLUGIN}__`))
      return turnNotes.length ? { ...out, context: [...(out.context ?? []), ...turnNotes] } : out
    const context = await (e.agentId ? watchSub($, e.agentId) : watchMain($, 'tool')).catch(error => {
      $.ui.log(`${PLUGIN}: watching for compactions failed: ${String(error)}`, { to: 'debug' })
      return [] as string[]
    })
    const saved = await briefOf($, e.agentId)
    if (briefEvery > 0 && (saved || (await grantOf($, e.agentId)))) {
      const count = (await callsOf($, e.agentId)) + 1
      await setCalls($, count < briefEvery ? count : 0, e.agentId)
      if (count >= briefEvery) context.push(briefReminder(count, saved !== null))
    }
    context.unshift(...turnNotes)
    if (warning) context.push(warning)
    // A fresh copy of the instructions in this step puts the next autocompact off (countStep).
    if (e.agentId === undefined && !(await read($, hooked)))
      await countStep($, resultChars(out) + context.join('').length, context.some(c => c.includes(STANDING_HEAD))).catch(error =>
        $.ui.log(`${PLUGIN}: counting the step failed: ${String(error)}`, { to: 'debug' }),
      )
    return context.length ? { ...out, context: [...(out.context ?? []), ...context] } : out
  }).catch(($, e, next) => next(e))

  // Reading the grant while drawing redraws the footer whenever it changes.
  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    const held = (await read($, grants))[MAIN]
    return held ? next({ ...e, props: { ...e.props, modes: [...e.props.modes, grantMode(held)] } }) : next(e)
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'ToolUse' }, ($, e, next) => {
    const { tool, input } = e.props
    if (!tool.startsWith(`mcp__${PLUGIN}__`) || typeof input !== 'object' || !input) return next(e)
    return next({ ...e, props: { ...e.props, input: shortInput(tool, input as Record<string, unknown>) } })
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'ToolResult' }, async ($, e, next) => {
    if (!e.props.tool.startsWith(`mcp__${PLUGIN}__`) || e.props.isErrored) return next(e)
    const text = (await read($, shown))[e.props.tool_use_id]
    const output = text === undefined ? undefined : withDisplayText(e.props.output, text)
    return output === undefined ? next(e) : next({ ...e, props: { ...e.props, output } })
  }).catch(($, e, next) => next(e))

  // The grant and brief belong to one session. A /clear or a resume ends it under its id
  // (session.start does not fire again); the session that follows binds at its first prompt,
  // before Claude does anything. (No classic.SessionStart hook: where an organization manages
  // Claude Code it is passed over, and Claude Code prints a line about it in every session.)
  // Those notices go to the debug log, where the engine lets this hook see them: one it raises
  // as the plugin's own $.ui.log skips the plugin's own hooks.
  on('ui.log', ($, e, next) => (isQuietNotice(e.text) ? next({ ...e, to: 'debug' }) : next(e)))


  on('session.end', async ($, e, next) => {
    await disarm($).catch(() => null)
    await unbind($, e.sessionId, e.reason)
    return next(e)
  }).catch(($, e, next) => next(e))

  // A scheduled prompt fires its original text every time. The text goes on unchanged, since
  // /loop re-enters through it, and the model reads beside it where the work stands.
  on('prompt.submit', async ($, e, next) => {
    await undefer($).catch(error => $.ui.log(`${PLUGIN}: restoring a deferral failed: ${String(error)}`, { to: 'debug' }))
    await $.session
      .id()
      .then(id => bind($, id))
      .catch(error => $.ui.log(`${PLUGIN}: binding the session failed: ${String(error)}`, { to: 'debug' }))
    // An SDK turn marks the session headless, so a compaction goes straight to /compact.
    if (e.origin.kind === 'sdk') await update($, headless, () => true)
    const watched = await (async () => {
      if (await read($, hooked)) return []
      return watchMain($, 'prompt')
    })().catch(error => {
      $.ui.log(`${PLUGIN}: watching for compactions failed: ${String(error)}`, { to: 'debug' })
      return [] as string[]
    })
    if (watched.length) e = { ...e, context: [...(e.context ?? []), ...watched] }
    const carried = await read($, clearNote)
    if (carried) {
      await update($, clearNote, () => '')
      e = { ...e, context: [...(e.context ?? []), carried] }
    }
    const checked = [
      ...(await takeEditNote($).catch(() => [] as string[])),
      ...(await takeCheckNote($).catch(() => [] as string[])),
    ]
    if (checked.length) e = { ...e, context: [...(e.context ?? []), ...checked] }
    // A fresh copy of the instructions goes out with this prompt (beside it, or appended at the last
    // turn's end): the turn's first request is put off, as for a tool step.
    const owed = await read($, deferNext)
    if (owed) await update($, deferNext, () => false)
    if (!(await read($, hooked)) && (owed || watched.some(w => w.includes(STANDING_HEAD))))
      await deferTurnStart($, e.text.length + watched.join('').length).catch(error =>
        $.ui.log(`${PLUGIN}: putting a compaction off failed: ${String(error)}`, { to: 'debug' }),
      )
    await watchWindow($, 'change').catch(error => $.ui.log(`${PLUGIN}: checking the window failed: ${String(error)}`, { to: 'debug' }))
    if (e.origin.kind !== 'scheduled-trigger') return next(e)
    const now = { at: await $.clock.now(), turn: await read($, turns), compactions: await read($, compactions) }
    const last = (await read($, firings))[e.text]
    const count = (last?.count ?? 0) + 1
    const note = firingNote(count, last, now, await briefOf($), reloadList(await skillsOf($), await owedOf($), []))
    await update($, firings, map => {
      const { [e.text]: _, ...rest } = map
      return Object.fromEntries([...Object.entries(rest), [e.text, { count, ...now }]].slice(-FIRINGS_KEEP))
    })
    return next({ ...e, context: [...(e.context ?? []), note] })
  }).catch(($, e, next) => next(e))

  // Scheduled prompts draw as a dim tool-call row; ctrl+o (isExpanded) draws them whole.
  on('ui.render', { component: 'UserMessage' }, ($, e, next) => {
    const row = e.props.isExpanded ? undefined : quietRow(e.props.origin, e.props.text)
    if (!row) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        <Text dimColor>{`● ${row.title}${row.detail ? ` (${row.detail})` : ''}`}</Text>
        {e.surface === 'terminal' ? <Text dimColor>{'  ⎿  ctrl+o to show'}</Text> : null}
      </Box>
    )
  }).catch(($, e, next) => next(e))

  // A pane, not command output: the model reads a command's text, and the brief is already its own.
  on('command.run', { command: BRIEF_COMMAND }, async ($, e) => {
    const edit = parseBriefEdit(e.args ?? '', await briefOf($))
    if (edit && 'error' in edit) {
      $.ui.toast(edit.error)
      return {}
    }
    // A patch that changes nothing ("already on the list") still reports; an empty "clear" doesn't claim one.
    if (edit) $.ui.toast((await userEdit($, edit.patch)) || !Object.keys(edit.patch).length ? edit.done : 'Nothing to change.')
    // Read fresh: the project root, and so its skill choices, can change during a session.
    const saved = await loadChoices($)
    await update($, choices, () => saved)
    await $.ui.open({ id: BRIEF_COMMAND, title: 'Compact brief', focus: true, closeOnEscape: true })
    return {}
  })

  on('ui.render', { component: 'Pane', requestId: BRIEF_COMMAND }, async ($, e) => {
    const { Box, Button, Input, Text } = $.ui.resolve(e)
    const [saved, held, now, report] = [await briefOf($), await grantOf($), await read($, turns), (await read($, briefChecks))[MAIN]]
    const { always, never } = await read($, choices)
    // Forgetting a skill's "Always" also ends the grant that skill holds now.
    const forget = async (skill: string) => {
      await setChoice($, skill, undefined)
      if ((await grantOf($))?.source === `skill:${skill}`) await setGrant($, null)
    }
    const edit = (patch: BriefPatch) => userEdit($, patch)
    const listed = (title: string, list: string[]) => (
      <Box flexDirection="column">
        <Text bold>{title}</Text>
        {list.map(skill => (
          <Box key={`skill:${skill}`}>
            <Text>{skill} </Text>
            <Button key={`forget:${skill}`} label="Remove" onPress={() => forget(skill)} />
          </Box>
        ))}
      </Box>
    )
    // One of the brief's lists: each item with a Remove button, and a field that adds one.
    const part = (name: 'keep' | 'drop' | 'skills', title: string, placeholder?: string) => {
      const list = saved?.[name] ?? []
      return (
        <Box flexDirection="column">
          <Text bold>{title}</Text>
          {list.length ? null : <Text dimColor>(none)</Text>}
          {list.map((item, i) => (
            <Box key={`${name}:${i}`}>
              <Text>- {item} </Text>
              <Button key={`${name}:remove:${i}`} label="Remove" onPress={() => edit({ [name]: list.filter((_, j) => j !== i) })} />
            </Box>
          ))}
          {placeholder ? (
            <Input
              key={`${name}:add`}
              placeholder={placeholder}
              submitLabel="add"
              onSubmit={value => (value.trim() ? edit({ [name]: [...list, value.trim()] }) : undefined)}
            />
          ) : null}
        </Box>
      )
    }
    return (
      <Box flexDirection="column">
        {held ? (
          <Text>
            <Text bold>Grant: </Text>
            {held.scope}
          </Text>
        ) : (
          <Text dimColor>No compact grant is active.</Text>
        )}
        <Text> </Text>
        <Text bold>Task brief{hasBrief(saved) ? <Text dimColor> (saved {now - saved.turn <= 0 ? 'this turn' : `${now - saved.turn} turns ago`})</Text> : null}</Text>
        <Input
          key="brief:context"
          rows={4}
          value={saved?.context ?? ''}
          placeholder="Standing context: the task, decisions and why, constraints. Given back to Claude after every compaction."
          submitLabel="save"
          onSubmit={value => edit({ context: value })}
        />
        {part('keep', 'Keep (the summary must carry these):', 'Add an item to keep')}
        {part('drop', 'Leave out (nothing about these in the summary):', 'Add an item to leave out')}
        <Input
          key="brief:next"
          label="Next step: "
          value={saved?.next ?? ''}
          placeholder="What the next scheduled firing or resume starts with"
          submitLabel="save"
          onSubmit={value => edit({ next: value })}
        />
        {saved?.skills?.length ? part('skills', 'Skills to load again after a compaction:') : null}
        <Box>
          <Text>A /clear carries the brief, next step and skills: </Text>
          <Button
            key="brief:carry"
            label={saved?.keepOnClear ? 'yes (turn off)' : 'no (turn on)'}
            onPress={() => edit({ keepOnClear: !saved?.keepOnClear })}
          />
        </Box>
        <Text dimColor>Enter saves a field; Claude is told what changed at its next step.</Text>
        <Text> </Text>
        {report ? (
          <Box flexDirection="column">
            <Text bold>Last check of a summary against the brief:</Text>
            {checkLines(report, now).map((line, i) => (
              <Text key={`check:${i}`}>{line}</Text>
            ))}
          </Box>
        ) : (
          <Text dimColor>No summary has been checked against the brief yet.</Text>
        )}
        <Text> </Text>
        {always.length ? listed('Skills that grant on every load in this project:', always) : null}
        {never.length ? listed('Skills never granted in this project:', never) : null}
        {always.length || never.length ? null : <Text dimColor>No saved skill choices.</Text>}
        <Text dimColor>Esc to close</Text>
      </Box>
    )
  })

  if (!managed) on('skill.prompt', async ($, e, next) => {
    const out = await next(e)
    // A load in a subagent grants that subagent alone, and never asks.
    const agentId = (await read($, loading))[e.skill]
    await noteSkill($, e.skill, agentId)
    // The plugin reads the request line itself, so it never depends on the model calling request_grant.
    const request = parseGrantRequest(out.text)
    const preApproved = SKILL_PERMISSION.test(out.text)
    if (!request && !preApproved) return out
    const text = request?.text ?? out.text
    const got = await grantForSkill($, e.skill, request?.context ?? '', { canAsk: !agentId, trustAlways: true, preApproved, agentId })
    if ('refused' in got || got.outcome === 'kept') return { text }
    return {
      text: `${text.trimEnd()}\n\n[smart-compact] A compact grant covers this skill's work. Keep a task brief with set_compact_brief.`,
    }
  })

  on('turn.complete', async ($, e, next) => {
    const out = await next(e)
    if (!('agentId' in e && e.agentId))
      await undefer($).catch(error => $.ui.log(`${PLUGIN}: restoring a deferral failed: ${String(error)}`, { to: 'debug' }))
    if ('agentId' in e && e.agentId) {
      // A subagent's run ended: what the watch kept for it goes (a teammate's next turn starts over).
      const id = e.agentId
      if ((await read($, checks))[id] !== undefined) {
        await update($, checks, ({ [id]: _, ...rest }) => rest)
        await update($, heads, ({ [id]: _, ...rest }) => rest)
      }
      await update($, reloads, map => withLoop(map, id, null))
      return out
    }
    await update($, turns, n => n + 1)
    await persist($)
    // A turn that went on working without the skills a compaction left owed ends with the warning.
    const warning = await checkReload($, 'end', reloadPatience).catch(() => undefined)
    if (warning) await appendNote($, warning)
    // The count stays: the next turn's first request is compared with this turn's last.
    await update($, steps, s => ({ index: -1, count: s.count }))
    // A compact call's job the turn ended before arming: it is owed, as a queued one is.
    const unarmed = await read($, armNext)
    if (unarmed) {
      await update($, armNext, () => null)
      await update($, pending, () => unarmed.job)
    }
    // A lowered window still standing at the turn's end saw no compaction: owed too.
    if (await read($, armed)) await lapsed($)
    await update($, lapsedNote, () => '')
    const owed = await read($, owedNote)
    if (owed) {
      await update($, owedNote, () => null)
      await appendNote($, await inTurnNote($, owed, true))
    }
    const job = await read($, pending)
    // A queued compaction of the plugin's own follows up itself.
    if (!job && !(await read($, hooked))) {
      try {
        const notes = await watchMain($, 'end')
        if (notes.length) await appendNote($, notes.join('\n\n'))
        // That row goes out with the next prompt, where the deferral is set (prompt.submit).
        if (notes.some(n => n.includes(STANDING_HEAD))) await update($, deferNext, () => true)
      } catch (error) {
        $.ui.log(`${PLUGIN}: watching for compactions failed: ${String(error)}`, { to: 'debug' })
      }
    }
    if (job) {
      await update($, pending, () => null)
      if (e.reason === 'answer') await carryOver($, job)
      else $.ui.toast('Queued compaction dropped: the turn did not finish normally.')
    }
    if (e.reason === 'answer' && (await read($, windowOffer)) === 'due') {
      await update($, windowOffer, () => 'done')
      // Off the turn: the question waits for the UI, and /autocompact for an idle session.
      $.clock.after(1500, () => offerWindow($).catch(error => $.ui.log(`${PLUGIN}: window offer failed: ${String(error)}`, { to: 'debug' })))
    }
    return out
  })

  // The main loop's steps, for in-turn compaction. A request that carries fewer messages than
  // the one before was compacted (where neither the hook nor the boundary row was seen); a
  // lowered window that saw no compaction by the step after next has lapsed.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId === undefined) {
      try {
        const before = await read($, steps)
        await update($, steps, () => ({ index: e.index, count: e.messageCount }))
        const held = await read($, armed)
        if (held && before.index >= held.step && e.messageCount < before.count) await shownInTurn($)
        else if (held && armLapsed(held.step, e.index)) await lapsed($)
        // The request after a deferring step has had its check: the variable goes back, and the
        // compaction comes at the next request, with that step behind the exchange it keeps.
        const put = await read($, deferral)
        if (put && e.index > put.step) await undefer($)
        // A brief the plugin could not defer for: forgotten unless that step's request was compacted.
        const missed = await read($, briefMissed)
        if (missed >= 0 && (e.index > missed + 1 || (e.index === missed + 1 && e.messageCount >= before.count)))
          await update($, briefMissed, () => -1)
        // A compact call's job held for a step: the window goes down now, after this request's check,
        // so the next request compacts. Where it cannot, the job waits for the turn's end.
        const owedArm = await read($, armNext)
        if (owedArm && e.index > owedArm.step) {
          await update($, armNext, () => null)
          if (!(await arm($, owedArm.job))) await update($, pending, () => owedArm.job)
        }
      } catch (error) {
        $.ui.log(`${PLUGIN}: in-turn compaction step failed: ${String(error)}`, { to: 'debug' })
      }
    }
    return yield* next(e)
  })

  // Manual /compact and autocompact (which can run mid-turn) get the same rules and Claude's
  // latest brief; plugin compactions already carry fresh instructions. A subagent's own
  // autocompact gets the rules with that subagent's brief and skills.
  if (!managed) on('session.compact', async ($, e, next) => {
    // The plugin's own compactions already carry composed instructions, and runPending follows up.
    // Nor do they show whether the hook reaches the others, which the security plugin may pass by.
    if (e.trigger === 'plugin' && !e.agentId) {
      const job = await read($, clearing)
      if (job?.clear) return clearCompaction($, e, next, job)
    }
    if (e.trigger === 'plugin' || (await read($, ownCompact))) return next(e)
    await update($, hooked, () => true)
    // The autocompact a compact call's lowered window brought: its instructions, its note.
    // The window goes back first, so the boundary row finds nothing armed.
    const held = e.trigger === 'auto' && !e.agentId ? await disarm($) : null
    if (held?.job.clearOnly) return clearCompaction($, e, next, held.job)
    if (held?.job.clear) {
      const out = await clearCompaction($, e, next, held.job)
      if (out.skip !== undefined) $.ui.toast(`Compaction skipped: ${out.skip}`)
      else {
        $.ui.toast('Compacted inside the turn')
        await markFolded($)
        await appendNote($, await inTurnNote($, held.job))
      }
      return out
    }
    if (held) {
      const out = await next({ ...e, instructions: held.job.instructions })
      if (out.skip !== undefined) $.ui.toast(`Compaction skipped: ${out.skip}`)
      else {
        $.ui.toast('Compacted inside the turn')
        await markFolded($)
        await appendNote($, await inTurnNote($, held.job))
      }
      return out
    }
    // A summary computed ahead while the window stands lowered (idle, before the next prompt) is
    // the one that compaction installs: it gets the compact call's instructions too.
    const ahead = e.trigger === 'precompute' && !e.agentId ? await read($, armed) : null
    // Nothing is summarized ahead of a clearing: it is computed when it runs.
    if (ahead?.job.clearOnly) return { skip: 'tool outputs are cleared when the compaction runs' }
    if (ahead?.job.clear) return next({ ...e, instructions: ahead.job.instructions, messages: clearOutputs(e.messages, ahead.job.clear).messages })
    if (ahead) return next({ ...e, instructions: ahead.job.instructions })
    const saved = briefSection(await briefOf($, e.agentId), await read($, turns))
    // A typed /compact composed before the plugin knew the hook runs carries them already.
    const already = e.instructions !== undefined && e.instructions === (await read($, composed))
    const instructions = already ? e.instructions : await standingInstructions($, e.agentId, e.instructions)
    const out = await next({ ...e, instructions })
    if (out.skip === undefined && e.trigger !== 'precompute') {
      if (e.trigger === 'auto' && !e.agentId) {
        // The engine notes every compaction; the toast adds only what the plugin put in.
        if (saved) $.ui.toast("Auto-compacted with Claude's task brief")
        await markFolded($)
        await update($, windowOffer, state => (state === 'idle' ? 'due' : state))
      }
      await afterCompaction($, e.agentId)
    }
    return out
  }).catch(($, e, next) => next(e))
}
