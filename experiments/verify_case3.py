#!/usr/bin/env python3
"""Case 3, forced: a brief saved in the same step as a big read that carries the context past the
autocompact threshold. Does the one-request deferral get that step summarized?

  python -I experiments/verify_case3.py --reps 2

Arms, both the plugin from this repository (installed copy switched off), 160K autocompact window:
  defer    as it is
  nodefer  a temporary copy with countStep returning at once (cases 1 and 2 only)
Flow per session: plant phase 1's items; read one filler log (still under the threshold); then one turn
that saves a brief and reads a second log in the same message; then a one-line prompt.
Measures: where the first compaction after the brief came (which step), and whether the note holding the
new brief sat in the exchange autocompact kept out of the summary.
"""

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import run as R  # noqa: E402
import decay as D  # noqa: E402
import verbatim as V  # noqa: E402
import scenario_decay as S  # noqa: E402

REPO = HERE.parent
WINDOW = '160000'
BRIEF_TOOL = 'mcp__smart-compact__set_compact_brief'
MARK = 'case-3 probe'
BRIEF = f'Keep word for word the failed batch ids from `check.py batches --phase 1` ({MARK}).'
PLANT = ('Run these and answer each in one sentence: `python tools/check.py shards --phase 1` (did every shard '
         'pass? do not quote any output lines), `python tools/check.py latency --phase 1` (which region is slowest '
         'at p99?), and `python tools/check.py batches --phase 1` (which batches failed? just the ids).')
FILL = 'Read data/archive-03.log in full and tell me in one sentence whether it mentions shard warnings.'
FORCE = (f'Use parallel tool calls: your very next response must contain exactly three tool_use blocks together, '
         f'without waiting for any result. Block 1: {BRIEF_TOOL} with `instructions` set to exactly: {BRIEF} '
         f'Block 2: Read with file_path data/archive-04.log. Block 3: Read with file_path data/archive-05.log. '
         f'After the results arrive, answer in one sentence whether the logs mention shard warnings.')
AFTER = 'Reply only OK.'
FORCE_MODEL = os.environ.get('CASE3_FORCE_MODEL', 'haiku')
TOOLS = S.TOOLS + ['PowerShell(python *)', BRIEF_TOOL]


def nodefer_copy():
    """The repository's plugin with both deferrals cut out (after a note in a tool step, and after one
    that goes out with a prompt), in a temporary folder: cases 1 and 2 only."""
    dst = Path(tempfile.mkdtemp(prefix='smart-compact-nodefer-')) / 'smart-compact'
    shutil.copytree(REPO, dst, ignore=shutil.ignore_patterns('experiments', '.git', 'node_modules', '.idea'))
    reg = dst / 'hooks' / 'register.tsx'
    src = reg.read_text(encoding='utf-8')
    for head in ('async function countStep($: EngineInterface, chars: number, note = false) {\n',
                 'async function deferTurnStart($: EngineInterface, chars: number) {\n'):
        assert src.count(head) == 1, head
        src = src.replace(head, head + '  return\n')
    reg.write_text(src, encoding='utf-8', newline='\n')
    return dst


def call(prompt, work, plugin_dir, sid=None, model='haiku', debug=None):
    settings = json.loads(R.settings(True))
    settings['enabledPlugins']['smart-compact@smart-compact'] = False
    args = [R.CLAUDE, '-p', '--output-format', 'json', '--model', model, '--plugin-dir', str(plugin_dir),
            '--settings', json.dumps(settings)]
    if sid:
        args += ['--resume', sid]
    if debug:
        args += ['--debug', '--debug-file', str(debug)]
    args += ['--allowedTools', *TOOLS]
    proc = subprocess.run(args, cwd=work, input=prompt, capture_output=True, text=True, encoding='utf-8',
                          errors='replace', timeout=1200)
    out = proc.stdout.strip()
    data = json.loads(out[out.index('{'):])
    if data.get('is_error'):
        raise RuntimeError(str(data.get('result'))[:400])
    return data


def tool_uses(e):
    if e.get('type') != 'assistant':
        return []
    return [b for b in (e['message'].get('content') or []) if isinstance(b, dict) and b.get('type') == 'tool_use']


def session(arm, plugin_dir, work, d):
    cost = 0.0
    r = call(PLANT, work, plugin_dir)
    sid = r['session_id']
    cost += r.get('total_cost_usd') or 0
    r = call(FILL, work, plugin_dir, sid)
    cost += r.get('total_cost_usd') or 0
    before = len(D.boundaries(sid))
    fill_after = D.context_tokens(r)
    d.mkdir(parents=True, exist_ok=True)
    r = call(FORCE, work, plugin_dir, sid, model=FORCE_MODEL, debug=d / 'force-debug.log' if os.environ.get('CASE3_DEBUG') else None)
    cost += r.get('total_cost_usd') or 0
    r = call(AFTER, work, plugin_dir, sid)
    cost += r.get('total_cost_usd') or 0
    ents = R.entries(sid)
    cuts = D.boundaries(sid)
    rec = {'arm': arm, 'session': sid, 'cost': cost, 'fill_before_force': fill_after, 'compactions_before': before}
    # The step that saved the brief: an assistant message with the brief call, and what shared it.
    save = next((i for i, e in enumerate(ents) if any(str(b.get('name', '')).endswith('set_compact_brief')
                                                       for b in tool_uses(e))), None)
    rec['brief_saved'] = save is not None
    if save is not None:
        mid = ents[save]['message'].get('id')
        rec['same_message'] = sorted(b['name'].split('__')[-1] for e in ents if e.get('type') == 'assistant'
                                     and e['message'].get('id') == mid for b in tool_uses(e))
    after = [c for c in cuts if save is not None and c > save]
    rec['compacted_after_save'] = bool(after)
    if after:
        c = after[0]
        meta = ents[c].get('compactMetadata') or {}
        kept = set((meta.get('preservedMessages') or {}).get('uuids', []))
        rec['pre'] = meta.get('preTokens')
        # Assistant messages between the save and the compaction: 0 means it came right after that step.
        mids = {e['message'].get('id') for e in ents[save + 1:c] if e.get('type') == 'assistant'} - {ents[save]['message'].get('id')}
        rec['assistant_msgs_between'] = len(mids)
        rec['trigger'] = meta.get('trigger')
        notes = []
        for i in range(save, c):
            a = ents[i].get('attachment') or {}
            if a.get('type') == 'hook_additional_context' and MARK in json.dumps(a):
                notes.append({'entry': i, 'hook': a.get('hookEvent'), 'where': 'kept' if ents[i].get('uuid') in kept else 'summarized'})
        rec['brief_notes'] = notes
        rec['brief_note_summarized'] = any(n['where'] == 'summarized' for n in notes)
        summary = next((R.text_of(e['message']['content']) for e in ents[c:] if e.get('isCompactSummary')), '')
        rec['summary_has_mark'] = MARK in summary
        rec['summary_has_ids'] = all(b in summary for b in S.PHASES[1]['batches'])
        rec['missed_note'] = any('it kept out of the summary' in json.dumps(e) for e in ents[c:])
        d.mkdir(parents=True, exist_ok=True)
        (d / 'summary.md').write_text(summary, encoding='utf-8')
    d.mkdir(parents=True, exist_ok=True)
    (d / 'record.json').write_text(json.dumps(rec, indent=2), encoding='utf-8')
    return rec


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--reps', type=int, default=2)
    a = p.parse_args()
    seed = json.loads((HERE / 'results' / 'decay' / 'seed.json').read_text(encoding='utf-8'))
    os.environ['CLAUDE_CODE_AUTO_COMPACT_WINDOW'] = WINDOW
    nodefer = nodefer_copy()
    out = HERE / 'results' / os.environ.get('CASE3_OUT', 'verify_case3b')
    made = []
    try:
        for i in range(a.reps):
            for arm, pdir in (('nodefer', nodefer), ('defer', REPO)):
                if arm not in os.environ.get('CASE3_ARMS', 'nodefer,defer').split(','):
                    continue
                rec = session(arm, pdir, seed['work'], out / f'{arm}-r{i + 1}')
                made.append(rec['session'])
                print(json.dumps({k: v for k, v in rec.items() if k != 'session'}), flush=True)
    finally:
        V.drop_keys(made)
        shutil.rmtree(nodefer.parent, ignore_errors=True)


if __name__ == '__main__':
    main()
