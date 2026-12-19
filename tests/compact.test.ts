import type { On, PromptOrigin } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import {
  alwaysKeep,
  bigOutputs,
  contextFill,
  fillReport,
  clearOutputs,
  clearSpec,
  CLEARED_HEAD,
  parseBriefEdit,
  sameBrief,
  checkLines,
  briefSection,
  briefReadout,
  hasBrief,
  inLatestView,
  mergeBrief,
  checkNote,
  checkPrompt,
  checkToast,
  parseCheck,
  afterFailure,
  clip,
  isHeadlessRefusal,
  composeInstructions,
  DROP_RULE,
  elapsed,
  firingNote,
  fingerprint,
  replacedHead,
  standingNote,
  grantLabel,
  grantMode,
  kTokens,
  parseVerdict,
  parseGrantRequest,
  quietRow,
  shortInput,
  SHORT_ARGS,
  skillGrantAction,
  choicesKey,
  windowChoices,
  armWindow,
  armLapsed,
  deferWindow,
  estimateTokens,
  windowWarning,
  ORG_NOTICE,
  ownPluginId,
  isQuietNotice,
  overflow,
  briefPatch,
  readBrief,
  readSnapshot,
  withDisplayText,
  reloadAsk,
  reloadList,
  reloadToast,
  RELOAD_PATIENCE,
} from '../hooks/register'

// How a compaction's summary opens, as the engine writes it.
const SUMMARY = 'This session is being continued from a previous conversation. '

const USAGE = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }

const SKILL = `# Custom compact

## When to compact

- Between phases.

## Always keep

- CLAUDE.md rules.
- Loaded skills.

## Later

- Not this.
`

test('reads only the Always keep section', () => {
  expect(alwaysKeep(SKILL)).toBe('- CLAUDE.md rules.\n- Loaded skills.')
})

test('reads Always keep when it is the last section', () => {
  expect(alwaysKeep('## Always keep\n\n- One.\n')).toBe('- One.')
})

test('missing section gives nothing', () => {
  expect(alwaysKeep('# Nothing here')).toBe('')
})

test('composes rules, skills and the model instructions in order', () => {
  expect(composeInstructions('- A.', ['code-standards'], ' Keep the plan. ')).toBe(
    `Always keep, unless the instructions below say an item can go:\n- A.\n\n${DROP_RULE}\n\nSkills loaded this session (keep their active rules): code-standards\n\nKeep the plan.`,
  )
  expect(DROP_RULE).toContain('the list of user messages included')
  expect(DROP_RULE).toContain('other facts from the same output stay')
})

test('rules with nothing after them keep the plain header', () => {
  expect(composeInstructions('- A.', ['code-standards'], '  ')).toBe(
    'Always keep:\n- A.\n\nSkills loaded this session (keep their active rules): code-standards',
  )
})

test('composes nothing from nothing', () => {
  expect(composeInstructions('', [], undefined)).toBe('')
})

test('reads a judge verdict', () => {
  expect(parseVerdict('VALID - still the same refactor')).toEqual({ valid: true, why: 'still the same refactor' })
  expect(parseVerdict('**STALE**: user moved on to docs\nmore')).toEqual({ valid: false, why: 'user moved on to docs' })
  expect(parseVerdict('Probably fine').valid).toBe(false)
})

test('dates the brief', () => {
  expect(briefSection({ context: 'Phase 2 of 3.', turn: 4 }, 6)).toBe(
    "Claude's instructions for this summary (its task brief, written 2 turns ago). Follow what it says to keep and what to leave out. " +
      'Where the conversation has moved on since, take the facts from the conversation:\nPhase 2 of 3.',
  )
  expect(briefSection(null, 6)).toBe('')
})

const COMPACT = { tool: 'mcp__smart-compact__compact', input: { context: 'x', reason: 'phase done' } }
const SKILL_GRANT = { skill: 'bundle-audit', text: 'Audit bundles.\ncompact-permission: granted' }
const TURN = { answer: '', durationMs: 0, isAborted: false, turnId: 't', reason: 'answer' } as const

// Answers the events the plugin passes down, as the engine would, and the judge with `verdict`.
function engine(on: On, verdict?: string, stored: Record<string, unknown> = {}, root = 'C:\\work\\proj') {
  // `appended`: the loop each appended row went to, undefined for main.
  // `toasts` and `notes`: every toast's text, and every appended row's message as JSON.
  // `usage` and `head`: what $.session.usage answers, and the opening message's text by loop
  // ('' for main), which a test changes to stand for a compaction.
  const forks = {
    count: 0,
    appended: [] as (string | undefined)[],
    toasts: [] as string[],
    logs: [] as string[],
    notes: [] as string[],
    clock: mock.clock(on),
    usage: { context: {} } as Record<string, unknown>,
    head: { '': 'Start the work.' } as Record<string, string>,
    reads: 0,
    // The smart-compact skill's text, when a test gives one.
    rules: '',
    // What a plain $.session.messages() reads (in its own shape), when a test gives it.
    messages: undefined as unknown[] | undefined,
  }
  mock.store(on, stored)
  on('session.root', () => ({ value: root }))
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
  on('classic.SessionStart', () => ({}))
  // The mode's decider asks about compact. Since 2.1.332 every $.tool.call passes tool.check,
  // a dialog ($.ui.ask) as an AskUserQuestion call included, so the rest are allowed.
  on('tool.check', (_$, e) => ({ decision: e.tool === COMPACT.tool ? ('ask' as const) : ('allow' as const) }))
  on('skill.prompt', (_$, e) => ({ text: e.text }))
  on('turn.complete', () => ({ text: '' }))
  on('env.get', () => ({ value: undefined }))
  on('fs.read', () => (forks.rules ? { value: forks.rules } : { deny: 'no rules file in tests' }))
  on('ui.toast', (_$, e) => (forks.toasts.push(e.text), { value: undefined }))
  on('ui.log', (_$, e) => (forks.logs.push(e.text), { value: undefined }))
  on('session.usage', () => ({ value: forks.usage as never }))
  on('session.messages', (_$, e) => {
    const plain = !(e as { as?: string }).as && !(e as { agentId?: string }).agentId
    if (forks.messages && plain) return { value: forks.messages as never }
    forks.reads++
    const text = forks.head[(e as { agentId?: string }).agentId ?? '']
    return { value: (text === undefined ? [] : [{ role: 'user', content: [{ type: 'text', text }] }]) as never }
  })
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('session.append', (_$, e, next) => (forks.appended.push(e.agentId), forks.notes.push(JSON.stringify(e.message)), next(e)))
  on('model.fork', () => {
    forks.count++
    return {
      value:
        verdict === undefined
          ? { isAnswered: false as const, reason: 'nothing-to-fork' as const }
          : { isAnswered: true as const, text: verdict, usage: USAGE },
    }
  })
  return forks
}

test('without a grant, compact goes to the mode decider', async ($, on) => {
  engine(on)
  expect((await $.tool.check(COMPACT)).decision).toBe('ask')
})

test('a skill grant the judge still holds allows compact', async ($, on) => {
  const forks = engine(on, 'VALID - same task')
  await $.skill.prompt(SKILL_GRANT)
  expect((await $.tool.check(COMPACT)).decision).toBe('allow')
  expect((await $.tool.check(COMPACT)).decision).toBe('allow')
  expect(forks.count).toBe(2)
})

test('a grant the judge finds stale is withdrawn', async ($, on) => {
  const forks = engine(on, '**STALE**: the user switched to a new task')
  await $.skill.prompt(SKILL_GRANT)
  expect((await $.tool.check(COMPACT)).decision).toBe('ask')
  expect((await $.tool.check(COMPACT)).decision).toBe('ask')
  expect(forks.count).toBe(1)
})

test('a grant past its turn limit lapses without asking the judge', { options: { grantMaxTurns: 1 } }, async ($, on) => {
  const forks = engine(on, 'VALID')
  await $.skill.prompt(SKILL_GRANT)
  await $.turn.complete(TURN)
  await $.turn.complete(TURN)
  expect((await $.tool.check(COMPACT)).decision).toBe('ask')
  expect(forks.count).toBe(0)
})

test('reloading the skill renews its grant', { options: { grantMaxTurns: 1 } }, async ($, on) => {
  engine(on, 'VALID')
  await $.skill.prompt(SKILL_GRANT)
  await $.turn.complete(TURN)
  await $.turn.complete(TURN)
  await $.skill.prompt(SKILL_GRANT)
  expect((await $.tool.check(COMPACT)).decision).toBe('allow')
})

test('a judge that cannot answer does not allow', async ($, on) => {
  engine(on)
  await $.skill.prompt(SKILL_GRANT)
  expect((await $.tool.check(COMPACT)).decision).toBe('ask')
})

test('trust mode skips the judge', { options: { grantCheck: 'trust' } }, async ($, on) => {
  const forks = engine(on)
  await $.skill.prompt(SKILL_GRANT)
  expect((await $.tool.check(COMPACT)).decision).toBe('allow')
  expect(forks.count).toBe(0)
})

test('autocompact carries the saved brief', async ($, on) => {
  engine(on)
  let seen = ''
  on('session.compact', (_$, e) => ((seen = e.instructions ?? ''), { skip: 'test' }))
  await $.tool.call({ tool: 'mcp__smart-compact__set_compact_brief', context: 'Auditing bundle 3 of 7; next: bundle 4.' })
  await $.session.compact({ trigger: 'auto', messages: [{ role: 'user', text: 'Audit the bundles.', toolUses: [] }] })
  expect(seen).toContain("Claude's instructions for this summary (its task brief, written this turn")
  expect(seen).toContain('Auditing bundle 3 of 7')
})

test('offers up to two windows below the current one', () => {
  expect(windowChoices(1_000_000)).toEqual([200_000, 150_000])
  expect(windowChoices(200_000)).toEqual([150_000, 100_000])
  expect(windowChoices(120_000)).toEqual([100_000])
  expect(windowChoices(100_000)).toEqual([])
  expect(kTokens(150_000)).toBe('150k')
})

test('a grant label is at most four words', () => {
  expect(grantLabel({ scope: 'x', label: 'gradle-port bundles', source: 'user', turn: 0 })).toBe('gradle-port bundles')
  expect(grantLabel({ scope: 'Execute the whole gradle-port bundle set', source: 'user', turn: 0 })).toBe('Execute the whole gradle-port…')
})

test('tool rows clip long inputs to their first line', () => {
  expect(clip('Short.')).toBe('Short.')
  expect(clip('Line one.\nLine two.')).toBe('Line one.…')
  expect(clip('a'.repeat(60))).toBe(`${'a'.repeat(48)}…`)
  expect(shortInput('mcp__smart-compact__set_compact_brief', { context: 'Long brief.' })).toEqual({})
  expect(shortInput('mcp__smart-compact__request_grant', { scope: 'One.', label: 'bundles' })).toEqual({ label: 'bundles' })
  expect(shortInput('mcp__smart-compact__compact', { context: 'x', reason: 'Phase done.\nMore.' })).toEqual({
    reason: 'Phase done.…',
  })
})

test('display text replaces the first text block and drops the rest', () => {
  expect(withDisplayText('saved', 'full')).toBe('full')
  expect(withDisplayText([{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }], 'full')).toEqual([{ type: 'text', text: 'full' }])
  expect(withDisplayText({ content: [{ type: 'text', text: 'a' }], isError: false }, 'full')).toEqual({
    content: [{ type: 'text', text: 'full' }],
    isError: false,
  })
  expect(withDisplayText({ other: 1 }, 'full')).toBeUndefined()
})

const READ = { tool: 'Read', file_path: 'a.ts' } as const

test('reminds Claude to refresh a stale brief', { options: { briefReminderCalls: 2 } }, async ($, on) => {
  engine(on)
  on('tool.call', (_$, e) => (e.tool === 'Read' ? { result: 'file' } : { deny: 'unexpected' }))
  expect((await $.tool.call(READ)).context).toBeUndefined()
  await $.tool.call({ tool: 'mcp__smart-compact__set_compact_brief', context: 'Step 1 of 3.' })
  expect((await $.tool.call(READ)).context).toBeUndefined()
  expect((await $.tool.call(READ)).context?.[0]).toContain('saved 2 tool calls ago')
  expect((await $.tool.call(READ)).context).toBeUndefined()
})

const PANE = {
  component: 'Pane',
  requestId: 'compact-brief',
  props: {
    title: 'Compact brief',
    isFocused: true,
    bodyColumns: 80,
    placement: 'inline',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

test('the brief pane shows the saved brief on every surface', async ($, on) => {
  engine(on)
  await $.tool.call({ tool: 'mcp__smart-compact__set_compact_brief', context: 'Bundle 4 of 16.' })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'smart-compact', surface, ...PANE })
    expect((await ui.find({ key: 'brief:context' }))?.props.value).toBe('Bundle 4 of 16.')
    expect(await ui.find({ type: 'Text', text: /No compact grant/ })).toBeDefined()
    await ui.unmount()
  }
})

const ASKING_SKILL = {
  skill: 'bundle-audit',
  text: 'Audit bundles.\nSMART-COMPACT:REQUEST_GRANT: auditing every bundle in one pass\nThen report.',
}
const USER_GRANT = { tool: 'mcp__smart-compact__request_grant', scope: 'The whole session.', label: 'session' } as const
const RELEASE = { tool: 'mcp__smart-compact__release_grant' } as const

// Answers every dialog with `answer` and records the options each offered.
function answerAsk(on: On, answer: string) {
  const offered: string[][] = []
  on('tool.call', (_$, e) => {
    if (e.tool !== 'AskUserQuestion') return { deny: 'unexpected' }
    offered.push(e.questions[0]!.options.map(o => o.label))
    return { result: { questions: e.questions, answers: { [e.questions[0]!.question]: answer } } }
  })
  return offered
}

test('reads the grant request line and takes it out of the skill text', () => {
  expect(parseGrantRequest('A.\nSMART-COMPACT:REQUEST_GRANT: bundle audit  \nB.')).toEqual({
    context: 'bundle audit',
    text: 'A.\nB.',
  })
  expect(parseGrantRequest('SMART-COMPACT:REQUEST_GRANT')).toEqual({ context: '', text: '' })
  expect(parseGrantRequest('Mentions SMART-COMPACT:REQUEST_GRANT mid-line.')).toBeUndefined()
  expect(parseGrantRequest('A.\r\nSMART-COMPACT:REQUEST_GRANT: x\r\nB.')).toEqual({ context: 'x', text: 'A.\r\nB.' })
})

test('a request line in a code block is an example, not a request', () => {
  const example = 'Template:\n\n  ```markdown\n  SMART-COMPACT:REQUEST_GRANT: <the work>\n  ```\n'
  expect(parseGrantRequest(example)).toBeUndefined()
  expect(parseGrantRequest(`${example}SMART-COMPACT:REQUEST_GRANT: real\nEnd.`)).toEqual({ context: 'real', text: `${example}End.` })
})

test('a skill never replaces a session grant', () => {
  const user = { scope: 's', source: 'user', turn: 0 }
  expect(skillGrantAction(null, 'a')).toBe('grant')
  expect(skillGrantAction(user, 'a')).toBe('keep')
  expect(skillGrantAction({ scope: 's', source: 'skill:a', turn: 0 }, 'a')).toBe('renew')
  expect(skillGrantAction({ scope: 's', source: 'skill:b', turn: 0 }, 'a')).toBe('grant')
})

test('a project key ignores slash direction, trailing slashes and Windows case', () => {
  expect(choicesKey('C:\\Work\\Proj\\')).toBe('skills:c:/work/proj')
  expect(choicesKey('/home/Me/proj/')).toBe('skills:/home/Me/proj')
})

test('the request line asks once, and Always grants on every later load', { options: { grantCheck: 'trust' } }, async ($, on) => {
  engine(on)
  const offered = answerAsk(on, 'Always for bundle-audit')
  const loaded = await $.skill.prompt(ASKING_SKILL)
  expect(offered).toEqual([['Allow', 'Always for bundle-audit', 'Not now', 'Never for bundle-audit']])
  expect(loaded.text).not.toContain('REQUEST_GRANT')
  expect(loaded.text).toContain('A compact grant covers')
  expect((await $.tool.check(COMPACT)).decision).toBe('allow')
  await $.tool.call(RELEASE)
  await $.skill.prompt(ASKING_SKILL)
  expect(offered.length).toBe(1)
  expect((await $.tool.check(COMPACT)).decision).toBe('allow')
})

test('allowing once asks again on the next load', { options: { grantCheck: 'trust' } }, async ($, on) => {
  engine(on)
  const offered = answerAsk(on, 'Allow')
  await $.skill.prompt(ASKING_SKILL)
  expect((await $.tool.check(COMPACT)).decision).toBe('allow')
  await $.tool.call(RELEASE)
  await $.skill.prompt(ASKING_SKILL)
  expect(offered.length).toBe(2)
})

test('declining leaves no grant', async ($, on) => {
  engine(on)
  answerAsk(on, 'Not now')
  const loaded = await $.skill.prompt(ASKING_SKILL)
  expect(loaded.text).toBe('Audit bundles.\nThen report.')
  expect((await $.tool.check(COMPACT)).decision).toBe('ask')
})

test('a session grant is kept, without asking, when a skill requests one', async ($, on) => {
  engine(on)
  const offered = answerAsk(on, 'Allow')
  await $.tool.call(USER_GRANT)
  await $.skill.prompt(ASKING_SKILL)
  await $.skill.prompt(SKILL_GRANT)
  expect(offered.length).toBe(1)
  const ui = await $.ui.mount({ plugin: 'smart-compact', surface: 'terminal', ...PANE })
  expect(await ui.find({ type: 'Text', text: /The whole session/ })).toBeDefined()
  await ui.unmount()
})

test('a session grant replaces a skill grant', async ($, on) => {
  engine(on)
  const offered = answerAsk(on, 'Allow')
  await $.skill.prompt(SKILL_GRANT)
  expect((await $.tool.call(USER_GRANT)).result).toContain('Compact grant active: session')
  expect(offered.length).toBe(1)
})

test('skill choices are kept per project', async ($, on) => {
  engine(on, undefined, { 'skills:c:/work/other': { always: ['bundle-audit'], never: [] } })
  const offered = answerAsk(on, 'Not now')
  await $.skill.prompt(ASKING_SKILL)
  expect(offered.length).toBe(1)
})

test('a saved Always for this project grants without asking', { options: { grantCheck: 'trust' } }, async ($, on) => {
  engine(on, undefined, { 'skills:c:/work/proj': { always: ['bundle-audit'], never: [] } })
  const offered = answerAsk(on, 'Not now')
  await $.skill.prompt(ASKING_SKILL)
  expect(offered.length).toBe(0)
  expect((await $.tool.check(COMPACT)).decision).toBe('allow')
})

test('removing an Always in the pane ends it and its grant', { options: { grantCheck: 'trust' } }, async ($, on) => {
  engine(on)
  const offered = answerAsk(on, 'Always for bundle-audit')
  for (const surface of ['terminal', 'desktop'] as const) {
    await $.skill.prompt(ASKING_SKILL)
    const ui = await $.ui.mount({ plugin: 'smart-compact', surface, ...PANE })
    expect(await ui.find({ type: 'Text', text: /bundle-audit/ })).toBeDefined()
    await ui.press({ key: 'forget:bundle-audit' })
    expect(await ui.find({ type: 'Text', text: /No saved skill choices/ })).toBeDefined()
    await ui.unmount()
    expect((await $.tool.check(COMPACT)).decision).toBe('ask')
  }
  expect(offered.length).toBe(2)
})

test('Never refuses on every later load without asking', async ($, on) => {
  engine(on)
  const offered = answerAsk(on, 'Never for bundle-audit')
  const loaded = await $.skill.prompt(ASKING_SKILL)
  expect(loaded.text).not.toContain('REQUEST_GRANT')
  expect((await $.tool.check(COMPACT)).decision).toBe('ask')
  await $.skill.prompt(ASKING_SKILL)
  expect(offered.length).toBe(1)
  expect((await $.tool.check(COMPACT)).decision).toBe('ask')
})

test('removing a Never in the pane asks again on the next load', async ($, on) => {
  engine(on, undefined, { 'skills:c:/work/proj': { always: [], never: ['bundle-audit'] } })
  const offered = answerAsk(on, 'Not now')
  await $.command.run({ command: 'compact-brief' })
  const ui = await $.ui.mount({ plugin: 'smart-compact', surface: 'terminal', ...PANE })
  expect(await ui.find({ type: 'Text', text: /never granted/ })).toBeDefined()
  await ui.press({ key: 'forget:bundle-audit' })
  await ui.unmount()
  await $.skill.prompt(ASKING_SKILL)
  expect(offered.length).toBe(1)
})

test('the footer names the grant in a few words', () => {
  expect(grantMode({ scope: 'WV planning for the whole release', label: 'WV planning', source: 'user', turn: 0 })).toBe(
    'smart-compact: WV planning',
  )
})

test('an active grant shows in the footer modes', { options: { grantCheck: 'trust' } }, async ($, on) => {
  engine(on)
  answerAsk(on, 'Allow')
  // Stands in for the engine's footer: draws the modes it is handed.
  let drawn: readonly string[] = []
  on('ui.render', { component: 'SessionMode' }, ($, e) => {
    drawn = e.props.modes
    const { Text } = $.ui.resolve(e)
    return h(Text, {}, drawn.join(' & '))
  })
  for (const surface of ['terminal', 'desktop'] as const) {
    await $.tool.call(USER_GRANT)
    const ui = await $.ui.mount({ plugin: 'smart-compact', surface, component: 'SessionMode', props: { modes: ['focus'] } })
    expect(drawn).toEqual(['focus', 'smart-compact: session'])
    await ui.unmount()
    await $.tool.call(RELEASE)
  }
})

const REQUEST = { tool: 'mcp__smart-compact__request_grant', scope: 'a bundle set, bundle by bundle', label: 'bundles' } as const
const SKILL_REQUEST = { ...REQUEST, skill: 'bundle-workflow' } as const
const ALWAYS_BUNDLES = { 'skills:c:/work/proj': { always: ['bundle-workflow'], never: [] } }

// Answers the Skill tool, and every dialog with `answer`, counting the dialogs.
function tools(on: On, answer = 'Allow') {
  const asked = { count: 0 }
  on('tool.call', (_$, e) => {
    if (e.tool === 'Skill') return { result: 'Launching skill' } as never
    if (e.tool !== 'AskUserQuestion') return { deny: 'unexpected' }
    asked.count++
    return { result: { questions: e.questions, answers: { [e.questions[0]!.question]: answer } } }
  })
  return asked
}

test('request_grant passes on a loaded skill\'s request, and a saved Always grants without a dialog', { options: { grantCheck: 'trust' } }, async ($, on) => {
  engine(on, undefined, ALWAYS_BUNDLES)
  const asked = tools(on)
  await $.tool.call({ tool: 'Skill', skill: 'bundle-workflow' })
  expect((await $.tool.call({ ...SKILL_REQUEST, ask: false })).result).toContain('Compact grant active for bundle-workflow')
  expect(asked.count).toBe(0)
  expect((await $.tool.check(COMPACT)).decision).toBe('allow')
})

test('a skill typed as a slash command counts as loaded', { options: { grantCheck: 'trust' } }, async ($, on) => {
  engine(on, undefined, ALWAYS_BUNDLES)
  on('command.run', () => ({ text: '' }))
  tools(on)
  await $.command.run({ command: 'bundle-workflow' })
  expect((await $.tool.call({ ...SKILL_REQUEST, ask: false })).result).toContain('Compact grant active')
})

test('a saved Always does not apply to a skill that was never loaded', async ($, on) => {
  engine(on, undefined, ALWAYS_BUNDLES)
  const asked = tools(on, 'Not now')
  expect((await $.tool.call({ ...SKILL_REQUEST, ask: false })).deny).toContain('Not granted')
  expect(asked.count).toBe(0)
  await $.tool.call(SKILL_REQUEST)
  expect(asked.count).toBe(1)
})

test('a skill request respects a saved Never without a dialog', async ($, on) => {
  engine(on, undefined, { 'skills:c:/work/proj': { always: [], never: ['bundle-workflow'] } })
  const asked = tools(on)
  expect((await $.tool.call(SKILL_REQUEST)).deny).toContain('Never')
  expect(asked.count).toBe(0)
})

test('ask false never opens a dialog', async ($, on) => {
  engine(on)
  const asked = tools(on)
  expect((await $.tool.call({ ...REQUEST, ask: false })).deny).toContain('allowed no dialog')
  expect(asked.count).toBe(0)
})

test('a subagent inherits the grant of the agent that spawned it, without a dialog', { options: { grantCheck: 'trust' } }, async ($, on) => {
  engine(on)
  on('agent.spawn', () => ({ model: 'm', agentId: 'sub1' }))
  const asked = tools(on)
  await $.tool.call(REQUEST)
  await $.agent.spawn({ prompt: 'Run bundle 3.' })
  expect((await $.tool.call({ ...REQUEST, agentId: 'sub1' })).result).toContain('already active')
  expect((await $.tool.call({ ...SKILL_REQUEST, agentId: 'sub1' })).result).toContain('already active')
  expect(asked.count).toBe(1)
  await $.tool.call({ ...RELEASE, agentId: 'sub1' })
  expect((await $.tool.check(COMPACT)).decision).toBe('allow')
})

test('a subagent with nothing to inherit is refused without a dialog', async ($, on) => {
  engine(on)
  on('agent.spawn', () => ({ model: 'm', agentId: 'sub1' }))
  const asked = tools(on)
  await $.agent.spawn({ prompt: 'Run bundle 3.' })
  expect((await $.tool.call({ ...REQUEST, agentId: 'sub1' })).deny).toContain('subagent cannot ask')
  expect(asked.count).toBe(0)
})

test('a subagent cannot compact the main conversation', { options: { grantCheck: 'trust' } }, async ($, on) => {
  engine(on)
  tools(on)
  await $.tool.call(REQUEST)
  expect((await $.tool.check({ ...COMPACT, agentId: 'sub1' })).decision).toBe('deny')
})

const SET_BRIEF = 'mcp__smart-compact__set_compact_brief'
const MESSAGES = [{ role: 'user' as const, text: 'Work.', toolUses: [] }]

test("each loop's autocompact carries its own brief and skills", async ($, on) => {
  engine(on)
  tools(on)
  const seen: Record<string, string> = {}
  on('session.compact', (_$, e) => ((seen[e.agentId ?? 'main'] = e.instructions ?? ''), { skip: 'test' }))
  await $.tool.call({ tool: SET_BRIEF, context: 'Main: bundle 3 of 7.' })
  await $.tool.call({ tool: 'Skill', skill: 'code-standards' })
  expect((await $.tool.call({ tool: SET_BRIEF, context: 'Sub: scan module A.', agentId: 'sub1' })).result).toContain("subagent's own")
  await $.tool.call({ tool: 'Skill', skill: 'module-scan', agentId: 'sub1' })
  await $.session.compact({ trigger: 'auto', agentId: 'sub1', messages: MESSAGES })
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  expect(seen.sub1).toContain('Sub: scan module A.')
  expect(seen.sub1).toContain('module-scan')
  expect(seen.sub1).not.toContain('Main:')
  expect(seen.sub1).not.toContain('code-standards')
  expect(seen.main).toContain('Main: bundle 3 of 7.')
  expect(seen.main).not.toContain('Sub:')
  expect(seen.main).not.toContain('module-scan')
})

const GET_BRIEF = 'mcp__smart-compact__get_compact_brief'

test('get_compact_brief gives back each loop its own brief', async ($, on) => {
  engine(on)
  expect((await $.tool.check({ tool: GET_BRIEF })).decision).toBe('allow')
  expect((await $.tool.call({ tool: GET_BRIEF })).result).toBe(
    'No task brief is saved for this conversation. Save one with set_compact_brief.',
  )
  await $.tool.call({ tool: SET_BRIEF, context: 'Main: bundle 3 of 7.', next: 'Bundle 4.', skills: ['code-standards'] })
  await $.tool.call({ tool: SET_BRIEF, context: 'Sub: scan module A.', agentId: 'sub1' })
  const main = String((await $.tool.call({ tool: GET_BRIEF })).result)
  expect(main).toContain('Task brief for this conversation, saved this turn:\n\nBrief:\nMain: bundle 3 of 7.')
  expect(main).toContain('Next step: Bundle 4.')
  expect(main).toContain('Skills to load again after a compaction: code-standards')
  expect(main).not.toContain('Sub:')
  const sub = String((await $.tool.call({ tool: GET_BRIEF, agentId: 'sub1' })).result)
  expect(sub).toContain('Task brief for this subagent')
  expect(sub).toContain('Sub: scan module A.')
  expect(sub).not.toContain('Main:')
})

test('briefReadout gives the brief part by part, with its age', () => {
  const text = briefReadout({ context: 'Phase 2 of 3.', turn: 4, drop: ['the regex attempt'] }, 6)
  expect(text).toBe(
    'Task brief for this conversation, saved 2 turns ago:\n\nBrief:\nPhase 2 of 3.\n\nKeep: (none)\n\n' +
      'Leave out:\n- the regex attempt\n\n' +
      'set_compact_brief changes only the parts you send: a list you send replaces that whole list, and an empty one clears it.',
  )
  expect(briefReadout(null, 6, true)).toBe('No task brief is saved for this subagent. Save one with set_compact_brief.')
})

test('mergeBrief changes only the parts given, and empty ones clear', () => {
  const saved = mergeBrief(null, { context: 'Port A.', keep: ['the ids', ' '], drop: ['the log'], next: 'B', skills: ['s'] }, 3)
  expect(saved).toEqual({ context: 'Port A.', turn: 3, keep: ['the ids'], drop: ['the log'], next: 'B', skills: ['s'] })
  expect(mergeBrief(saved, { keep: ['the schema'] }, 4)).toEqual({ ...saved, turn: 4, keep: ['the schema'] })
  expect(mergeBrief(saved, { drop: [], next: '', context: '' }, 4)).toEqual({ context: '', turn: 4, keep: ['the ids'], skills: ['s'] })
  expect(mergeBrief(saved, { keepOnClear: true }, 4).keepOnClear).toBe(true)
  expect(hasBrief(mergeBrief(null, { keep: ['x'] }, 0))).toBe(true)
  expect(hasBrief(mergeBrief(null, { next: 'x' }, 0))).toBe(false)
})

test('briefSection gives the summarizer the keep and leave-out lists', () => {
  expect(briefSection({ context: 'Port A.', turn: 2, keep: ['the ids, as printed'], drop: ['the regex attempt'] }, 2)).toContain(
    'Port A.\nKeep, in the form each item names:\n- the ids, as printed\nLeave out (nothing about these):\n- the regex attempt',
  )
  expect(briefSection({ context: '', turn: 2, drop: ['the log'] }, 2)).toContain('- the log')
})

test('set_compact_brief sets each part on its own, and autocompact gets them all', async ($, on) => {
  engine(on)
  let seen = ''
  on('session.compact', (_$, e) => ((seen = e.instructions ?? ''), { skip: 'test' }))
  await $.tool.call({ tool: SET_BRIEF, context: 'Porting module A.', next: 'module B' })
  await $.tool.call({ tool: SET_BRIEF, keep: ['the 14 failing test ids, as printed'] })
  await $.tool.call({ tool: SET_BRIEF, drop: ['the regex attempt'] })
  expect((await $.tool.call({ tool: SET_BRIEF })).result).toContain('Nothing saved')
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  expect(seen).toContain('Porting module A.')
  expect(seen).toContain('- the 14 failing test ids, as printed')
  expect(seen).toContain('- the regex attempt')
  expect(seen).toContain('Next step: module B')
})

test("compact's keep and drop lists replace the saved ones, and the saved ones apply when left out", async ($, on) => {
  engine(on)
  let seen = ''
  on('session.compact', (_$, e) => ((seen = e.instructions ?? ''), { skip: 'test' }))
  await $.tool.call({ tool: SET_BRIEF, context: 'Step 1.', keep: ['the schema'] })
  await $.tool.call({ tool: COMPACT.tool, context: 'Step 1 done.', reason: 'done', drop: ['the build log'] })
  await $.session.compact({ trigger: 'manual', messages: MESSAGES })
  expect(seen).toContain('Step 1 done.')
  expect(seen).toContain('- the schema')
  expect(seen).toContain('- the build log')
})

test('after a compaction the standing brief comes back word for word', async ($, on) => {
  const { notes } = engine(on)
  on('session.compact', () => ({ messages: MESSAGES }))
  await $.tool.call({ tool: SET_BRIEF, context: 'Sub: scan module A.', keep: ['the ids'], agentId: 'sub1' })
  await $.session.compact({ trigger: 'auto', agentId: 'sub1', messages: MESSAGES })
  const note = notes.join('\n')
  expect(note).toContain('Your task brief, word for word as you saved it')
  expect(note).toContain('Sub: scan module A.')
  expect(note).not.toContain('the ids')
})

const CHECKED = `${SUMMARY}Failing tests:\n- test_a\n- test_b\n- test_c\nThe upstream is ledger-int, region eu-2. The regex attempt was abandoned.`

test('parseCheck counts a kept item only when its quoted words are in the summary', () => {
  const brief = { context: '', turn: 0, keep: ['the failing test ids', 'the RECON_UPSTREAM line verbatim', 'the schema'], drop: ['the regex attempt', 'the log'] }
  const answer = JSON.stringify({
    K1: { status: 'kept', start: 'Failing tests: - test_a', end: '- test_c' },
    K2: { status: 'kept', start: 'RECON_UPSTREAM=https://ledger-int', end: 'tenant=eu-2' },
    K3: { status: 'partial', start: 'The upstream is', end: 'eu-2.', missing: 'types' },
    D1: 'present',
    D2: 'absent',
  })
  const report = parseCheck(`Here: ${answer}`, brief, CHECKED, 7)
  expect(report.kept).toEqual(['the failing test ids'])
  expect(report.lost).toEqual([{ item: 'the RECON_UPSTREAM line verbatim', missing: 'the words the check quoted are not in the summary' }])
  expect(report.partial).toEqual([{ item: 'the schema', missing: 'types' }])
  expect(report.leftover).toEqual(['the regex attempt'])
  expect(checkToast(report)).toBe('Brief check: 1/3 kept · 1 partial · 1 lost · 1 to drop still there')
  const note = checkNote(report)
  expect(note).toContain('- lost: the RECON_UPSTREAM line verbatim')
  expect(note).toContain('- only partly kept: the schema (types)')
  expect(note).toContain('disregard it:\n- the regex attempt')
  expect(parseCheck('no json', brief, CHECKED, 7).error).toBe('the check gave no readable answer')
  expect(checkNote({ turn: 0, kept: ['x'], partial: [], lost: [], leftover: [] })).toBe('')
  expect(checkPrompt(brief, CHECKED)).toContain('K2: the RECON_UPSTREAM line verbatim\nK3: the schema\n\nD1: the regex attempt')
})

test('after a compaction with keep and drop lists, the check runs beside the work and reports once', async ($, on) => {
  const forks = engine(on)
  const asked: string[] = []
  on('model.complete', (_$, e) => {
    asked.push(e.model)
    return { value: { isAnswered: true as const, text: JSON.stringify({ K1: { status: 'missing', missing: 'no ids' }, D1: 'absent' }), usage: USAGE } }
  })
  on('session.compact', () => ({ messages: MESSAGES }))
  on('tool.call', { tool: 'Read' }, () => ({ result: 'file' }))
  await $.tool.call({ tool: SET_BRIEF, context: 'Sub: fix tests.', keep: ['the failing test ids'], drop: ['the log'], agentId: 'sub1' })
  forks.head.sub1 = CHECKED
  await $.session.compact({ trigger: 'auto', agentId: 'sub1', messages: MESSAGES })
  expect(asked).toEqual([])
  await forks.clock.advance(1000)
  expect(asked).toEqual(['haiku'])
  expect(forks.toasts).toContain("Subagent's brief check: 0/1 kept · 1 lost")
  const first = await $.tool.call({ tool: 'Read', agentId: 'sub1' })
  expect(String(first.context)).toContain('- lost: the failing test ids (no ids)')
  const second = await $.tool.call({ tool: 'Read', agentId: 'sub1' })
  expect(String(second.context ?? '')).not.toContain('lost: the failing test ids')
})

test('parseBriefEdit reads the command arguments as a patch', () => {
  const saved = { context: 'Fix the parser.', turn: 1, keep: ['the test ids'] }
  expect(parseBriefEdit('', saved)).toBeNull()
  expect(parseBriefEdit('keep the upstream line', saved)).toEqual({
    patch: { keep: ['the test ids', 'the upstream line'] },
    done: 'Added to the keep list.',
  })
  expect(parseBriefEdit('keep the test ids', saved)).toEqual({ patch: {}, done: 'Already on the keep list.' })
  expect(parseBriefEdit('drop the regex attempt', null)).toEqual({ patch: { drop: ['the regex attempt'] }, done: 'Added to the leave-out list.' })
  expect(parseBriefEdit('next run the tests', saved)).toEqual({ patch: { next: 'run the tests' }, done: 'Next step set.' })
  expect(parseBriefEdit('clear keep', saved)).toEqual({ patch: { keep: [] }, done: 'Keep list cleared.' })
  expect(parseBriefEdit('carry on', saved)).toEqual({ patch: { keepOnClear: true }, done: 'A /clear carries the brief.' })
  for (const bad of ['keep', 'clear everything', 'carry maybe', 'shout'])
    expect(parseBriefEdit(bad, saved)).toEqual({ error: expect.stringContaining('Usage: /compact-brief') })
})

test('sameBrief ignores when a brief was saved, and an empty brief equals none', () => {
  expect(sameBrief({ context: 'A', turn: 1 }, { context: 'A', turn: 5 })).toBe(true)
  expect(sameBrief({ context: '', turn: 1 }, null)).toBe(true)
  expect(sameBrief({ context: 'A', turn: 1 }, { context: 'A', turn: 1, keep: ['x'] })).toBe(false)
})

test('checkLines gives the headline, then each item that fell short', () => {
  const report = { turn: 3, kept: ['a'], partial: [{ item: 'b', missing: 'half' }], lost: [{ item: 'c', missing: '' }], leftover: ['d'] }
  expect(checkLines(report, 5)).toEqual([
    'Brief check: 1/3 kept · 1 partial · 1 lost · 1 to drop still there (2 turns ago)',
    '  lost: c',
    '  partly kept: b (half)',
    '  still there: d',
  ])
})

test('the user edits the brief in the pane, and Claude is told once', async ($, on) => {
  engine(on)
  on('tool.call', { tool: 'Read' }, () => ({ result: 'file' }))
  await $.tool.call({ tool: SET_BRIEF, context: 'Fix the parser.', keep: ['the test ids', 'the config'] })
  const ui = await $.ui.mount({ plugin: 'smart-compact', surface: 'terminal', ...PANE })
  expect(await ui.find({ type: 'Text', text: /the config/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /No summary has been checked/ })).toBeDefined()
  await ui.press({ key: 'keep:remove:1' })
  await ui.input({ key: 'drop:add', text: 'the regex attempt' })
  await ui.input({ key: 'brief:context', text: 'Fix the parser; the user wants no new files.' })
  await ui.press({ key: 'brief:carry' })
  await ui.unmount()
  const read = await $.tool.call({ tool: 'mcp__smart-compact__get_compact_brief' })
  const text = JSON.stringify(read)
  expect(text).toContain('the user wants no new files')
  expect(text).toContain('- the test ids')
  expect(text).not.toContain('the config')
  expect(text).toContain('- the regex attempt')
  expect(text).toContain('Kept across /clear: yes')
  const first = await $.tool.call({ tool: 'Read' })
  expect(String(first.context)).toContain('The user edited your task brief in /compact-brief')
  expect(String(first.context)).toContain('the user wants no new files')
  const second = await $.tool.call({ tool: 'Read' })
  expect(String(second.context ?? '')).not.toContain('The user edited your task brief')
})

test('/compact-brief with arguments edits the brief and tells the user', async ($, on) => {
  const forks = engine(on)
  const context: string[] = []
  on('prompt.submit', (_$, e) => (context.push(...(e.context ?? []).map(String)), { text: e.text }))
  await $.command.run({ command: 'compact-brief', args: 'keep the failing test ids' })
  await $.command.run({ command: 'compact-brief', args: 'keep the failing test ids' })
  await $.command.run({ command: 'compact-brief', args: 'clear drop' })
  await $.command.run({ command: 'compact-brief', args: 'frobnicate' })
  expect(forks.toasts).toEqual([
    'Added to the keep list.',
    'Already on the keep list.',
    'Nothing to change.',
    expect.stringContaining('Usage: /compact-brief'),
  ])
  await $.prompt.submit({ text: 'go on', origin: { kind: 'composer' } })
  expect(context.join('\n')).toContain('- the failing test ids')
})

test('briefCheck off runs no check', { options: { briefCheck: 'off' } }, async ($, on) => {
  const forks = engine(on)
  let asked = 0
  on('model.complete', () => (asked++, { value: { isAnswered: true as const, text: '{}', usage: USAGE } }))
  on('session.compact', () => ({ messages: MESSAGES }))
  await $.tool.call({ tool: SET_BRIEF, keep: ['the ids'], agentId: 'sub1' })
  forks.head.sub1 = CHECKED
  await $.session.compact({ trigger: 'auto', agentId: 'sub1', messages: MESSAGES })
  await forks.clock.advance(1000)
  expect(asked).toBe(0)
})

test('a subagent is not shown the brief of the loop that started it', async ($, on) => {
  engine(on)
  let prompt = ''
  on('agent.spawn', (_$, e) => ((prompt = e.prompt), { model: 'm', agentId: 'sub1' }))
  await $.tool.call({ tool: SET_BRIEF, context: 'The user chose Postgres over SQLite.', drop: ['the log'] })
  await $.agent.spawn({ prompt: 'Scan module A.' })
  expect(prompt).toBe('Scan module A.')
})

test("a subagent's compaction note goes to its own conversation", async ($, on) => {
  const { appended } = engine(on)
  on('session.compact', () => ({ messages: MESSAGES }))
  await $.tool.call({ tool: SET_BRIEF, context: 'Sub: scan module A.', agentId: 'sub1' })
  await $.session.compact({ trigger: 'auto', agentId: 'sub1', messages: MESSAGES })
  expect(appended).toEqual(['sub1'])
})

// Answers the Skill tool by expanding `skill`'s prompt, as the engine does, and counts dialogs.
function skillTool($: { skill: { prompt: (s: { skill: string; text: string }) => Promise<unknown> } }, on: On, skill: { skill: string; text: string }) {
  const asked = { count: 0 }
  on('tool.call', async (_$, e) => {
    if (e.tool === 'Skill') return (await $.skill.prompt(skill), { result: 'Launching skill' }) as never
    if (e.tool !== 'AskUserQuestion') return { deny: 'unexpected' }
    asked.count++
    return { result: { questions: e.questions, answers: { [e.questions[0]!.question]: 'Allow' } } }
  })
  return asked
}

test("a skill loaded in a subagent grants that subagent alone, without a dialog", { options: { grantCheck: 'trust' } }, async ($, on) => {
  engine(on, undefined, { 'skills:c:/work/proj': { always: ['bundle-audit'], never: [] } })
  const asked = skillTool($, on, ASKING_SKILL)
  await $.tool.call({ tool: 'Skill', skill: 'bundle-audit', agentId: 'sub1' })
  expect(asked.count).toBe(0)
  expect((await $.tool.check(COMPACT)).decision).toBe('ask')
  expect((await $.tool.call({ ...REQUEST, agentId: 'sub1' })).result).toContain('already active')
})

test('a skill loaded in a subagent with no saved Always asks no one', async ($, on) => {
  engine(on)
  const asked = skillTool($, on, ASKING_SKILL)
  await $.tool.call({ tool: 'Skill', skill: 'bundle-audit', agentId: 'sub1' })
  expect(asked.count).toBe(0)
  await $.tool.call({ tool: 'Skill', skill: 'bundle-audit' })
  expect(asked.count).toBe(1)
})

test("a subagent is reminded about its own brief, apart from main's count", { options: { briefReminderCalls: 2 } }, async ($, on) => {
  engine(on)
  on('tool.call', (_$, e) => (e.tool === 'Read' ? { result: 'file' } : { deny: 'unexpected' }))
  await $.tool.call({ tool: SET_BRIEF, context: 'Main step 1.' })
  await $.tool.call({ tool: SET_BRIEF, context: 'Sub step 1.', agentId: 'sub1' })
  expect((await $.tool.call(READ)).context).toBeUndefined()
  expect((await $.tool.call({ ...READ, agentId: 'sub1' })).context).toBeUndefined()
  expect((await $.tool.call({ ...READ, agentId: 'sub1' })).context?.[0]).toContain('saved 2 tool calls ago')
  expect((await $.tool.call(READ)).context?.[0]).toContain('saved 2 tool calls ago')
})

test('the first firing of a scheduled prompt says so and asks for a next step', () => {
  const note = firingNote(1, undefined, { at: 0, turn: 3, compactions: 0 }, null, [])
  expect(note).toContain('First firing')
  expect(note).toContain('No next step is saved')
})

test('a missing next step is asked for again only after a compaction', () => {
  const last = { count: 1, at: 0, turn: 4, compactions: 0 }
  expect(firingNote(2, last, { at: 60_000, turn: 5, compactions: 0 }, null, [])).not.toContain('No next step is saved')
  expect(firingNote(2, last, { at: 60_000, turn: 5, compactions: 1 }, null, [])).toContain('No next step is saved')
})

test('a later firing says how long ago, what was compacted and the next step', () => {
  const last = { count: 2, at: 0, turn: 4, compactions: 1 }
  const brief = { context: 'Watch CI.', turn: 5, next: 'check CI on #42' }
  const note = firingNote(3, last, { at: 12 * 60_000, turn: 6, compactions: 2 }, brief, ['ci-watch'])
  expect(note).toContain('Firing 3 of this scheduled prompt this session; the last was 12 min ago.')
  expect(note).toContain('compacted since the last firing. Load again any of these skills you still need: ci-watch.')
  expect(note).toContain('Next step you saved (1 turn ago): check CI on #42')
  expect(note).not.toContain('before the last firing')
})

test('a next step saved before the last firing is flagged', () => {
  const last = { count: 1, at: 0, turn: 4, compactions: 0 }
  const brief = { context: 'Watch CI.', turn: 2, next: 'check CI on #42' }
  const note = firingNote(2, last, { at: 60_000, turn: 5, compactions: 0 }, brief, [])
  expect(note).toContain('(3 turns ago, before the last firing: check it still holds)')
  expect(note).not.toContain('compacted')
})

test('elapsed time reads in minutes and hours', () => {
  expect(elapsed(20_000)).toBe('under a minute')
  expect(elapsed(5 * 60_000)).toBe('5 min')
  expect(elapsed(60 * 60_000)).toBe('1 h')
  expect(elapsed(95 * 60_000)).toBe('1 h 35 min')
})

test('only scheduled prompts are quieted', () => {
  expect(quietRow({ kind: 'scheduled-trigger' }, '/loop check the deploy')).toEqual({
    title: 'Scheduled prompt',
    detail: '/loop check the deploy',
  })
  expect(quietRow({ kind: 'plugin', name: 'other' }, 'hi')).toBeUndefined()
  expect(quietRow({ kind: 'composer' }, 'hi')).toBeUndefined()
})

const ROW = (origin: PromptOrigin, isExpanded: boolean) =>
  ({ component: 'UserMessage', props: { text: '/loop check the deploy and report', origin, isExpanded } }) as const

test('a quieted row draws as a dim tool call until ctrl+o', async ($, on) => {
  engine(on)
  // Draws the row's text, as the engine would.
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return h(Text, {}, (e.props as { text: string }).text)
  })
  for (const surface of ['terminal', 'desktop'] as const) {
    let ui = await $.ui.mount({ plugin: 'smart-compact', surface, ...ROW({ kind: 'scheduled-trigger' }, false) })
    const title = await ui.find({ type: 'Text', text: /^● Scheduled prompt \(\/loop check the deploy/ })
    expect(title).toBeDefined()
    expect(title!.props.dimColor).toBe(true)
    expect((await ui.find({ text: /ctrl\+o to show/ })) !== undefined).toBe(surface === 'terminal')
    await ui.unmount()
    ui = await $.ui.mount({ plugin: 'smart-compact', surface, ...ROW({ kind: 'scheduled-trigger' }, true) })
    expect(await ui.find({ text: /Scheduled prompt/ })).toBeUndefined()
    expect(await ui.find({ text: /check the deploy and report/ })).toBeDefined()
    await ui.unmount()
  }
})

test('the brief keeps its next step for autocompact', async ($, on) => {
  engine(on)
  let seen = ''
  on('session.compact', (_$, e) => ((seen = e.instructions ?? ''), { skip: 'test' }))
  await $.tool.call({ tool: SET_BRIEF, context: 'Watching CI.', next: 'check CI on #42' })
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  expect(seen).toContain('Watching CI.\nNext step: check CI on #42')
})

test("compact's resume becomes the next step, and without one the saved step stands", async ($, on) => {
  engine(on)
  let seen = ''
  on('session.compact', (_$, e) => ((seen = e.instructions ?? ''), { skip: 'test' }))
  await $.tool.call({ tool: SET_BRIEF, context: 'Step 1.', next: 'step 2' })
  await $.tool.call({ tool: COMPACT.tool, context: 'Step 1 done.', reason: 'done' })
  await $.session.compact({ trigger: 'manual', messages: MESSAGES })
  expect(seen).toContain('Next step: step 2')
  await $.tool.call({ tool: COMPACT.tool, context: 'Step 2 done.', reason: 'done', resume: 'step 3' })
  await $.session.compact({ trigger: 'manual', messages: MESSAGES })
  expect(seen).toContain('Next step: step 3')
})

// Answers the session id with `session.id`, and prompts as the engine would.
function sessions(on: On) {
  const session = { id: 'A' }
  on('session.id', () => ({ value: session.id }))
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  return session
}

// Ends the session under `id` the way a /clear or a resume does; `to` binds at its first prompt.
async function switchSession($: Engine, session: { id: string }, to: string, reason: 'clear' | 'resume') {
  await $.session.end({ reason, sessionId: session.id, resume: { id: session.id } })
  session.id = to
  await $.prompt.submit({ text: 'next', origin: { kind: 'composer' } })
}

test('a resume brings back the grant and brief, and /clear starts without them', { options: { grantCheck: 'trust' } }, async ($, on) => {
  engine(on)
  let seen = ''
  on('session.compact', (_$, e) => ((seen = e.instructions ?? ''), { skip: 'test' }))
  const session = sessions(on)
  await $.prompt.submit({ text: 'start', origin: { kind: 'composer' } })
  await $.skill.prompt(SKILL_GRANT)
  await $.tool.call({ tool: SET_BRIEF, context: 'Bundle 3 of 7.' })
  await switchSession($, session, 'B', 'clear')
  expect((await $.tool.check(COMPACT)).decision).toBe('ask')
  await $.session.compact({ trigger: 'manual', messages: MESSAGES })
  expect(seen).not.toContain('Bundle 3 of 7.')
  await switchSession($, session, 'A', 'resume')
  expect((await $.tool.check(COMPACT)).decision).toBe('allow')
  await $.session.compact({ trigger: 'manual', messages: MESSAGES })
  expect(seen).toContain('Bundle 3 of 7.')
  expect(seen).toContain('Skills loaded this session (keep their active rules): bundle-audit')
})

test('a /clear carries the brief only when asked, and never its keep and drop lists', async ($, on) => {
  engine(on)
  let seen = ''
  const context: string[] = []
  on('session.compact', (_$, e) => ((seen = e.instructions ?? ''), { skip: 'test' }))
  const session = { id: 'A' }
  on('session.id', () => ({ value: session.id }))
  on('prompt.submit', (_$, e) => (context.push(...(e.context ?? []).map(String)), { text: e.text }))
  await $.prompt.submit({ text: 'start', origin: { kind: 'composer' } })
  await $.tool.call({ tool: SET_BRIEF, context: 'Bundle 3 of 7.', keep: ['the ids'], skills: ['code-standards'] })
  await switchSession($, session, 'B', 'clear')
  await $.session.compact({ trigger: 'manual', messages: MESSAGES })
  expect(seen).not.toContain('Bundle 3 of 7.')
  expect(context.join('\n')).not.toContain('carried')
  expect(String((await $.tool.call({ tool: SET_BRIEF, context: 'Bundle 4 of 7.', keep: ['the ids'], skills: ['code-standards'], keep_on_clear: true })).result)).toContain(
    'A /clear carries it',
  )
  await switchSession($, session, 'C', 'clear')
  expect(context.join('\n')).toContain('your task brief was carried into it')
  await $.session.compact({ trigger: 'manual', messages: MESSAGES })
  expect(seen).toContain('Bundle 4 of 7.')
  expect(seen).toContain('code-standards')
  expect(seen).not.toContain('the ids')
  await switchSession($, session, 'D', 'resume')
  await $.session.compact({ trigger: 'manual', messages: MESSAGES })
  expect(seen).not.toContain('Bundle 4 of 7.')
})

test('a process started with --resume finds the saved grant', { options: { grantCheck: 'trust' } }, async ($, on) => {
  const grant = { scope: 'audit', source: 'user', turn: 2 }
  engine(on, undefined, { 'session:A': { at: 1, turns: 5, grant, skills: [], invoked: [], shown: {} } })
  sessions(on)
  expect((await $.tool.check(COMPACT)).decision).toBe('ask')
  await $.prompt.submit({ text: 'go on', origin: { kind: 'composer' } })
  expect((await $.tool.check(COMPACT)).decision).toBe('allow')
})

test('the first prompt binds the session when the classic event never came', { options: { grantCheck: 'trust' } }, async ($, on) => {
  const grant = { scope: 'audit', source: 'user', turn: 0 }
  engine(on, undefined, { 'session:A': { at: 1, turns: 1, grant, skills: [], invoked: [], shown: {} } })
  on('session.id', () => ({ value: 'A' }))
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  await $.prompt.submit({ text: 'go on', origin: { kind: 'composer' } })
  expect((await $.tool.check(COMPACT)).decision).toBe('allow')
})

test('a released grant stays released after a resume', { options: { grantCheck: 'trust' } }, async ($, on) => {
  engine(on)
  const session = sessions(on)
  await $.prompt.submit({ text: 'start', origin: { kind: 'composer' } })
  await $.skill.prompt(SKILL_GRANT)
  await $.tool.call({ tool: 'mcp__smart-compact__release_grant' })
  await switchSession($, session, 'B', 'clear')
  await switchSession($, session, 'A', 'resume')
  expect((await $.tool.check(COMPACT)).decision).toBe('ask')
})

test('saved sessions past the limit are forgotten oldest first', () => {
  expect(overflow({ a: 3, b: 1, c: 2 }, 2)).toEqual(['b'])
  expect(overflow({ a: 3 }, 2)).toEqual([])
})

test("a brief saved under the part's old name, `instructions`, comes back as context", () => {
  const old = { instructions: 'Port A.', turn: 3, keep: ['the ids'] }
  expect(readSnapshot({ brief: old })?.brief).toEqual({ context: 'Port A.', turn: 3, keep: ['the ids'] })
  expect(readBrief({ turn: 3 })).toBeUndefined()
  expect(briefPatch({ instructions: 'Port A.' })).toEqual({ context: 'Port A.' })
  expect(briefPatch({ context: 'Port B.', instructions: 'Port A.' })).toEqual({ context: 'Port B.' })
})

test('a stored snapshot is read defensively', () => {
  expect(readSnapshot('junk')).toBeUndefined()
  expect(readSnapshot({ grant: { nope: 1 }, skills: ['x', 2] })).toEqual({ at: 0, turns: 0, skills: ['x'], invoked: [], shown: {} })
})

const HEADLESS_ERROR =
  'HooksError: smart-compact: $.session.compact: not available in a headless (-p / SDK) session yet: ' +
  'compaction here runs inside a turn (a /compact prompt); catch it and carry on'

test('recognizes the headless refusal and nothing else', () => {
  expect(isHeadlessRefusal(new Error(HEADLESS_ERROR))).toBe(true)
  expect(isHeadlessRefusal(new Error('a turn is running'))).toBe(false)
})

// The fallback, where the window cannot be lowered (here no breakdown is read).
test('where the window cannot be lowered, a headless session compacts through /compact, then resumes',{ options: { grantCheck: 'trust' } }, async ($, on) => {
  const forks = engine(on)
  forks.rules = RULES
  const ran: { command: string; args: string }[] = []
  const submitted: string[] = []
  on('session.id', () => ({ value: 'A' }))
  on('prompt.submit', (_$, e) => (submitted.push(e.text), { text: e.text }))
  on('command.run', (_$, e) => (ran.push({ command: e.command, args: e.args }), {}))
  on('session.compact', () => {
    throw new Error('$.session.compact must not run once the session is known to be headless')
  })
  await $.skill.prompt(SKILL_GRANT)
  await $.prompt.submit({ text: 'run the audit', origin: { kind: 'sdk' } })
  expect((await $.tool.check(COMPACT)).decision).toBe('allow')
  // The instructions go into the conversation beside the call, not into the shown command.
  const call = await $.tool.call({ tool: COMPACT.tool, ...COMPACT.input, resume: 'bundle 4' })
  expect(call.context?.join('')).toContain('Keep the module map.')
  await $.turn.complete(TURN)
  await forks.clock.advance(1000)
  expect(ran).toEqual([{ command: 'compact', args: SHORT_ARGS }])
  // The prompt Claude Code shows stays short; what to resume with is in the note beside it.
  expect(submitted.at(-1)).toBe('Continue after compaction.')
  expect(forks.notes.join('')).toContain('Resume with: bundle 4')
})

// The desktop app's prompts do not come as `sdk`: the session shows it is headless only when
// $.session.compact refuses, after the compact call. Its command still carries the short line.
// (A test hook cannot make $.session.compact reject, so an `sdk` prompt after the call stands in.)
test('a session not yet known to be headless keeps the /compact row short', { options: { grantCheck: 'trust' } }, async ($, on) => {
  const forks = engine(on)
  forks.rules = RULES
  const ran: { command: string; args: string }[] = []
  on('session.id', () => ({ value: 'A' }))
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  on('command.run', (_$, e) => (ran.push({ command: e.command, args: e.args }), {}))
  await $.skill.prompt(SKILL_GRANT)
  await $.prompt.submit({ text: 'run the audit', origin: { kind: 'unclassified' } })
  const call = await $.tool.call({ tool: COMPACT.tool, ...COMPACT.input, resume: 'bundle 4' })
  expect(call.context?.join('')).toContain('Keep the module map.')
  await $.prompt.submit({ text: 'later', origin: { kind: 'sdk' } })
  await $.turn.complete(TURN)
  await forks.clock.advance(1000)
  expect(ran).toEqual([{ command: 'compact', args: SHORT_ARGS }])
})

test('once $.session.compact has worked, the instructions are not written beside the call', { options: { grantCheck: 'trust' } }, async ($, on) => {
  const forks = engine(on)
  const seen: string[] = []
  on('session.id', () => ({ value: 'A' }))
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  on('session.compact', (_$, e) => (seen.push(e.instructions ?? ''), { messages: MESSAGES }))
  await hookRuns($)
  seen.length = 0
  await $.skill.prompt(SKILL_GRANT)
  await $.prompt.submit({ text: 'run the audit', origin: { kind: 'composer' } })
  const first = await $.tool.call({ tool: COMPACT.tool, ...COMPACT.input })
  expect(first.context?.join('') ?? '').toContain('[smart-compact] Instructions for this compaction')
  await $.turn.complete(TURN)
  await forks.clock.advance(1000)
  expect(seen).toHaveLength(1)
  await $.prompt.submit({ text: 'next', origin: { kind: 'composer' } })
  const second = await $.tool.call({ tool: COMPACT.tool, ...COMPACT.input })
  expect(second.context?.join('') ?? '').not.toContain('[smart-compact] Instructions for this compaction')
})

test('a failed queued compaction retries, unless the session is over', () => {
  expect(afterFailure(new Error('$.command.run is not available in this mode: no session is bound in this process'), 0)).toBe('gone')
  expect(afterFailure(new Error('a turn is running'), 0)).toBe('retry')
  expect(afterFailure(new Error('a turn is running'), 5)).toBe('give-up')
})

test('an autocompact toasts only when it carried the brief', async ($, on) => {
  const { toasts } = engine(on)
  on('session.compact', () => ({ messages: MESSAGES }))
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  expect(toasts).toEqual([])
  await $.tool.call({ tool: SET_BRIEF, context: 'Bundle 3 of 7.' })
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  expect(toasts).toEqual(["Auto-compacted with Claude's task brief"])
})

test('the compaction note leaves out what Claude cannot act on', async ($, on) => {
  const { notes } = engine(on)
  on('session.compact', () => ({ messages: MESSAGES }))
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  expect(notes.join('')).toContain('The conversation was just compacted.')
  expect(notes.join('')).not.toContain('CLAUDE.md')
})

test('the window offer waits for an autocompact, then the end of its turn, once', async ($, on) => {
  const forks = engine(on)
  const { clock } = forks
  const offered = answerAsk(on, 'Keep current')
  forks.usage = { context: { breakdown: { rawMaxTokens: 400_000, autocompactSource: 'default' } } }
  on('session.compact', () => ({ messages: MESSAGES }))
  await $.turn.complete(TURN)
  await clock.advance(5000)
  expect(offered).toEqual([])
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  await clock.advance(5000)
  expect(offered).toEqual([])
  await $.turn.complete(TURN)
  await clock.advance(5000)
  expect(offered.length).toBe(1)
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  await $.turn.complete(TURN)
  await clock.advance(5000)
  expect(offered.length).toBe(1)
})

test('a skill grant toasts only when no dialog asked for it', { options: { grantCheck: 'trust' } }, async ($, on) => {
  const { toasts } = engine(on)
  answerAsk(on, 'Allow')
  await $.skill.prompt(ASKING_SKILL)
  expect(toasts).toEqual([])
  await $.tool.call(RELEASE)
  await $.skill.prompt(SKILL_GRANT)
  expect(toasts).toEqual(['Compact permission granted for skill bundle-audit'])
})

const RULES_TEXT = ['## Always keep', '', '- Keep the module map.', ''].join('\n')

// Where an organization manages Claude Code, its security plugin sends session.compact past
// this plugin: the tests below never raise session.compact, as there.
const BREAKDOWN = { isAutoCompactEnabled: true, autoCompactThreshold: 400_000 }

test('a note is told apart by what its instructions say', () => {
  expect(fingerprint({ a: 1 })).toBe(fingerprint({ a: 1 }))
  expect(fingerprint({ a: 1 })).not.toBe(fingerprint({ a: 2 }))
  expect(standingNote('Keep the plan.')).toContain('Nothing to do now')
})

// Answers prompts as the engine would, keeping what each carried beside it.
function prompts(on: On) {
  const beside: string[][] = []
  on('prompt.submit', (_$, e) => (beside.push([...(e.context ?? [])]), { text: e.text }))
  return beside
}

test('a typed /compact carries the instructions where the hook is passed over, and the note follows', { options: { managed: 'on' } }, async ($, on) => {
  const forks = engine(on)
  const beside = prompts(on)
  const ran: string[] = []
  on('command.run', (_$, e) => {
    ran.push(e.args)
    return {}
  })
  await $.tool.call({ tool: SET_BRIEF, context: 'Bundle 3 of 7.' })
  await $.command.run({ command: 'compact', args: 'keep the test plan' })
  expect(ran[0]).toContain('Bundle 3 of 7.')
  expect(ran[0]!.endsWith('keep the test plan')).toBe(true)
  // The compaction shows once it ran: the next prompt carries the note.
  forks.head[''] = SUMMARY + ' of the earlier conversation.'
  await $.prompt.submit({ text: 'next', origin: { kind: 'user' } as PromptOrigin })
  const note = beside[0]!.join('')
  expect(note).toContain('The conversation was just compacted.')
  // The brief went in with the instructions, so the note need not give it back.
  expect(note).not.toContain('may have lost')
  expect(forks.toasts).toEqual([])
})

test('where the hook is passed over, every new brief brings the instructions with its own result', { options: { managed: 'on' } }, async ($, on) => {
  const forks = engine(on)
  const beside = prompts(on)
  const user = { origin: { kind: 'user' } as PromptOrigin }
  forks.usage = { context: { tokens: 20_000, breakdown: BREAKDOWN } }
  // However far off a compaction is: autocompact keeps the exchange that brings it out of the
  // summary, so the copy must already be behind it.
  const saved = await $.tool.call({ tool: SET_BRIEF, context: 'Bundle 3 of 7.' })
  expect(saved.context?.join('')).toContain('Instructions for the next compaction')
  expect(saved.context?.join('')).toContain('Bundle 3 of 7.')
  await $.turn.complete(TURN)
  expect(forks.notes).toEqual([])
  // Unchanged instructions are not written again; a new brief is, with its own result again.
  await $.prompt.submit({ text: 'a', ...user })
  expect(beside.at(-1)).toEqual([])
  const again = await $.tool.call({ tool: SET_BRIEF, context: 'Bundle 3 of 7.' })
  expect(again.context).toBeUndefined()
  const next = await $.tool.call({ tool: SET_BRIEF, context: 'Bundle 4 of 7.' })
  expect(next.context?.join('')).toContain('Bundle 4 of 7.')
  await $.prompt.submit({ text: 'b', ...user })
  expect(beside.at(-1)).toEqual([])
})

test('without a brief, the rules go in once, at the first prompt or tool result', { options: { managed: 'on' } }, async ($, on) => {
  const forks = engine(on)
  const beside = prompts(on)
  forks.rules = RULES_TEXT
  on('tool.call', (_$, e) => (e.tool === 'Read' ? { result: 'file' } : { deny: 'unexpected' }))
  forks.usage = { context: { tokens: 20_000, breakdown: BREAKDOWN } }
  const first = await $.tool.call(READ)
  expect(first.context?.join('')).toContain('Instructions for the next compaction')
  expect(first.context?.join('')).toContain('Keep the module map.')
  expect((await $.tool.call(READ)).context).toBeUndefined()
  await $.prompt.submit({ text: 'a', origin: { kind: 'user' } as PromptOrigin })
  expect(beside.at(-1)).toEqual([])
})

test('after a compaction the plugin did not shape, the note gives the brief back', { options: { managed: 'on' } }, async ($, on) => {
  const forks = engine(on)
  forks.usage = { context: { tokens: 90_000, breakdown: BREAKDOWN } }
  await $.tool.call({ tool: SET_BRIEF, context: 'Bundle 3 of 7; next: bundle 4.' })
  await $.turn.complete(TURN)
  // An autocompact during the next turn shows when that turn ends.
  forks.head[''] = SUMMARY + ' of the earlier conversation.'
  forks.usage = { context: { tokens: 30_000, breakdown: BREAKDOWN } }
  await $.turn.complete(TURN)
  const note = forks.notes.join('')
  expect(note).toContain('The conversation was just compacted.')
  expect(note).toContain('may have lost your task brief')
  expect(note).toContain('Check that the summary has what the brief says to keep')
  expect(note).toContain('Bundle 3 of 7; next: bundle 4.')
  expect(forks.toasts).toEqual(["Compacted · Claude's task brief handed back"])
  await $.turn.complete(TURN)
  expect(forks.notes.length).toBe(1)
})

test('an idle compaction, swapped in when the user returns, is noted beside that prompt', { options: { managed: 'on' } }, async ($, on) => {
  const forks = engine(on)
  const beside = prompts(on)
  on('tool.call', (_$, e) => (e.tool === 'Read' ? { result: 'file' } : { deny: 'unexpected' }))
  await $.tool.call({ tool: SET_BRIEF, context: 'Bundle 3 of 7.' })
  await $.tool.call(READ)
  forks.head[''] = SUMMARY + ' written while you were away.'
  await $.prompt.submit({ text: 'back', origin: { kind: 'user' } as PromptOrigin })
  expect(beside[0]!.join('')).toContain('Bundle 3 of 7.')
  expect(forks.notes).toEqual([])
})

test("a subagent's compaction is noticed within a few of its tool calls", { options: { managed: 'on' } }, async ($, on) => {
  const forks = engine(on)
  on('tool.call', (_$, e) => (e.tool === 'Read' ? { result: 'file' } : { deny: 'unexpected' }))
  forks.head.sub1 = 'Scan module A.'
  await $.tool.call({ tool: SET_BRIEF, context: 'Sub: module A, file 3 of 9.', agentId: 'sub1' })
  await $.tool.call({ ...READ, agentId: 'sub1' })
  forks.head.sub1 = SUMMARY + ' of the subagent so far.'
  const seen: string[] = []
  for (let i = 0; i < 5; i++) seen.push(...((await $.tool.call({ ...READ, agentId: 'sub1' })).context ?? []))
  expect(seen.length).toBe(1)
  expect(seen[0]).toContain('Sub: module A, file 3 of 9.')
})

test('where the hook runs, nothing is written into the conversation', async ($, on) => {
  const forks = engine(on)
  on('session.compact', () => ({ messages: MESSAGES }))
  forks.usage = { context: { tokens: 250_000, breakdown: BREAKDOWN } }
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  const before = forks.notes.length
  forks.head[''] = SUMMARY + '.'
  await $.turn.complete(TURN)
  await $.turn.complete(TURN)
  expect(forks.notes.length).toBe(before)
})

test('only a new summary counts as a compaction', () => {
  expect(replacedHead(undefined, 'a')).toBe(false)
  expect(replacedHead('none', 'none')).toBe(false)
  expect(replacedHead('none', 'a')).toBe(true)
  expect(replacedHead('a', 'a')).toBe(false)
  expect(replacedHead('a', 'b')).toBe(true)
  // The summary slid out of a long view: no compaction.
  expect(replacedHead('a', 'none')).toBe(false)
})

test('reminders changing in the opening message are not taken for a compaction', async ($, on) => {
  const forks = engine(on)
  on('tool.call', (_$, e) => (e.tool === 'Read' ? { result: 'ok' } : { deny: 'unexpected' }))
  await $.tool.call({ tool: SET_BRIEF, context: 'Bundle 3 of 7.' })
  await $.tool.call(READ)
  forks.head[''] = 'Start the work. <system-reminder>New deferred tools are available.</system-reminder>'
  forks.usage = { context: {} }
  await $.turn.complete(TURN)
  forks.head.sub1 = 'Scan module A.'
  await $.tool.call({ ...READ, agentId: 'sub1' })
  forks.head.sub1 = 'Scan module A. <system-reminder>Agent listing changed.</system-reminder>'
  const seen: string[] = []
  for (let i = 0; i < 4; i++) seen.push(...((await $.tool.call({ ...READ, agentId: 'sub1' })).context ?? []))
  expect(forks.notes.join('') + seen.join('')).not.toContain('just compacted')
})

test("the plugin's own compaction does not switch off what makes up for a passed-over hook", { options: { managed: 'on', grantCheck: 'trust' } }, async ($, on) => {
  const forks = engine(on)
  const beside = prompts(on)
  on('session.compact', () => ((forks.head[''] = SUMMARY + ' of the plugin compaction.'), { messages: MESSAGES }))
  await $.skill.prompt(SKILL_GRANT)
  await $.tool.call({ tool: COMPACT.tool, ...COMPACT.input })
  await $.turn.complete(TURN)
  await forks.clock.advance(1000)
  // The plugin's own shows at the next turn's end and needs no note of its own, only a copy of the
  // instructions for the next compaction, which its summary took with it.
  const before = forks.notes.length
  forks.usage = { context: {} }
  await $.turn.complete(TURN)
  const added = forks.notes.slice(before).join('')
  expect(added).not.toContain('just compacted')
  expect(added).toContain('Instructions for the next compaction')
  // An autocompact the security plugin passed by, after the plugin's own compaction.
  forks.head[''] = SUMMARY + ' of an autocompact.'
  forks.usage = { context: {} }
  await $.prompt.submit({ text: 'next', origin: { kind: 'user' } as PromptOrigin })
  expect(beside.at(-1)!.join('')).toContain('may have lost your task brief')
})

test('right after a compaction the instructions go in again, with the brief given back', { options: { managed: 'on' } }, async ($, on) => {
  const forks = engine(on)
  forks.rules = RULES_TEXT
  const beside = prompts(on)
  const user = { origin: { kind: 'user' } as PromptOrigin }
  forks.usage = { context: { tokens: 250_000, breakdown: BREAKDOWN } }
  await $.tool.call({ tool: SET_BRIEF, context: 'Bundle 3 of 7.' })
  await $.turn.complete(TURN)
  await $.prompt.submit({ text: 'a', ...user })
  expect(beside.at(-1)).toEqual([])
  await $.turn.complete(TURN)
  // Compacted: the fill is unknown until the next response.
  forks.head[''] = SUMMARY + '.'
  forks.usage = { context: { breakdown: BREAKDOWN } }
  await $.prompt.submit({ text: 'b', ...user })
  const note = beside.at(-1)!.join('')
  expect(note).toContain('The conversation was just compacted.')
  expect(note).toContain('The brief is given back in the instructions below.')
  expect(note).toContain('Instructions for the next compaction')
  expect(note).toContain('Keep the module map.')
  // The brief once, in the instructions, not repeated in the note above them.
  expect(note.split('Bundle 3 of 7.').length - 1).toBe(1)
  await $.prompt.submit({ text: 'c', ...user })
  expect(beside.at(-1)).toEqual([])
})

test('a typed /compact that shows only at a later check is still noted as typed', { options: { managed: 'on' } }, async ($, on) => {
  const forks = engine(on)
  const beside = prompts(on)
  on('command.run', () => ({}))
  await $.tool.call({ tool: SET_BRIEF, context: 'Bundle 3 of 7.' })
  await $.command.run({ command: 'compact', args: '' })
  await $.prompt.submit({ text: 'a', origin: { kind: 'user' } as PromptOrigin })
  expect(beside.at(-1)).toEqual([])
  forks.head[''] = SUMMARY + '.'
  await $.turn.complete(TURN)
  const note = forks.notes.join('')
  expect(note).toContain('The conversation was just compacted.')
  expect(note).not.toContain('may have lost')
  expect(forks.toasts).toEqual([])
})

test('the whole view is read only when a compaction may have happened', { options: { managed: 'on' } }, async ($, on) => {
  const forks = engine(on)
  prompts(on)
  const user = { origin: { kind: 'user' } as PromptOrigin }
  forks.usage = { context: { tokens: 50_000, breakdown: BREAKDOWN } }
  await $.prompt.submit({ text: 'a', ...user })
  const first = forks.reads
  forks.usage = { context: { tokens: 60_000, breakdown: BREAKDOWN } }
  await $.turn.complete(TURN)
  await $.prompt.submit({ text: 'b', ...user })
  forks.usage = { context: { tokens: 70_000, breakdown: BREAKDOWN } }
  await $.turn.complete(TURN)
  expect(forks.reads).toBe(first)
  forks.usage = { context: { tokens: 20_000, breakdown: BREAKDOWN } }
  await $.turn.complete(TURN)
  expect(forks.reads).toBe(first + 1)
})

const RULES = ['## Always keep', '', '- Keep the module map.', ''].join('\n')

test("a subagent's first tool call carries the rules and its skills, and a compaction brings them back with its brief", { options: { managed: 'on' } }, async ($, on) => {
  const forks = engine(on)
  forks.rules = RULES
  on('tool.call', (_$, e) => (e.tool === 'Read' || e.tool === 'Skill' ? { result: 'ok' } : { deny: 'unexpected' }))
  forks.head.sub1 = 'Scan module A.'
  const first = (await $.tool.call({ tool: 'Skill', skill: 'module-scan', agentId: 'sub1' })).context ?? []
  expect(first.join('')).toContain('Instructions for the next compaction')
  expect(first.join('')).toContain('Keep the module map.')
  await $.tool.call({ tool: SET_BRIEF, context: 'Sub: file 3 of 9.', agentId: 'sub1' })
  expect((await $.tool.call({ ...READ, agentId: 'sub1' })).context).toBeUndefined()
  forks.head.sub1 = SUMMARY + ' of the subagent so far.'
  const after: string[] = []
  for (let i = 0; i < 3; i++) after.push(...((await $.tool.call({ ...READ, agentId: 'sub1' })).context ?? []))
  expect(after.join('')).toContain('Sub: file 3 of 9.')
  expect(after.join('')).toContain('Keep the module map.')
  expect(after.join('')).toContain('module-scan')
  // Main's conversation is left alone.
  expect(forks.notes).toEqual([])
})

test("a subagent's watch starts over once its run ends", { options: { managed: 'on' } }, async ($, on) => {
  const forks = engine(on)
  forks.rules = RULES
  on('tool.call', (_$, e) => (e.tool === 'Read' ?{ result: 'ok' } : { deny: 'unexpected' }))
  forks.head.sub1 = 'Scan module A.'
  expect((await $.tool.call({ ...READ, agentId: 'sub1' })).context?.join('')).toContain('Keep the module map.')
  await $.turn.complete({ ...TURN, agentId: 'sub1' } as never)
  // A teammate's next turn: first call again, so the rules go in again, and no compaction is claimed.
  forks.head.sub1 = 'Next task for the teammate.'
  const again = (await $.tool.call({ ...READ, agentId: 'sub1' })).context ?? []
  expect(again.join('')).toContain('Keep the module map.')
  expect(again.join('')).not.toContain('just compacted')
})

test('where the hook runs, a typed /compact is left as typed and the hook adds the rules once', async ($, on) => {
  const forks = engine(on)
  forks.rules = RULES
  const ran: string[] = []
  let seen = ''
  on('command.run', (_$, e) => (ran.push(e.args), {}))
  on('session.compact', (_$, e) => ((seen = e.instructions ?? ''), { messages: MESSAGES }))
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  await $.command.run({ command: 'compact', args: 'keep the plan' })
  expect(ran).toEqual(['keep the plan'])
  await $.session.compact({ trigger: 'manual', instructions: 'keep the plan', messages: MESSAGES })
  expect(seen.split('Keep the module map.').length - 1).toBe(1)
})

test('a resumed session claims no compaction from its different opening message', async ($, on) => {
  const forks = engine(on)
  const session = sessions(on)
  forks.usage = { context: { tokens: 50_000, breakdown: BREAKDOWN } }
  await $.prompt.submit({ text: 'start', origin: { kind: 'composer' } })
  await $.turn.complete(TURN)
  forks.head[''] = 'The other session, from its start.'
  forks.usage = { context: {} }
  await switchSession($, session, 'B', 'resume')
  await $.turn.complete(TURN)
  expect(forks.notes.join('')).not.toContain('just compacted')
  expect(forks.toasts).toEqual([])
})

test("a subagent whose conversation cannot be read gets the rules once, and no false compaction", { options: { managed: 'on' } }, async ($, on) => {
  const forks = engine(on)
  forks.rules = RULES
  on('tool.call', (_$, e) => (e.tool === 'Read' ? { result: 'ok' } : { deny: 'unexpected' }))
  const seen: string[] = []
  for (let i = 0; i < 7; i++) seen.push(...((await $.tool.call({ ...READ, agentId: 'gone' })).context ?? []))
  expect(seen.length).toBe(1)
  expect(seen[0]).toContain('Keep the module map.')
})

test('the lowered window puts the threshold just under the fill', () => {
  // A threshold 33k under its window, as at 500k and at 100k.
  expect(armWindow(300_000, 500_000, 467_000)).toBe(332_000)
  expect(armWindow(66_000, 500_000, 467_000)).toBe(98_000)
  // Already past the threshold, or nothing to lower.
  expect(armWindow(480_000, 500_000, 467_000)).toBeUndefined()
  expect(armWindow(0, 500_000, 500_000)).toBeUndefined()
})

test('a lowered window lapses at the step after next', () => {
  expect(armLapsed(3, 4)).toBe(false)
  expect(armLapsed(3, 5)).toBe(true)
})

// The plugin's session.compact hook sees an autocompact it did not start: from then on it knows the
// hook runs (a personal setup), and compact lowers the window at once. A test answers the event.
async function hookRuns($: Engine) {
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
}

// A session whose autocompact window follows CLAUDE_CODE_AUTO_COMPACT_WINDOW at once, with a
// threshold 33k under it, as Claude Code 2.1.332 does; `set` keeps every write of the variable.
function windowEnv(forks: ReturnType<typeof engine>, on: On, tokens = 300_000) {
  const env = { value: undefined as string | undefined, set: [] as (string | undefined)[] }
  on('env.set', (_$, e) => ((env.value = e.value), env.set.push(e.value), { value: {} }))
  forks.usage = {
    get context() {
      const window = env.value ? Number(env.value) : 500_000
      return {
        tokens,
        breakdown: { isAutoCompactEnabled: true, rawMaxTokens: window, autoCompactThreshold: window - 33_000 },
      }
    },
  }
  return env
}

test('where the hook is passed over, compact writes its instructions with its own result and lowers the window a step later', { options: { managed: 'on', grantCheck: 'trust' } }, async ($, on) => {
  const forks = engine(on)
  const env = windowEnv(forks, on)
  steps(on)
  await $.skill.prompt(SKILL_GRANT)
  await step($, 0, 40)
  const call = await $.tool.call({ tool: COMPACT.tool, ...COMPACT.input, resume: 'bundle 4' })
  expect(call.result).toContain('after your next step')
  // The instructions ride this result: the compaction comes a request later, with this call summarized.
  expect(call.context?.join('') ?? '').toContain('Instructions for the next compaction')
  expect(env.value).toBeUndefined()
  // The request after the call has had its check: the window goes down for the one after it.
  await step($, 1, 42)
  expect(env.value).toBe('332000')
  // That one carries the summary and the kept messages alone.
  await step($, 2, 4)
  expect(env.value).toBeUndefined()
  expect(forks.toasts).toContain('Compacted inside the turn')
  const next = await $.tool.call(READ)
  expect(next.context?.join('') ?? '').toContain('The conversation was just compacted.')
  expect(next.context?.join('') ?? '').toContain('Continue with: bundle 4')
  // The hook was passed over: the brief comes back. The call was summarized, so nothing says it outranks the summary.
  expect(next.context?.join('') ?? '').toContain('may have lost your task brief')
  expect(next.context?.join('') ?? '').not.toContain('the call and its instructions are right')
  // Nothing is left for the turn's end: no queued compaction, no second note.
  const before = forks.notes.length
  await $.turn.complete(TURN)
  await forks.clock.advance(1000)
  expect(forks.notes.slice(before).join('')).not.toContain('The conversation was just compacted.')
})

test("where the hook runs, the in-turn autocompact carries the compact call's instructions", { options: { grantCheck: 'trust' } }, async ($, on) => {
  const forks = engine(on)
  const env = windowEnv(forks, on)
  const seen: string[] = []
  on('session.compact', (_$, e) => (seen.push(e.instructions ?? ''), { messages: MESSAGES }))
  await hookRuns($)
  await $.skill.prompt(SKILL_GRANT)
  await $.tool.call({ tool: COMPACT.tool, ...COMPACT.input, context: 'Bundle 3 of 7 done.' })
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  expect(seen.at(-1)).toContain('Bundle 3 of 7 done.')
  expect(env.value).toBeUndefined()
  expect(forks.notes.join('')).toContain('The conversation was just compacted.')
  expect(forks.toasts).not.toContain("Auto-compacted with Claude's task brief")
})

const BIG = 'x'.repeat(2000)
const CLEAR = 'mcp__smart-compact__clear_tool_outputs'
const TOOL_MSGS = [
  { role: 'user' as const, text: 'Fix it.', toolUses: [], handle: 'h0' },
  { role: 'assistant' as const, text: '', toolUses: [{ tool_use_id: 'a', tool: 'Read', input: { file_path: 'src/big.ts' } }], handle: 'h1' },
  { role: 'user' as const, text: '', toolUses: [], toolResults: [{ tool_use_id: 'a', text: BIG, isError: false }], handle: 'h2' },
  { role: 'assistant' as const, text: '', toolUses: [{ tool_use_id: 'b', tool: 'Bash', input: { command: 'npm test' } }], handle: 'h3' },
  { role: 'user' as const, text: '', toolUses: [], toolResults: [{ tool_use_id: 'b', text: BIG, isError: false }], handle: 'h4' },
  { role: 'assistant' as const, text: '', toolUses: [{ tool_use_id: 'c', tool: 'Grep', input: { pattern: 'foo' } }], handle: 'h5' },
  { role: 'user' as const, text: '', toolUses: [], toolResults: [{ tool_use_id: 'c', text: BIG, isError: false }], handle: 'h6' },
]

test('clearOutputs stubs all but the most recent long outputs, and only rebuilds the messages it changes', () => {
  const done = clearOutputs(TOOL_MSGS, { keepRecent: 1 })
  expect(done.cleared).toBe(2)
  expect(done.tokens).toBe(1000)
  expect(done.messages[1]).toBe(TOOL_MSGS[1])
  expect(done.messages[6]).toBe(TOOL_MSGS[6])
  expect(done.messages[2]!.handle).toBeUndefined()
  expect(done.messages[2]!.toolResults![0]!.text).toBe(`${CLEARED_HEAD} Read src/big.ts, about 500 tokens. Run it again if you need it.]`)
  expect(done.messages[4]!.toolResults![0]!.text).toContain('Bash npm test')
  expect(clearOutputs(done.messages, { keepRecent: 1 }).cleared).toBe(0)
  expect(clearOutputs(TOOL_MSGS, { keepRecent: 0, tools: ['Bash'] }).cleared).toBe(1)
  const short = TOOL_MSGS.map(m => (m.toolResults ? { ...m, toolResults: m.toolResults.map(r => ({ ...r, text: 'ok' })) } : m))
  expect(clearOutputs(short, { keepRecent: 0 }).cleared).toBe(0)
})

test('clearSpec reads true or { keep_recent, tools }', () => {
  expect(clearSpec(true)).toEqual({ keepRecent: 10 })
  expect(clearSpec({ keep_recent: 3, tools: ['Read'] })).toEqual({ keepRecent: 3, tools: ['Read'] })
  expect(clearSpec({ keep_recent: -1 })).toEqual({ keepRecent: 10 })
  expect(clearSpec(undefined)).toBeUndefined()
  expect(clearSpec(false)).toBeUndefined()
})

test('clear_tool_outputs stubs older outputs inside the turn, with no summary', async ($, on) => {
  const forks = engine(on)
  const env = windowEnv(forks, on)
  forks.messages = TOOL_MSGS
  let summarized = 0
  on('session.compact', () => (summarized++, { messages: MESSAGES }))
  await hookRuns($)
  summarized = 0
  forks.notes.length = 0
  expect((await $.tool.check({ tool: CLEAR, input: { reason: 'reads done' } })).decision).toBe('allow')
  const call = await $.tool.call({ tool: CLEAR, keep_recent: 1, reason: 'reads done' })
  expect(call.result).toContain('Clearing 2 outputs, about 1k tokens before your next request')
  expect(env.value).toBeDefined()
  const out = await $.session.compact({ trigger: 'auto', messages: TOOL_MSGS })
  expect(summarized).toBe(0)
  expect(out.messages![2]!.toolResults![0]!.text).toContain(CLEARED_HEAD)
  expect(out.messages![6]!.toolResults![0]!.text).toBe(BIG)
  expect(env.value).toBeUndefined()
  expect(forks.toasts).toContain('Cleared 2 tool outputs · about 1k tokens')
  expect(forks.notes.join('')).toContain('2 older tool outputs (about 1000 tokens) were cleared')
  expect(forks.notes.join('')).not.toContain('The conversation was just compacted.')
})

test('clear_tool_outputs queued for the turn end reaches the plugin compaction; where the hook does not clear, a summary told to leave them out runs', async ($, on) => {
  const forks = engine(on)
  on('env.set', () => ({ value: {} }))
  // A floor: the window stays where it was, so nothing runs inside the turn.
  forks.usage = { context: { tokens: 60_000, breakdown: { isAutoCompactEnabled: true, rawMaxTokens: 500_000, autoCompactThreshold: 467_000 } } }
  const seen: string[] = []
  on('session.compact', (_$, e) => (seen.push(e.instructions ?? ''), { messages: MESSAGES }))
  await hookRuns($)
  seen.length = 0
  forks.notes.length = 0
  forks.messages = TOOL_MSGS
  const call = await $.tool.call({ tool: CLEAR, keep_recent: 1, reason: 'reads done' })
  expect(call.result).toContain('once this turn ends')
  await $.turn.complete(TURN)
  await forks.clock.advance(1000)
  expect(seen.length).toBe(1)
  expect(seen[0]).toContain('Leave out the raw outputs of every tool call except the 1 most recent')
  // A summary did happen, so Claude gets the note that follows one.
  expect(forks.notes.join('')).toContain('The conversation was just compacted.')
})

test('clear_tool_outputs with nothing worth clearing compacts nothing', async ($, on) => {
  const forks = engine(on)
  forks.messages = TOOL_MSGS
  const call = await $.tool.call({ tool: CLEAR, keep_recent: 5, reason: 'tidy' })
  expect(call.result).toContain('Nothing to clear')
})

test('clear_tool_outputs is refused where the setup is organization-managed', { options: { managed: 'on' } }, async ($, on) => {
  engine(on)
  const call = await $.tool.call({ tool: CLEAR, reason: 'tidy' })
  expect(call.result).toContain('Call compact with `clear` instead')
})

test('managed settings found, with the option off: clearing goes ahead', async ($, on) => {
  const forks = engine(on)
  const env = windowEnv(forks, on)
  on('settings.read', () => ({ value: { permissions: {} } }))
  on('session.compact', () => ({ messages: MESSAGES }))
  await hookRuns($)
  forks.messages = TOOL_MSGS
  const call = await $.tool.call({ tool: CLEAR, keep_recent: 1, reason: 'tidy' })
  expect(call.result).toContain('Clearing 2 outputs')
  expect(env.value).toBeDefined()
})

test('with the option off, clearing is allowed without asking', async ($, on) => {
  engine(on)
  expect((await $.tool.check({ tool: CLEAR, input: { reason: 'tidy' } })).decision).toBe('allow')
})

test("compact with clear stubs the outputs the summarizer reads, and tells it to leave them out", { options: { grantCheck: 'trust' } }, async ($, on) => {
  const forks = engine(on)
  windowEnv(forks, on)
  const seen: { instructions: string; texts: string[] }[] = []
  on('session.compact', (_$, e) => {
    seen.push({ instructions: e.instructions ?? '', texts: e.messages.flatMap(m => (m.toolResults ?? []).map(r => r.text)) })
    return { messages: MESSAGES }
  })
  await hookRuns($)
  seen.length = 0
  await $.skill.prompt(SKILL_GRANT)
  await $.tool.call({ tool: COMPACT.tool, ...COMPACT.input, clear: { keep_recent: 2 } })
  await $.session.compact({ trigger: 'auto', messages: TOOL_MSGS })
  expect(seen.length).toBe(1)
  expect(seen[0]!.texts[0]).toContain(CLEARED_HEAD)
  expect(seen[0]!.texts[1]).toBe(BIG)
  expect(seen[0]!.instructions).toContain('Leave out the raw outputs of every tool call except the 2 most recent')
  expect(forks.notes.join('')).toContain('The conversation was just compacted.')
})

const FILL = 'mcp__smart-compact__context_fill'
const FILL_MSGS = [
  ...TOOL_MSGS,
  { role: 'assistant' as const, text: '', toolUses: [{ tool_use_id: 'd', tool: 'Read', input: { file_path: 'small.ts' } }], handle: 'h7' },
  { role: 'user' as const, text: '', toolUses: [], toolResults: [{ tool_use_id: 'd', text: 'y'.repeat(400), isError: false }], handle: 'h8' },
  { role: 'assistant' as const, text: '', toolUses: [{ tool_use_id: 'e', tool: 'Bash', input: { command: 'make' } }], handle: 'h9' },
  { role: 'user' as const, text: '', toolUses: [], toolResults: [{ tool_use_id: 'e', text: 'z'.repeat(8000), isError: true }], handle: 'h10' },
]
const FILL_BREAKDOWN = {
  isAutoCompactEnabled: true,
  autoCompactThreshold: 167_000,
  rawMaxTokens: 200_000,
  categories: [
    { name: 'System tools', tokens: 15_000, kind: 'used' },
    { name: 'Messages', tokens: 120_000, kind: 'used' },
    { name: 'Free space', tokens: 40_000, kind: 'free' },
    { name: 'Autocompact buffer', tokens: 33_000, kind: 'buffer' },
    { name: 'MCP tools', tokens: 0, kind: 'used' },
  ],
}

test('bigOutputs lists the largest outputs still whole, largest first, with how long ago; errors and stubs left out', () => {
  const outputs = bigOutputs(FILL_MSGS, 3)
  expect(outputs.map(o => o.call)).toEqual(['Read src/big.ts', 'Bash npm test', 'Grep foo'])
  expect(outputs[0]).toEqual({ call: 'Read src/big.ts', tool: 'Read', tokens: 500, ago: 4 })
  expect(bigOutputs(FILL_MSGS).map(o => o.call)).not.toContain('Bash make')
  const cleared = clearOutputs(FILL_MSGS, { keepRecent: 0 }).messages
  expect(bigOutputs(cleared).map(o => o.call)).toEqual(['Read small.ts'])
  expect(bigOutputs(FILL_MSGS, 0)).toEqual([])
})

test('contextFill reads the threshold, what is left, the used categories and what clearing would free', () => {
  const fill = contextFill({ tokens: 142_000, window: 200_000, percent: 71, breakdown: FILL_BREAKDOWN as never }, FILL_MSGS)
  expect(fill.threshold).toBe(167_000)
  expect(fill.left).toBe(25_000)
  expect(fill.categories).toEqual([{ name: 'Messages', tokens: 120_000 }, { name: 'System tools', tokens: 15_000 }])
  expect(fill.clearable).toEqual({ count: 0, tokens: 0 })
  expect(fill.outputs.length).toBe(4)
  const off = contextFill({ tokens: 1000, window: 200_000, breakdown: { ...FILL_BREAKDOWN, isAutoCompactEnabled: false } as never }, [])
  expect(off.threshold).toBeUndefined()
  expect(off.left).toBeUndefined()
  expect(off.percent).toBe(1)
  expect(contextFill({ window: 200_000 }, []).tokens).toBeUndefined()
})

test('fillReport says the fill, the room before autocompact, what fills it and the big outputs', () => {
  const text = fillReport(contextFill({ tokens: 142_000, window: 200_000, percent: 71, breakdown: FILL_BREAKDOWN as never }, FILL_MSGS, 2))
  expect(text).toContain('Context: 142k of 200k tokens (71%).')
  expect(text).toContain('Autocompact runs at about 167k: about 25k tokens left.')
  expect(text).toContain('What fills it: Messages 120k · System tools 15k.')
  expect(text).toContain('- Read src/big.ts: about 500 tokens (4 results ago)')
  expect(text).not.toContain('Read small.ts')
  expect(fillReport(contextFill({ window: 200_000 }, []))).toContain('no response has reported its fill yet')
  expect(fillReport(contextFill({ window: 200_000 }, []))).toContain('Autocompact is off')
  const many = Array.from({ length: 12 }, (_, n) => [
    { role: 'assistant' as const, text: '', toolUses: [{ tool_use_id: `r${n}`, tool: 'Read', input: { file_path: `f${n}.ts` } }] },
    { role: 'user' as const, text: '', toolUses: [], toolResults: [{ tool_use_id: `r${n}`, text: BIG, isError: false }] },
  ]).flat()
  expect(fillReport(contextFill({ tokens: 9000, window: 200_000 }, many))).toContain('clear_tool_outputs with its defaults would clear 2 outputs, about 1k tokens.')
})

test('context_fill reports the main conversation, allowed without asking', async ($, on) => {
  const forks = engine(on)
  forks.usage = { context: { tokens: 142_000, window: 200_000, percent: 71, breakdown: FILL_BREAKDOWN } }
  forks.messages = FILL_MSGS
  expect((await $.tool.check({ tool: FILL, input: {} })).decision).toBe('allow')
  const call = await $.tool.call({ tool: FILL, top: 1 })
  expect(call.result).toContain('Context: 142k of 200k tokens (71%).')
  expect(call.result).toContain('- Read src/big.ts')
  expect(call.result).not.toContain('Bash npm test')
})

test('inLatestView starts at the exchange an in-turn compaction kept, while the engine still shows the rest', () => {
  expect(inLatestView(FILL_MSGS, 7).map(m => m.handle)).toEqual(['h7', 'h8', 'h9', 'h10'])
  expect(inLatestView(FILL_MSGS, undefined)).toBe(FILL_MSGS)
})

test('after an in-turn compaction, context_fill leaves out the outputs the summary replaced, until the turn ends', { options: { grantCheck: 'trust' } }, async ($, on) => {
  const forks = engine(on)
  const env = windowEnv(forks, on)
  steps(on)
  await $.skill.prompt(SKILL_GRANT)
  await step($, 0, 40)
  await $.tool.call({ tool: COMPACT.tool, ...COMPACT.input, resume: 'bundle 4' })
  await step($, 1, 42)
  // The engine shows the messages from before the compaction until the turn is over.
  forks.messages = FILL_MSGS
  expect((await $.tool.call({ tool: FILL })).result).toContain('Read src/big.ts')
  await step($, 2, 4)
  expect(env.value).toBeUndefined()
  const after = (await $.tool.call({ tool: FILL })).result
  expect(after).not.toContain('Read src/big.ts')
  await $.turn.complete(TURN)
  expect((await $.tool.call({ tool: FILL })).result).toContain('Read src/big.ts')
})

test("context_fill in a subagent reports the subagent's own row", async ($, on) => {
  engine(on)
  on('agent.list', () => ({ value: [{ id: 'a1', tokenCount: 40_000, contextWindowSize: 200_000 }] as never }))
  const call = await $.tool.call({ tool: FILL, agentId: 'a1' })
  expect(call.result).toContain('Your context (this subagent): 40k of 200k tokens (20%).')
  expect(call.result).not.toContain('Autocompact is off')
})

test("a lowered window that brought no compaction by the turn's end goes down again for the next turn's first request", { options: { grantCheck: 'trust' } }, async ($, on) => {
  const forks = engine(on)
  const env = windowEnv(forks, on)
  const seen: string[] = []
  const ran: string[] = []
  const submitted: string[] = []
  on('command.run', (_$, e) => (ran.push(e.command), {}))
  on('prompt.submit', (_$, e) => (submitted.push(e.text), { text: e.text }))
  on('session.compact', (_$, e) => (seen.push(e.instructions ?? ''), { messages: MESSAGES }))
  await hookRuns($)
  seen.length = 0
  await $.skill.prompt(SKILL_GRANT)
  const call = await $.tool.call({ tool: COMPACT.tool, ...COMPACT.input })
  expect(call.result).toContain('the plugin starts the next one at once and the compaction runs as it starts.')
  expect(env.value).toBe('332000')
  await $.turn.complete(TURN)
  await forks.clock.advance(1000)
  // Neither the plugin's own compaction nor a /compact: the window stands lowered for the next turn,
  // which the short prompt starts at once, with no resume line too.
  expect(seen).toHaveLength(0)
  expect(ran).toEqual([])
  expect(env.set).toEqual(['332000', undefined, '332000'])
  expect(submitted).toEqual(['Continue after compaction.'])
  // The autocompact before that prompt's first request carries the call's instructions.
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  expect(seen).toHaveLength(1)
  expect(seen[0]).toContain('x')
  expect(env.value).toBeUndefined()
  const notes = forks.notes.join('')
  expect(notes).toContain('The conversation was just compacted.')
  // Nothing to resume: Claude ends that turn, and the user's question still waits.
  expect(notes).toContain('End this turn now with no reply')
  // The call came a turn earlier, so the note does not say it was kept after the summary.
  expect(notes).not.toContain('the call and its instructions are right')
})

test('a compaction carried to the next turn with a resume line submits the short resume prompt', { options: { grantCheck: 'trust' } }, async ($, on) => {
  const forks = engine(on)
  const env = windowEnv(forks, on)
  const ran: string[] = []
  const submitted: string[] = []
  on('command.run', (_$, e) => (ran.push(e.command), {}))
  on('prompt.submit', (_$, e) => (submitted.push(e.text), { text: e.text }))
  on('session.compact', () => ({ messages: MESSAGES }))
  await hookRuns($)
  await $.skill.prompt(SKILL_GRANT)
  const call = await $.tool.call({ tool: COMPACT.tool, ...COMPACT.input, resume: 'bundle 4' })
  expect(call.result).toContain('the work resumes automatically')
  await $.turn.complete(TURN)
  await forks.clock.advance(1000)
  expect(ran).toEqual([])
  expect(env.value).toBe('332000')
  expect(submitted.at(-1)).toBe('Continue after compaction.')
  // That prompt's first request brings the autocompact, and the note gives the resume line.
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  expect(forks.notes.join('')).toContain('Continue with: bundle 4')
})

test('a summary computed ahead while the window stands lowered gets the call\'s instructions', { options: { grantCheck: 'trust' } }, async ($, on) => {
  const forks = engine(on)
  windowEnv(forks, on)
  const seen: string[] = []
  on('session.compact', (_$, e) => (seen.push(e.instructions ?? ''), { messages: MESSAGES }))
  await hookRuns($)
  seen.length = 0
  await $.skill.prompt(SKILL_GRANT)
  await $.tool.call({ tool: COMPACT.tool, ...COMPACT.input, context: 'Bundle 6 done.' })
  await $.turn.complete(TURN)
  await $.session.compact({ trigger: 'precompute', messages: MESSAGES })
  expect(seen.at(-1)).toContain('Bundle 6 done.')
})

test('a carried compaction that does not come at the next turn runs once that turn ends', { options: { grantCheck: 'trust' } }, async ($, on) => {
  const forks = engine(on)
  const env = windowEnv(forks, on)
  const seen: string[] = []
  on('session.compact', (_$, e) => (seen.push(e.instructions ?? ''), { messages: MESSAGES }))
  steps(on)
  await hookRuns($)
  seen.length = 0
  await $.skill.prompt(SKILL_GRANT)
  await step($, 0, 40)
  await $.tool.call({ tool: COMPACT.tool, ...COMPACT.input })
  await $.turn.complete(TURN)
  await forks.clock.advance(1000)
  expect(env.value).toBe('332000')
  // The next turn's requests carry more messages each: no compaction came.
  await step($, 0, 44)
  await step($, 1, 46)
  expect(env.value).toBeUndefined()
  expect((await $.tool.call(READ)).context?.join('') ?? '').toContain('End the turn now.')
  await $.turn.complete(TURN)
  await forks.clock.advance(1000)
  expect(seen).toHaveLength(1)
  expect(env.value).toBeUndefined()
})

test("where the threshold cannot go under the fill, compact queues for the turn's end", { options: { grantCheck: 'trust' } }, async ($, on) => {
  const forks = engine(on)
  const env = { set: [] as (string | undefined)[] }
  on('env.set', (_$, e) => (env.set.push(e.value), { value: {} }))
  // A floor: the window stays where it was whatever the variable says.
  forks.usage = { context: { tokens: 60_000, breakdown: { isAutoCompactEnabled: true, rawMaxTokens: 500_000, autoCompactThreshold: 467_000 } } }
  on('session.compact', () => ({ messages: MESSAGES }))
  await hookRuns($)
  await $.skill.prompt(SKILL_GRANT)
  const call = await $.tool.call({ tool: COMPACT.tool, ...COMPACT.input })
  expect(call.result).toContain('Compaction queued for the end of this turn')
  expect(env.set).toEqual(['92000', undefined])
})

// Raises one main-loop step, as the engine does before each request.
async function step($: Engine, index: number, messageCount: number) {
  const stream = $.turn.step({ turnId: 't', index, model: 'opus', messageCount } as never)
  for await (const _ of stream as AsyncIterable<unknown>);
}

function steps(on: On) {
  on('turn.step', async function* (_$, e) {
    yield { kind: 'stop', stopReason: 'end_turn', usage: null } as never
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null } as never
  })
  on('tool.call', { tool: 'Read' }, () => ({ result: 'file' }))
}

test('a request with fewer messages shows the compaction where nothing else did', { options: { grantCheck: 'trust' } }, async ($, on) => {
  const forks = engine(on)
  const env = windowEnv(forks, on)
  steps(on)
  await $.skill.prompt(SKILL_GRANT)
  await step($, 0, 40)
  await $.tool.call({ tool: COMPACT.tool, ...COMPACT.input })
  await step($, 1, 42)
  expect(env.value).toBe('332000')
  await step($, 2, 3)
  expect(env.value).toBeUndefined()
  expect((await $.tool.call(READ)).context?.join('') ?? '').toContain('The conversation was just compacted.')
})

test('a lowered window lapses at the step after next, and Claude is told it runs as the next turn starts', { options: { managed: 'on', grantCheck: 'trust' } }, async ($, on) => {
  const forks = engine(on)
  const env = windowEnv(forks, on)
  steps(on)
  await $.skill.prompt(SKILL_GRANT)
  await step($, 0, 40)
  await $.tool.call({ tool: COMPACT.tool, ...COMPACT.input })
  await step($, 1, 42)
  await step($, 2, 44)
  expect(env.value).toBe('332000')
  // A tool call of the response to that request: the compaction did not come.
  expect((await $.tool.call(READ)).context?.join('') ?? '').toContain('it runs as the next turn starts instead')
  expect(env.value).toBeUndefined()
})

test('the turn.step backstop alone puts a lowered window back', { options: { grantCheck: 'trust' } }, async ($, on) => {
  const forks = engine(on)
  const env = windowEnv(forks, on)
  steps(on)
  await $.skill.prompt(SKILL_GRANT)
  await step($, 0, 40)
  await $.tool.call({ tool: COMPACT.tool, ...COMPACT.input })
  await step($, 1, 42)
  await step($, 2, 44)
  await step($, 3, 46)
  expect(env.value).toBeUndefined()
})

test('where the hook is passed over and the turn ends before the next step, the next turn\'s first request compacts', { options: { managed: 'on', grantCheck: 'trust' } }, async ($, on) => {
  const forks = engine(on)
  const env = windowEnv(forks, on)
  const ran: string[] = []
  on('command.run', (_$, e) => (ran.push(e.args), {}))
  on('session.compact', (_$, e) => (ran.push(e.instructions ?? ''), { messages: MESSAGES }))
  steps(on)
  await $.skill.prompt(SKILL_GRANT)
  await step($, 0, 40)
  const call = await $.tool.call({ tool: COMPACT.tool, ...COMPACT.input, context: 'Bundle 5 done.' })
  // The instructions ride the call's own result, which the summary reads.
  expect(call.context?.join('') ?? '').toContain('Bundle 5 done.')
  expect(env.value).toBeUndefined()
  await $.turn.complete(TURN)
  await forks.clock.advance(1000)
  // No /compact and no compaction of the plugin's own: the window goes down for the next turn.
  expect(ran).toEqual([])
  expect(env.value).toBe('332000')
  // The note after the compaction would wait for a tool call, so what to do goes in beside the prompt.
  expect(forks.notes.join('')).toContain('End this turn now with no reply')
  // The next turn's first request carries fewer messages than the last turn's: autocompact ran.
  await step($, 0, 5)
  expect(env.value).toBeUndefined()
  expect(forks.toasts).toContain('Compacted inside the turn')
  const next = await $.tool.call(READ)
  expect(next.context?.join('') ?? '').toContain('The conversation was just compacted.')
  expect(next.context?.join('') ?? '').toContain('may have lost your task brief')
})

// Skills after a compaction: Claude loads them again itself; the plugin warns once if it did not.

test('the reload list keeps loaded skills first, then owed, then the brief\'s, each once', () => {
  expect(reloadList(['a', 'b'], ['c', 'a'], ['d', ' b ', ''])).toEqual(['a', 'b', 'c', 'd'])
})

test('the reload ask says which skills the brief named, and nothing when there are none', () => {
  expect(reloadAsk([], [])).toBe('')
  const ask = reloadAsk(['code-standards', 'ci-watch'], ['ci-watch'])
  expect(ask).toContain('code-standards (loaded before it); ci-watch (named in your task brief)')
  expect(ask).toContain('Leave one out only if the work no longer needs it.')
})

// Answers the Skill tool and Read; refuses anything else.
function work(on: On) {
  on('tool.call', (_$, e) => (e.tool === 'Skill' ? { result: 'Launching skill' } : e.tool === 'Read' ? { result: 'file' } : { deny: 'unexpected' }) as never)
}

const skill = (name: string, agentId?: string) => ({ tool: 'Skill', skill: name, ...(agentId ? { agentId } : {}) }) as const

test('after a compaction Claude is asked to load its skills and the brief\'s, and warned once about the ones it left out', async ($, on) => {
  const forks = engine(on)
  work(on)
  on('session.compact', () => ({ messages: MESSAGES }))
  await $.tool.call(skill('code-standards'))
  await $.tool.call(skill('pdf'))
  await $.tool.call({ tool: SET_BRIEF, context: 'Bundle 3 of 7.', skills: ['ci-watch'] })
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  expect(forks.notes.join('')).toContain('Load these skills again with the Skill tool, one call each, before you continue: code-standards, pdf (loaded before it); ci-watch (named in your task brief).')
  await $.tool.call(skill('code-standards'))
  await $.tool.call(skill('ci-watch'))
  const warned = (await $.tool.call(READ)).context?.join('') ?? ''
  expect(warned).toContain('you have not loaded these skills again since the compaction: pdf.')
  expect(forks.toasts).toContain(reloadToast(['pdf'], false))
  expect((await $.tool.call(READ)).context?.join('') ?? '').not.toContain('have not loaded')
  // Left out once, the skill is no longer asked for.
  const before = forks.notes.length
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  const next = forks.notes.slice(before).join('')
  expect(next).toContain('before you continue: code-standards (loaded before it); ci-watch (named in your task brief).')
  expect(next).not.toContain('pdf')
})

test('skills all loaded again bring no warning', async ($, on) => {
  const forks = engine(on)
  work(on)
  on('session.compact', () => ({ messages: MESSAGES }))
  await $.tool.call(skill('code-standards'))
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  await $.tool.call(skill('code-standards'))
  for (let i = 0; i < 4; i++) expect((await $.tool.call(READ)).context?.join('') ?? '').not.toContain('have not loaded')
  expect(forks.toasts.join('')).not.toContain('reload')
})

test('a skill typed as /name counts as loaded again', async ($, on) => {
  const forks = engine(on)
  work(on)
  on('command.run', () => ({ text: '' }))
  on('session.compact', () => ({ messages: MESSAGES }))
  await $.tool.call(skill('code-standards'))
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  await $.command.run({ command: 'code-standards' })
  await $.tool.call(READ)
  expect(forks.toasts.join('')).not.toContain('reload')
})

test('a turn that worked without reloading ends with the warning; one with no tool calls waits', { options: { reloadPatience: 5 } }, async ($, on) => {
  const forks = engine(on)
  work(on)
  on('session.compact', () => ({ messages: MESSAGES }))
  await $.tool.call(skill('code-standards'))
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  await $.turn.complete(TURN)
  expect(forks.notes.join('')).not.toContain('have not loaded')
  await $.tool.call(READ)
  await $.turn.complete(TURN)
  expect(forks.notes.join('')).toContain('you have not loaded these skills again since the compaction: code-standards.')
  expect(forks.toasts).toContain(reloadToast(['code-standards'], false))
})

test("a subagent is asked for its own skills and warned in its own conversation", async ($, on) => {
  const forks = engine(on)
  work(on)
  on('session.compact', () => ({ messages: MESSAGES }))
  await $.tool.call(skill('code-standards'))
  await $.tool.call(skill('module-scan', 'sub1'))
  await $.session.compact({ trigger: 'auto', agentId: 'sub1', messages: MESSAGES })
  expect(forks.notes.join('')).toContain('before you continue: module-scan (loaded before it).')
  const sub = { ...READ, agentId: 'sub1' }
  expect((await $.tool.call(READ)).context?.join('') ?? '').not.toContain('have not loaded')
  expect((await $.tool.call(sub)).context?.join('')).toContain('since the compaction: module-scan.')
  expect(forks.toasts).toContain(reloadToast(['module-scan'], true))
})

test('the brief keeps its skills when a save leaves them out, and an empty list clears them', async ($, on) => {
  engine(on)
  work(on)
  const seen: string[] = []
  on('session.compact', (_$, e) => (seen.push(e.instructions ?? ''), { skip: 'test' }))
  await $.tool.call({ tool: SET_BRIEF, context: 'Step 1.', skills: ['ci-watch'] })
  await $.tool.call({ tool: SET_BRIEF, context: 'Step 2.' })
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  expect(seen[0]).toContain('Skills to load again after a compaction: ci-watch')
  await $.tool.call({ tool: SET_BRIEF, context: 'Step 3.', skills: [] })
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  expect(seen[1]).not.toContain('Skills to load again')
})

test('briefSection lists the skills the brief names', () => {
  expect(briefSection({ context: 'Do X.', turn: 2, skills: ['a', 'b'] }, 2)).toContain('\nSkills to load again after a compaction: a, b')
})

test("only the engine's notices the user has nothing to act on go to the debug log", () => {
  expect(isQuietNotice('reloaded (13 hooks: session.start, tool.check)')).toBe(true)
  expect(isQuietNotice('smart-compact: reloaded (13 hooks: session.start, tool.check)')).toBe(true)
  expect(isQuietNotice('its skill.prompt hook was skipped. "cc-plugin-sec-default" runs first and sent the event on past it.')).toBe(true)
  expect(isQuietNotice('smart-compact: its session.compact hook was skipped. "x" runs first.')).toBe(true)
  // A hook the plugin does not make up for still shows.
  expect(isQuietNotice('its tool.call hook was skipped. "x" runs first.')).toBe(false)
  expect(isQuietNotice('smart-compact: compaction failed: x')).toBe(false)
})

// Case 3: a brief saved in the step that brings an autocompact. Where the hook is passed over, its
// instructions ride that step, which autocompact keeps out of the summary; the plugin puts the
// compaction off by one request instead.
test('a deferral raises the window just past the projected fill', () => {
  expect(deferWindow(470_000, 500_000, 467_000)).toBe(505_000)
  expect(deferWindow(400_000, 500_000, 467_000)).toBeUndefined()
  expect(estimateTokens(3_000)).toBe(1_000)
})

// Two variables by name, a threshold 33k under the window, autocompact off while the other is '1'.
function deferEnv(
  forks: ReturnType<typeof engine>,
  on: On,
  opts: { tokens: number; window: number; source: string; off?: boolean; limit?: number },
) {
  const vars: Record<string, string | undefined> = {}
  const writes: [string, string | undefined][] = []
  on('env.set', (_$, e) => ((vars[e.name] = e.value), writes.push([e.name, e.value]), { value: {} }))
  forks.usage = {
    get context() {
      const set = vars.CLAUDE_CODE_AUTO_COMPACT_WINDOW
      const window = set && opts.source !== 'auto' ? Number(set) : opts.window
      return {
        tokens: opts.tokens,
        // The model's own limit: the window itself where that is its source, else a larger model's.
        window: opts.limit ?? (opts.source === 'auto' ? opts.window : 1_000_000),
        breakdown: {
          isAutoCompactEnabled: opts.off === false || vars.DISABLE_AUTO_COMPACT !== '1',
          rawMaxTokens: window,
          autoCompactThreshold: window - 33_000,
          autocompactSource: opts.source,
        },
      }
    },
  }
  return { vars, writes }
}

// Steps, and a Read whose result is `size` characters long.
function bigRead(on: On, size: number) {
  on('turn.step', async function* (_$, e) {
    yield { kind: 'stop', stopReason: 'end_turn', usage: null } as never
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null } as never
  })
  on('tool.call', { tool: 'Read' }, () => ({ result: 'x'.repeat(size) }))
}

test('where autocompact cannot be switched off, a brief saved in a step that reaches the threshold raises the window for one request', { options: { managed: 'on' } }, async ($, on) => {
  const forks = engine(on)
  const env = deferEnv(forks, on, { tokens: 455_000, window: 500_000, source: 'settings', off: false })
  bigRead(on, 30_000)
  await step($, 0, 40)
  const saved = await $.tool.call({ tool: SET_BRIEF, context: 'Keep the latency table word for word.' })
  expect(saved.context?.join('')).toContain('Keep the latency table word for word.')
  expect(env.vars.CLAUDE_CODE_AUTO_COMPACT_WINDOW).toBeUndefined()
  // The sibling read in the same step carries the conversation past the threshold.
  await $.tool.call(READ)
  expect(Number(env.vars.CLAUDE_CODE_AUTO_COMPACT_WINDOW)).toBeGreaterThan(500_000)
  // The request after the step has had its check: the window goes back.
  await step($, 1, 44)
  expect(env.vars.CLAUDE_CODE_AUTO_COMPACT_WINDOW).toBeUndefined()
  // Switching autocompact off was tried first and put back, as it did not take.
  expect(env.writes).toEqual([
    ['DISABLE_AUTO_COMPACT', '1'],
    ['DISABLE_AUTO_COMPACT', undefined],
    ['CLAUDE_CODE_AUTO_COMPACT_WINDOW', env.writes[2]![1]],
    ['CLAUDE_CODE_AUTO_COMPACT_WINDOW', undefined],
  ])
})

test("where the window is the model's own limit, autocompact is switched off for one request", { options: { managed: 'on' } }, async ($, on) => {
  const forks = engine(on)
  const env = deferEnv(forks, on, { tokens: 158_000, window: 200_000, source: 'auto' })
  bigRead(on, 30_000)
  await step($, 0, 40)
  await $.tool.call(READ)
  // Nothing without a brief in the step.
  expect(env.writes).toEqual([])
  await step($, 1, 44)
  await $.tool.call({ tool: SET_BRIEF, context: 'Keep the batch ids.' })
  await $.tool.call(READ)
  expect(env.vars.DISABLE_AUTO_COMPACT).toBe('1')
  expect(env.vars.CLAUDE_CODE_AUTO_COMPACT_WINDOW).toBeUndefined()
  // A turn that ends first puts it back too.
  await $.turn.complete(TURN)
  expect(env.vars.DISABLE_AUTO_COMPACT).toBeUndefined()
})

test('with no room under the limit nothing is put off, and the note after the compaction says the brief missed it', { options: { managed: 'on' } }, async ($, on) => {
  const forks = engine(on)
  const beside = prompts(on)
  const fill = { tokens: 192_000, window: 200_000, source: 'auto' }
  const env = deferEnv(forks, on, fill)
  bigRead(on, 6_000)
  await step($, 0, 40)
  await $.tool.call({ tool: SET_BRIEF, context: 'Keep the batch ids.' })
  await $.tool.call(READ)
  expect(env.writes).toEqual([])
  // That step's request was compacted: fewer messages, a smaller fill, a new summary.
  await step($, 1, 4)
  fill.tokens = 20_000
  forks.head[''] = SUMMARY + ' written without the new brief.'
  await $.turn.complete(TURN)
  await $.prompt.submit({ text: 'next', origin: { kind: 'user' } as PromptOrigin })
  const note = (beside.at(-1) ?? []).join('') + forks.notes.join('')
  expect(note).toContain('it kept out of the summary')
})

test('a miss whose step brought no compaction is forgotten', { options: { managed: 'on' } }, async ($, on) => {
  const forks = engine(on)
  const beside = prompts(on)
  const fill = { tokens: 192_000, window: 200_000, source: 'auto' }
  deferEnv(forks, on, fill)
  bigRead(on, 6_000)
  await step($, 0, 40)
  await $.tool.call({ tool: SET_BRIEF, context: 'Keep the batch ids.' })
  await $.tool.call(READ)
  await step($, 1, 44)
  await $.turn.complete(TURN)
  // A compaction later on, not in that step's request.
  fill.tokens = 20_000
  forks.head[''] = SUMMARY + ' much later.'
  await $.prompt.submit({ text: 'next', origin: { kind: 'user' } as PromptOrigin })
  const note = (beside.at(-1) ?? []).join('') + forks.notes.join('')
  expect(note).toContain('The conversation was just compacted.')
  expect(note).not.toContain('it kept out of the summary')
})

test('a set window is put off by switching autocompact off first, with no estimate of the step needed', { options: { managed: 'on' } }, async ($, on) => {
  const forks = engine(on)
  const env = deferEnv(forks, on, { tokens: 455_000, window: 500_000, source: 'settings' })
  bigRead(on, 30_000)
  await step($, 0, 40)
  await $.tool.call({ tool: SET_BRIEF, context: 'Keep the latency table word for word.' })
  await $.tool.call(READ)
  expect(env.vars.DISABLE_AUTO_COMPACT).toBe('1')
  expect(env.vars.CLAUDE_CODE_AUTO_COMPACT_WINDOW).toBeUndefined()
  await step($, 1, 44)
  expect(env.vars.DISABLE_AUTO_COMPACT).toBeUndefined()
})

test('a note beside a prompt puts that turn\'s first request off, and its first step puts it back', { options: { managed: 'on' } }, async ($, on) => {
  const forks = engine(on)
  forks.rules = RULES_TEXT
  prompts(on)
  const env = deferEnv(forks, on, { tokens: 120_000, window: 200_000, source: 'auto' })
  bigRead(on, 3_000)
  // The first prompt of a stretch carries the rules.
  await $.prompt.submit({ text: 'start', origin: { kind: 'user' } as PromptOrigin })
  expect(env.vars.DISABLE_AUTO_COMPACT).toBe('1')
  await step($, 0, 41)
  expect(env.vars.DISABLE_AUTO_COMPACT).toBeUndefined()
  // No fresh note at the next prompt: nothing is put off.
  await $.turn.complete(TURN)
  const before = env.writes.length
  await $.prompt.submit({ text: 'again', origin: { kind: 'user' } as PromptOrigin })
  expect(env.writes.length).toBe(before)
})

test('a window set close to the model\'s limit is warned about once', async () => {
  expect(windowWarning(190_000, 157_000, 200_000)).toContain('leaves 43k under')
  expect(windowWarning(190_000, 157_000, 200_000)).toContain('A window of 183k or less')
  expect(windowWarning(160_000, 127_000, 200_000)).toBeUndefined()
})

test('changing the window to one close to the limit warns at the next prompt, once', async ($, on) => {
  const forks = engine(on)
  const fill = { tokens: 20_000, window: 160_000, source: 'settings', limit: 200_000 }
  deferEnv(forks, on, fill)
  prompts(on)
  const user = { origin: { kind: 'user' } as PromptOrigin }
  await $.prompt.submit({ text: 'a', ...user })
  expect(forks.toasts.filter(t => t.includes('autocompact window'))).toEqual([])
  fill.window = 190_000
  await $.prompt.submit({ text: 'b', ...user })
  expect(forks.toasts.filter(t => t.includes('autocompact window')).length).toBe(1)
  await $.prompt.submit({ text: 'c', ...user })
  expect(forks.toasts.filter(t => t.includes('autocompact window')).length).toBe(1)
})

test('a process that finds these instructions in the conversation already writes no copy and puts nothing off', { options: { managed: 'on' } }, async ($, on) => {
  const forks = engine(on)
  forks.rules = RULES_TEXT
  const env = deferEnv(forks, on, { tokens: 120_000, window: 200_000, source: 'auto' })
  bigRead(on, 3_000)
  // As after a headless turn or a resume: the copy an earlier process wrote is in the conversation.
  forks.head[''] = [
    'Earlier turns.',
    '[smart-compact] Instructions for the next compaction of this conversation. ... ',
    'Always keep:\n- Keep the module map.',
    "Claude's instructions for this summary (its task brief, written 3 turns ago). Follow what it says to keep and what to leave out. " +
      'Where the conversation has moved on since, take the facts from the conversation:\nBundle 3 of 7.',
  ].join('\n')
  await step($, 0, 40)
  const saved = await $.tool.call({ tool: SET_BRIEF, context: 'Bundle 3 of 7.' })
  expect(saved.context).toBeUndefined()
  expect(env.writes).toEqual([])
  // A new brief is not in the conversation: it brings its copy, and the deferral.
  const next = await $.tool.call({ tool: SET_BRIEF, context: 'Bundle 4 of 7.' })
  expect(next.context?.join('')).toContain('Bundle 4 of 7.')
  expect(env.vars.DISABLE_AUTO_COMPACT).toBe('1')
})

test('told the setup is organization-managed, the plugin leaves out the hooks that would be passed over', { options: { managed: 'on' } }, async ($, on) => {
  const forks = engine(on)
  const env = windowEnv(forks, on)
  steps(on)
  on('session.compact', () => ({ messages: MESSAGES }))
  // The hook is left out, so the compact call takes the workaround.
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  await $.skill.prompt(SKILL_GRANT)
  await step($, 0, 40)
  const call = await $.tool.call({ tool: COMPACT.tool, ...COMPACT.input })
  expect(call.result).toContain('after your next step')
  expect(env.value).toBeUndefined()
})

test('the organization notice, and the plugin finding its own installed id to set its option', () => {
  expect(ORG_NOTICE).toContain('turned its Organization-managed option on')
  expect(ORG_NOTICE).toContain('turn the option off')
  const list = JSON.stringify([
    { id: 'canva@synced', installPath: 'C:\\Users\\a\\.claude\\plugins\\synced\\canva' },
    { id: 'smart-compact@smart-compact', installPath: 'C:\\Users\\a\\.claude\\plugins\\cache\\smart-compact\\smart-compact\\0.9.0' },
    { id: 'cc-plugin-sec-default@builtin' },
  ])
  expect(ownPluginId(list, 'c:/users/a/.claude/plugins/cache/smart-compact/smart-compact/0.9.0/')).toBe('smart-compact@smart-compact')
  // A copy loaded from a folder of its own is no installed plugin: nothing to set.
  expect(ownPluginId(list, 'C:/Users/a/IdeaProjects/smart-compact')).toBeUndefined()
  expect(ownPluginId('not json', 'x')).toBeUndefined()
})

// A session start, as the engine raises it.
const start = ($: Engine) => $.session.start({ cwd: 'C:\\work\\proj', surface: null, isInteractive: true })

// Managed settings, and what `claude plugin list` and `claude plugin configure` answer; returns
// every argv and stdin run. `installed`: the list holds this copy, at the folder the plugin under
// test runs from, which a first start under another session id reads from the plugin's debug line.
async function managedCli($: Engine, on: On, forks: ReturnType<typeof engine>, session: { id: string }, installed = true, exitCode = 0) {
  const world = { root: undefined as string | undefined, ran: [] as { argv: readonly string[]; stdin?: string }[] }
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('settings.read', () => ({ value: { channelsEnabled: true } }))
  on('process.run', (_$, e) => {
    world.ran.push({ argv: e.argv, stdin: (e.init as { stdin?: string } | undefined)?.stdin })
    const list = world.root === undefined ? [] : [{ id: 'smart-compact@smart-compact', installPath: world.root }]
    return { value: e.argv[2] === 'list' ? { exitCode: 0, stdout: JSON.stringify(list), stderr: '' } : { exitCode, stdout: '', stderr: 'no' } }
  })
  if (!installed) return world.ran
  const id = session.id
  session.id = 'probe'
  await start($)
  world.root = /not an installed plugin \((.+?)\);/.exec(forks.logs.join('\n'))?.[1]
  expect(world.root).toBeDefined()
  session.id = id
  world.ran.length = 0
  return world.ran
}

test('managed settings found with the option off: the plugin turns it on once, says so, and never again', async ($, on) => {
  const forks = engine(on)
  const session = sessions(on)
  const ran = await managedCli($, on, forks, session)
  await start($)
  expect(ran.map(r => r.argv[2])).toEqual(['list', 'configure'])
  expect(ran[1]!.argv).toContain('smart-compact@smart-compact')
  expect(ran[1]!.stdin).toBe('{"managed":"on"}')
  expect(forks.toasts).toEqual([ORG_NOTICE])
  // The user turned it back off: later sessions leave it off, and say nothing.
  session.id = 'B'
  await start($)
  expect(ran).toHaveLength(2)
  expect(forks.toasts).toHaveLength(1)
})

test('without managed settings, nothing is set and nothing is said', async ($, on) => {
  const forks = engine(on)
  sessions(on)
  const ran: unknown[] = []
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('process.run', (_$, e) => (ran.push(e.argv), { value: { exitCode: 0, stdout: '[]', stderr: '' } }))
  await start($)
  expect(ran).toEqual([])
  expect(forks.toasts).toEqual([])
})

test('with the option on already, managed settings change nothing', { options: { managed: 'on' } }, async ($, on) => {
  const forks = engine(on)
  const ran = await managedCli($, on, forks, sessions(on), false)
  await start($)
  expect(ran).toEqual([])
  expect(forks.toasts).toEqual([])
})

test('a failed try to turn the option on is silent, and tried again in the next session only', async ($, on) => {
  const forks = engine(on)
  const session = sessions(on)
  const ran = await managedCli($, on, forks, session, true, 1)
  await start($)
  await start($)
  expect(ran.map(r => r.argv[2])).toEqual(['list', 'configure'])
  expect(forks.toasts).toEqual([])
  session.id = 'B'
  await start($)
  expect(ran).toHaveLength(4)
})

test('a copy loaded from a folder is no installed plugin: its option is left alone', async ($, on) => {
  const forks = engine(on)
  const ran = await managedCli($, on, forks, sessions(on), false)
  await start($)
  expect(ran.map(r => r.argv[2])).toEqual(['list'])
  expect(forks.toasts).toEqual([])
})

test('with the option off, nothing is written into the conversation and a typed /compact is left as typed', async ($, on) => {
  const forks = engine(on)
  forks.rules = RULES
  let typed = ''
  on('command.run', (_$, e) => ((typed = e.args), {}))
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  await $.prompt.submit({ text: 'start', origin: { kind: 'composer' } })
  await $.command.run({ command: 'compact', args: 'keep the plan' })
  await $.turn.complete(TURN)
  expect(typed).toBe('keep the plan')
  expect(forks.notes).toEqual([])
})
