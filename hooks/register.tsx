import { atom, read, update } from 'claude-code'
import type { EngineInterface, PromptOrigin, Register } from 'claude-code'

import type { Armed, Brief, Deferral, Fills, Firing, Grant, Owed, PendingCompact, SessionSnapshot, SkillChoices, StepAdds, Steps } from '../types'

const PLUGIN = 'smart-compact'
const COMPACT_TOOL = `mcp__${PLUGIN}__compact`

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
const lapsedNote = atom({ plugin: 'smart-compact', key: 'lapsedNote' } as const, false)
// By loop: the skills a compaction left it to load again, until it loads them or is warned.
const reloads = atom({ plugin: 'smart-compact', key: 'reloads' } as const, {} as Record<string, Owed>)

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

export function briefSection(saved: Brief | null, now: number): string {
  if (!saved?.instructions.trim()) return ''
  const age = now - saved.turn
  const when = age <= 0 ? 'this turn' : `${age} turn${age === 1 ? '' : 's'} ago`
  const next = saved.next?.trim() ? `\nNext step: ${saved.next.trim()}` : ''
  const skills = saved.skills?.length ? `\nSkills to load again after a compaction: ${saved.skills.join(', ')}` : ''
  // Instructions, not a dated snapshot the conversation overrides: a dropped item is still in the
  // conversation, so "newer conversation wins" would undo the drop. Facts still come from the conversation.
  return (
    `Claude's instructions for this summary (its task brief, written ${when}). Follow what it says to keep and what to leave out. ` +
    `Where the conversation has moved on since, take the facts from the conversation:\n${saved.instructions.trim()}${next}${skills}`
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
const LAPSED_NOTE =
  '[smart-compact] The compaction did not run inside the turn: it runs once this turn ends instead. End the turn now.'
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
  return (await read($, briefs))[agentId ?? MAIN] ?? null
}

// `skills`: left out, the brief keeps the skills it named; an empty list clears them.
async function saveBrief($: EngineInterface, instructions: string, agentId?: string, next?: string, skills?: unknown) {
  const turn = await read($, turns)
  const kept = skills === undefined ? ((await briefOf($, agentId))?.skills ?? []) : reloadList([], [], names(skills))
  const brief: Brief = { instructions, turn, ...(next?.trim() ? { next } : {}), ...(kept.length ? { skills: kept } : {}) }
  await update($, briefs, map => withLoop(map, agentId, brief))
  await setCalls($, 0, agentId)
  if (!agentId) await persist($)
}

const SESSION_PREFIX = 'session:'
const SESSIONS_KEEP = 20

export const sessionKey = (id: string) => `${SESSION_PREFIX}${id}`

// A snapshot as the store gave it back, or undefined when it is not one.
export function readSnapshot(value: unknown): SessionSnapshot | undefined {
  const saved = value as Partial<SessionSnapshot> | null | undefined
  if (!saved || typeof saved !== 'object') return undefined
  return {
    at: Number(saved.at) || 0,
    turns: Number(saved.turns) || 0,
    ...(typeof saved.grant?.scope === 'string' ? { grant: saved.grant } : {}),
    ...(typeof saved.brief?.instructions === 'string' ? { brief: saved.brief } : {}),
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
  await update($, heads, () => ({}))
  await update($, fills, () => ({ last: 0, peak: 0 }))
  await update($, noted, () => '')
  await update($, checks, () => ({}))
  await update($, expected, () => '')
  await update($, composed, () => '')
  await update($, reloads, () => ({}))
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
}

async function unbind($: EngineInterface, id: string) {
  await update($, owner, current => current || id)
  await persist($)
  await restore($, undefined)
  await update($, owner, () => '')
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
    ? `[smart-compact] Your task brief was saved ${calls} tool calls ago. If a compaction ran now, would it keep what the next step needs and leave out what no longer matters? If not, replace the brief with set_compact_brief; otherwise carry on.`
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
  const key = fingerprint([rules, skills, saved?.instructions, saved?.next])
  if ((await read($, noted)) === key) return undefined
  await update($, noted, () => key)
  // `noted` starts over in every process: a headless turn, a resume. The conversation since the last
  // compaction may hold these instructions already; then no copy is written, and none is put off for.
  // The brief's age line changes every turn, so its parts are matched, not the note whole.
  const parts = [STANDING_HEAD, rules, saved?.instructions ?? '', saved?.next ?? '', skills.join(', ')].filter(Boolean)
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
  const brief = carry ? briefSection(saved, await read($, turns)) : ''
  if (!brief) return note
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
          if (saved?.instructions.trim()) $.ui.toast("Compacted · Claude's task brief handed back")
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
      const done = await compactNow($, job.instructions, job.written)
      if (done.skip !== undefined) {
        $.ui.toast(`Compaction skipped: ${done.skip}`)
        return
      }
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

async function orgSetup($: EngineInterface, managed: string) {
  if (managed !== 'yes') {
    const policy = await $.settings.read({ source: 'policy' })
    if (!(policy && typeof policy === 'object' && Object.keys(policy).length)) return
  }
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
  return [note, job.delayed ? '' : IN_TURN_KEPT, job.resume ? `Continue with: ${job.resume}` : ''].filter(Boolean).join('\n\n')
}

// The armed compaction showed without the plugin's hook: the watch is told it was the plugin's
// own, and the note waits for the next tool result or the turn's end.
async function shownInTurn($: EngineInterface) {
  const held = await disarm($)
  if (!held) return
  if (!(await read($, hooked))) await update($, expected, () => 'own')
  await update($, owedNote, () => held.job)
  $.ui.toast('Compacted inside the turn')
}

// The armed compaction did not come: it runs once the turn ends, and Claude is told so.
async function lapsed($: EngineInterface) {
  const held = await disarm($)
  if (!held) return
  await update($, pending, () => held.job)
  await update($, owedNote, () => null)
  await update($, lapsedNote, () => true)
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
  if (await read($, lapsedNote)) {
    await update($, lapsedNote, () => false)
    out.push(LAPSED_NOTE)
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

  on('session.start', async ($, e, next) => {
    await orgSetup($, managedOption).catch(error => $.ui.log(`${PLUGIN}: checking for managed settings failed: ${String(error)}`, { to: 'debug' }))
    await watchWindow($, 'start').catch(error => $.ui.log(`${PLUGIN}: checking the window failed: ${String(error)}`, { to: 'debug' }))
    await $.tool.register({
      name: 'compact',
      description:
        'Compacts this conversation like /compact <instructions>: before your next request where it can (after your next step where Claude Code passes the plugin\'s compaction hook over), and ' +
        'the turn goes on from the summary; otherwise once the current turn ends. The result says which. ' +
        'Load the smart-compact skill first for the rules. Runs without asking only while a grant is active ' +
        'and still judged to cover the current work; otherwise the permission mode decides (the auto-mode ' +
        'classifier, or the user). With `resume`, what to continue with is given back after compaction (as a prompt, when it ran at the end of the turn). ' +
        'Main conversation only: a subagent keeps a brief with set_compact_brief for its autocompact instead.',
      inputSchema: {
        type: 'object',
        properties: {
          instructions: {
            ...STRING,
            description: 'What the summary must keep (name each item, and the form: exact, the full list) and what to leave out.',
          },
          reason: { ...STRING, description: 'One line for the user on why now.' },
          resume: { ...STRING, description: 'Optional. What to continue with after compaction.' },
          skills: SKILLS_INPUT,
        },
        required: ['instructions', 'reason'],
      },
      isDeferred: false,
    })
    await $.tool.register({
      name: 'set_compact_brief',
      description:
        'Saves instructions for any later compaction (what to keep and what to leave out), without compacting. ' +
        'Used by autocompact, which can run mid-turn, and by /compact. Replace it whenever a step finishes or a decision is made. ' +
        "A subagent's brief is its own, kept by its own autocompact.",
      inputSchema: {
        type: 'object',
        properties: {
          instructions: { ...STRING, description: 'Instructions to the summarizer, as for compact: what to keep and what to leave out.' },
          next: {
            ...STRING,
            description:
              'Optional. One line: what the next scheduled firing (/loop, a scheduled task) should start with. ' +
              'Each firing shows it to you beside the original prompt. Left out, no next step is kept.',
          },
          skills: SKILLS_INPUT,
        },
        required: ['instructions'],
      },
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
      description: "Show Claude's task brief, the compact grant and saved skill choices in a pane",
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

  // The other tools change nothing the user has not been asked about, or ask themselves.
  for (const name of ['set_compact_brief', 'request_grant', 'release_grant'])
    on('tool.check', { tool: `mcp__${PLUGIN}__${name}` }, () => ({ decision: 'allow' as const }))

  on('tool.call', { tool: COMPACT_TOOL }, async ($, e) => {
    const input = e as unknown as { instructions: string; reason: string; resume?: string; skills?: unknown }
    const instructions = composeInstructions(await readRules($), await skillsOf($), input.instructions)
    // Headless, the compaction runs as a /compact command, whose arguments Claude Code shows as a
    // message: the instructions go into the conversation here, beside this call, instead. Unless
    // the session is known not to be headless, since the desktop app may show it only at turn end.
    const written = !(await read($, interactive))
    const job: PendingCompact = { instructions, resume: input.resume, ...(written ? { written } : {}) }
    // The resume prompt is the next step too; without one, the next step saved before stands.
    await saveBrief($, input.instructions, undefined, input.resume ?? (await briefOf($))?.next, input.skills)
    if (!(await read($, hooked))) {
      // Where the hook is passed over, the in-turn autocompact gets no instructions, and it keeps the
      // exchange that brings it out of the summary. So the instructions ride this result, and the
      // window goes down at the next step: the compaction comes a request later, this call summarized.
      // Should the turn end first, the compaction runs at its end, as a queued one does.
      const note = await freshNote($)
      const at = (await read($, steps)).index
      await update($, armNext, () => ({ job: { ...job, delayed: true }, step: at }))
      await update($, pending, () => null)
      await remember($, e.tool_use_id, `Compacting after the next step · ${SHOW}`)
      return {
        result:
          'Compaction runs after your next step, inside this turn. Carry on with the work: you continue from ' +
          'the summary, and a note after it says which skills to load again.',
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
          'from the summary, and a note after it says which skills to load again.',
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
    const { instructions, next, skills } = e as unknown as { instructions: string; next?: string; skills?: unknown }
    await saveBrief($, instructions, e.agentId, next, skills)
    await remember($, e.tool_use_id, e.agentId ? 'Subagent brief saved' : `Brief saved · ${SHOW}`)
    if (e.agentId) return { result: 'Brief saved as this subagent\'s own. Your next autocompact keeps it.' }
    const result = 'Brief saved. The next compaction keeps it, including an autocompact mid-turn.'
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
    const out = await next(e)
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
    await unbind($, e.sessionId)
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
  on('command.run', { command: BRIEF_COMMAND }, async $ => {
    // Read fresh: the project root, and so its skill choices, can change during a session.
    const saved = await loadChoices($)
    await update($, choices, () => saved)
    await $.ui.open({ id: BRIEF_COMMAND, title: 'Compact brief', focus: true, closeOnEscape: true })
    return {}
  })

  on('ui.render', { component: 'Pane', requestId: BRIEF_COMMAND }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const [saved, held, now] = [await briefOf($), await grantOf($), await read($, turns)]
    const { always, never } = await read($, choices)
    // Forgetting a skill's "Always" also ends the grant that skill holds now.
    const forget = async (skill: string) => {
      await setChoice($, skill, undefined)
      if ((await grantOf($))?.source === `skill:${skill}`) await setGrant($, null)
    }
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
        {saved?.instructions.trim() ? (
          <Text>{briefSection(saved, now)}</Text>
        ) : (
          <Text dimColor>No task brief is saved.</Text>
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
    await update($, steps, () => ({ index: -1, count: 0 }))
    // A compact call's job the turn ended before arming: it runs now, as queued.
    const unarmed = await read($, armNext)
    if (unarmed) {
      await update($, armNext, () => null)
      await update($, pending, () => unarmed.job)
    }
    // A lowered window still standing at the turn's end saw no compaction: it runs now, as queued.
    if (await read($, armed)) await lapsed($)
    await update($, lapsedNote, () => false)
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
      if (e.reason === 'answer') runPending($, job)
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
    if (e.trigger === 'plugin' || (await read($, ownCompact))) return next(e)
    await update($, hooked, () => true)
    // The autocompact a compact call's lowered window brought: its instructions, its note.
    // The window goes back first, so the boundary row finds nothing armed.
    const held = e.trigger === 'auto' && !e.agentId ? await disarm($) : null
    if (held) {
      const out = await next({ ...e, instructions: held.job.instructions })
      if (out.skip !== undefined) $.ui.toast(`Compaction skipped: ${out.skip}`)
      else {
        $.ui.toast('Compacted inside the turn')
        await appendNote($, await inTurnNote($, held.job))
      }
      return out
    }
    const saved = briefSection(await briefOf($, e.agentId), await read($, turns))
    // A typed /compact composed before the plugin knew the hook runs carries them already.
    const already = e.instructions !== undefined && e.instructions === (await read($, composed))
    const instructions = already ? e.instructions : await standingInstructions($, e.agentId, e.instructions)
    const out = await next({ ...e, instructions })
    if (out.skip === undefined && e.trigger !== 'precompute') {
      if (e.trigger === 'auto' && !e.agentId) {
        // The engine notes every compaction; the toast adds only what the plugin put in.
        if (saved) $.ui.toast("Auto-compacted with Claude's task brief")
        await update($, windowOffer, state => (state === 'idle' ? 'due' : state))
      }
      await afterCompaction($, e.agentId)
    }
    return out
  }).catch(($, e, next) => next(e))
}
