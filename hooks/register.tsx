import { atom, read, update } from 'claude-code'
import type { EngineInterface, PromptOrigin, Register } from 'claude-code'

import type { Brief, Fills, Firing, Grant, PendingCompact, SessionSnapshot, SkillChoices } from '../types'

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
const fills = atom({ plugin: 'smart-compact', key: 'fills' } as const, { last: 0, peak: 0, noteAt: 0 } as Fills)
const noted = atom({ plugin: 'smart-compact', key: 'noted' } as const, '')
// By loop: tool calls since its opening message was last compared.
const checks = atom({ plugin: 'smart-compact', key: 'checks' } as const, {} as Record<string, number>)
// The instructions a typed /compact carries, until the compaction shows, so the hook does not
// add them twice; and whose the compaction about to show is: the plugin's own already has its
// note, a typed one carried the brief, any other gets it back in the note.
const composed = atom({ plugin: 'smart-compact', key: 'composed' } as const, '')
const expected = atom({ plugin: 'smart-compact', key: 'expected' } as const, '' as '' | 'own' | 'typed')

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

export function composeInstructions(rules: string, loaded: readonly string[], extra?: string): string {
  const parts = []
  if (rules) parts.push(`Always keep:\n${rules}`)
  if (loaded.length) parts.push(`Skills loaded this session (keep their active rules): ${loaded.join(', ')}`)
  if (extra?.trim()) parts.push(extra.trim())
  return parts.join('\n\n')
}

export function briefSection(saved: Brief | null, now: number): string {
  if (!saved?.instructions.trim()) return ''
  const age = now - saved.turn
  const when = age <= 0 ? 'this turn' : `${age} turn${age === 1 ? '' : 's'} ago`
  const next = saved.next?.trim() ? `\nNext step: ${saved.next.trim()}` : ''
  return `Claude's task brief (written ${when}; newer conversation wins where they differ):\n${saved.instructions.trim()}${next}`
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
const OWN_HEAD = "[smart-compact] Instructions for this compaction, which runs once this turn ends. Claude Code runs it as a /compact command here, so they are written into the conversation for the summarizer. Nothing to do about them; end the turn."

const NOTE_HEAD = 'The conversation was just compacted.'
const STANDING_HEAD = '[smart-compact] Instructions for the next compaction of this conversation.'

// Idle compaction: Claude Code compacts a session left idle before its one-hour prompt cache
// expires, once the context holds CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS (200k by default, at least
// 100k). Autocompact: the instructions go in once the context is NOTE_SHARE of the way to it.
const IDLE_MIN = 200_000
const IDLE_FLOOR = 100_000
const NOTE_SHARE = 0.7
// A subagent's tool calls compare its opening message every CHECK_EVERY calls.
const CHECK_EVERY = 3

// The context fill from which a compaction may come before the plugin can act: the lower of
// autocompact's (NOTE_SHARE of its threshold, when it is on) and idle compaction's.
export function noteThreshold(autoAt: number | undefined, idleMin: number): number {
  return Math.min(autoAt ? Math.round(autoAt * NOTE_SHARE) : Infinity, idleMin)
}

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

async function saveBrief($: EngineInterface, instructions: string, agentId?: string, next?: string) {
  const turn = await read($, turns)
  await update($, briefs, map => withLoop(map, agentId, next?.trim() ? { instructions, turn, next } : { instructions, turn }))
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
  await update($, fills, () => ({ last: 0, peak: 0, noteAt: 0 }))
  await update($, noted, () => '')
  await update($, checks, () => ({}))
  await update($, expected, () => '')
  await update($, composed, () => '')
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
    ? `[smart-compact] Your task brief was saved ${calls} tool calls ago. If the work has moved on since (a step finished, a decision made, a new next step), replace it now with set_compact_brief; otherwise carry on.`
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

// The note the compacted loop reads next: the main conversation's, or a subagent's own.
// `carry`: the summary was written without the plugin's instructions, so the note gives back
// the brief Claude saved, which the summary may have lost.
async function compactionNote($: EngineInterface, agentId?: string, carry = false): Promise<string> {
  await setCalls($, 0, agentId)
  if (!agentId) await update($, compactions, n => n + 1)
  if (!agentId) await update($, noted, () => '')
  const [skills, saved] = [await skillsOf($, agentId), await briefOf($, agentId)]
  const note = [
    NOTE_HEAD,
    skills.length
      ? `Skills loaded before compaction: ${skills.join(', ')}. Re-invoke any you still need with the Skill tool before continuing work that depends on them.`
      : '',
    (await grantOf($, agentId)) || saved ? 'Refresh the task brief with set_compact_brief once you are oriented.' : '',
  ]
    .filter(Boolean)
    .join(' ')
  const brief = carry ? briefSection(saved, await read($, turns)) : ''
  return brief ? `${note}\n\nThe summary was written without the plugin's instructions, so it may have lost your task brief. ${brief}` : note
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

// Where the hook does not run: from which fill the instructions go into the conversation.
async function refreshNoteAt($: EngineInterface) {
  const breakdown = (await $.session.usage({ breakdown: 'summary' })).context.breakdown
  const env = Number(await $.env.get('CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS'))
  const idleMin = Math.max(IDLE_FLOOR, env > 0 ? env : IDLE_MIN)
  const autoAt = breakdown?.isAutoCompactEnabled ? breakdown.autoCompactThreshold : undefined
  await update($, fills, f => ({ ...f, noteAt: noteThreshold(autoAt, idleMin) }))
}

// Where the hook does not run, what the main conversation reads now. A compaction shows in
// $.session.messages only once its turn is over (a typed /compact, after it ran), so the opening
// message is compared when a prompt arrives and when a turn ends; the first tool call records it.
// After a compaction: the note (with the brief, unless the compaction carried it), the toast when
// it gave the brief back, and the window offer. Once a compaction may be near, the plugin's
// instructions, beside a prompt or a tool result, where they enter the conversation at once
// (a row appended between turns waits for the next prompt, too late for idle compaction).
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
  const { last, noteAt } = await read($, fills)
  if (at !== 'end' && noteAt > 0 && last >= noteAt) {
    const instructions = await standingInstructions($)
    // What they say, not the brief's age, which grows every turn.
    const saved = await briefOf($)
    const key = fingerprint([await readRules($), await skillsOf($), saved?.instructions, saved?.next])
    if (instructions && (await read($, noted)) !== key) {
      await update($, noted, () => key)
      out.push(standingNote(instructions))
    }
  }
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
      return await $.session.compact({ instructions })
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
  // The instructions' threshold follows the new window from the next prompt.
  await update($, fills, f => ({ ...f, noteAt: 0 }))
  $.ui.toast(text ?? `Autocompact window set to ${kTokens(chosen)}. Change it with /autocompact.`)
}

const STRING = { type: 'string' }

export const register: Register = (on, options) => {
  const check = {
    grantCheck: String(options.grantCheck ?? 'judge'),
    grantMaxTurns: Number(options.grantMaxTurns ?? 30),
  }
  const briefEvery = Number(options.briefReminderCalls ?? 25)

  on('session.start', async ($, e, next) => {
    await $.tool.register({
      name: 'compact',
      description:
        'Compacts this conversation once the current turn ends, like /compact <instructions>. ' +
        'Load the smart-compact skill first for the rules. Runs without asking only while a grant is active ' +
        'and still judged to cover the current work; otherwise the permission mode decides (the auto-mode ' +
        'classifier, or the user). With `resume`, a prompt continuing the work is submitted after compaction. ' +
        'Main conversation only: a subagent keeps a brief with set_compact_brief for its autocompact instead.',
      inputSchema: {
        type: 'object',
        properties: {
          instructions: { ...STRING, description: 'What the summary must keep: task state, decisions, next steps.' },
          reason: { ...STRING, description: 'One line for the user on why now.' },
          resume: { ...STRING, description: 'Optional. What to continue with after compaction.' },
        },
        required: ['instructions', 'reason'],
      },
      isDeferred: false,
    })
    await $.tool.register({
      name: 'set_compact_brief',
      description:
        'Saves what any later compaction must keep (task, progress, decisions, next step), without compacting. ' +
        'Used by autocompact, which can run mid-turn, and by /compact. Replace it whenever a step finishes or a decision is made. ' +
        "A subagent's brief is its own, kept by its own autocompact.",
      inputSchema: {
        type: 'object',
        properties: {
          instructions: { ...STRING, description: 'The current task state, as for compact.' },
          next: {
            ...STRING,
            description:
              'Optional. One line: what the next scheduled firing (/loop, a scheduled task) should start with. ' +
              'Each firing shows it to you beside the original prompt. Left out, no next step is kept.',
          },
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
    const input = e as unknown as { instructions: string; reason: string; resume?: string }
    const instructions = composeInstructions(await readRules($), await skillsOf($), input.instructions)
    // Headless, the compaction runs as a /compact command, whose arguments Claude Code shows as a
    // message: the instructions go into the conversation here, beside this call, instead.
    const written = await read($, headless)
    const job: PendingCompact = { instructions, resume: input.resume, ...(written ? { written } : {}) }
    await update($, pending, () => job)
    // The resume prompt is the next step too; without one, the next step saved before stands.
    await saveBrief($, input.instructions, undefined, input.resume ?? (await briefOf($))?.next)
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
    const { instructions, next } = e as unknown as { instructions: string; next?: string }
    await saveBrief($, instructions, e.agentId, next)
    await remember($, e.tool_use_id, e.agentId ? 'Subagent brief saved' : `Brief saved · ${SHOW}`)
    return {
      result: e.agentId
        ? 'Brief saved as this subagent\'s own. Your next autocompact keeps it.'
        : 'Brief saved. The next compaction keeps it, including an autocompact mid-turn.',
    }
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
    if (out.deny !== undefined || e.tool.startsWith(`mcp__${PLUGIN}__`)) return out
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
  on('session.end', async ($, e, next) => {
    await unbind($, e.sessionId)
    return next(e)
  }).catch(($, e, next) => next(e))

  // A scheduled prompt fires its original text every time. The text goes on unchanged, since
  // /loop re-enters through it, and the model reads beside it where the work stands.
  on('prompt.submit', async ($, e, next) => {
    await $.session
      .id()
      .then(id => bind($, id))
      .catch(error => $.ui.log(`${PLUGIN}: binding the session failed: ${String(error)}`, { to: 'debug' }))
    // An SDK turn marks the session headless, so a compaction goes straight to /compact.
    if (e.origin.kind === 'sdk') await update($, headless, () => true)
    const watched = await (async () => {
      if (await read($, hooked)) return []
      if ((await read($, fills)).noteAt === 0) await refreshNoteAt($)
      return watchMain($, 'prompt')
    })().catch(error => {
      $.ui.log(`${PLUGIN}: watching for compactions failed: ${String(error)}`, { to: 'debug' })
      return [] as string[]
    })
    if (watched.length) e = { ...e, context: [...(e.context ?? []), ...watched] }
    if (e.origin.kind !== 'scheduled-trigger') return next(e)
    const now = { at: await $.clock.now(), turn: await read($, turns), compactions: await read($, compactions) }
    const last = (await read($, firings))[e.text]
    const count = (last?.count ?? 0) + 1
    const note = firingNote(count, last, now, await briefOf($), await skillsOf($))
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

  on('skill.prompt', async ($, e, next) => {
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
    if ('agentId' in e && e.agentId) {
      // A subagent's run ended: what the watch kept for it goes (a teammate's next turn starts over).
      const id = e.agentId
      if ((await read($, checks))[id] !== undefined) {
        await update($, checks, ({ [id]: _, ...rest }) => rest)
        await update($, heads, ({ [id]: _, ...rest }) => rest)
      }
      return out
    }
    await update($, turns, n => n + 1)
    await persist($)
    const job = await read($, pending)
    // A queued compaction of the plugin's own follows up itself.
    if (!job && !(await read($, hooked))) {
      try {
        const n = await read($, turns)
        if (n % 10 === 1 || (await read($, fills)).noteAt === 0) await refreshNoteAt($)
        const notes = await watchMain($, 'end')
        if (notes.length) await appendNote($, notes.join('\n\n'))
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

  // Manual /compact and autocompact (which can run mid-turn) get the same rules and Claude's
  // latest brief; plugin compactions already carry fresh instructions. A subagent's own
  // autocompact gets the rules with that subagent's brief and skills.
  on('session.compact', async ($, e, next) => {
    // The plugin's own compactions already carry composed instructions, and runPending follows up.
    // Nor do they show whether the hook reaches the others, which the security plugin may pass by.
    if (e.trigger === 'plugin' || (await read($, ownCompact))) return next(e)
    await update($, hooked, () => true)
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
