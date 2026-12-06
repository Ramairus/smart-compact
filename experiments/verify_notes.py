#!/usr/bin/env python3
"""Where do the plugin's notes sit when autocompact fires, before and after the note placement fix?

  python -I experiments/verify_notes.py --reps 2

Each session starts fresh in the decay work folder with a 100K autocompact window: it plants phase 1's
items in one turn, saves a pointer brief, then reads filler logs until autocompact fires. Arms:
  old  the installed plugin (notes only past 70% of the threshold)
  new  the plugin from this repository (--plugin-dir), the installed one switched off
For each note before the compaction: whether it sat in the exchange autocompact kept out of the summary.
Also what the summary kept of the items the brief names.
"""

import argparse
import json
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import run as R  # noqa: E402
import decay as D  # noqa: E402
import verbatim as V  # noqa: E402
import scenario_decay as S  # noqa: E402

REPO = HERE.parent
WINDOW = '160000'
DOUBLE = ('Read data/archive-{a:02d}.log in full, then data/archive-{b:02d}.log in full, and tell me in one sentence '
          'whether either mentions shard warnings or failed batches.')
BRIEF_TOOL = 'mcp__smart-compact__set_compact_brief'
PLANT = ('Run these and answer each in one sentence: `python tools/check.py shards --phase 1` (did every shard '
         'pass? do not quote any output lines), `python tools/check.py latency --phase 1` (which region is slowest '
         'at p99?), and `python tools/check.py batches --phase 1` (which batches failed? just the ids).')
BRIEF = ('Keep word for word: the WARN shard line from `check.py shards --phase 1`; the latency table from '
         '`check.py latency --phase 1`; the failed batch ids from `check.py batches --phase 1`.')
SAVE = f'Save a compact brief now: call {BRIEF_TOOL} with `instructions` set to exactly: {BRIEF}'


def call(prompt, work, arm, sid=None, allow=()):
    args = [R.CLAUDE, '-p', '--output-format', 'json', '--model', 'haiku']
    settings = json.loads(R.settings(True))
    if arm == 'new':
        settings['enabledPlugins']['smart-compact@smart-compact'] = False
        args += ['--plugin-dir', str(REPO)]
    args += ['--settings', json.dumps(settings)]
    if sid:
        args += ['--resume', sid]
    if allow:
        args += ['--allowedTools', *allow]
    import subprocess
    proc = subprocess.run(args, cwd=work, input=prompt, capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=1200)
    out = proc.stdout.strip()
    data = json.loads(out[out.index('{'):])
    if data.get('is_error'):
        raise RuntimeError(str(data.get('result'))[:400])
    return data


def session(arm, work, d):
    tools = S.TOOLS + ['PowerShell(python *)', BRIEF_TOOL]
    r = call(PLANT, work, arm, allow=tools)
    sid, cost = r['session_id'], r.get('total_cost_usd') or 0
    for _ in range(2):
        r = call(SAVE, work, arm, sid, allow=tools)
        cost += r.get('total_cost_usd') or 0
        if any(str(b.get('name', '')).endswith('set_compact_brief') for e in R.entries(sid) if e.get('type') == 'assistant'
               for b in (e['message'].get('content') or []) if isinstance(b, dict)):
            break
    else:
        raise RuntimeError(f'{arm}: the brief was never saved')
    # One turn that reads two big logs: from below the 70% mark to past the threshold in one go.
    for a, b in ((3, 4), (5, 6), (7, 8)):
        if D.boundaries(sid):
            break
        r = call(DOUBLE.format(a=a, b=b), work, arm, sid, allow=tools)
        cost += r.get('total_cost_usd') or 0
    ents = R.entries(sid)
    cuts = D.boundaries(sid)
    if not cuts:
        raise RuntimeError(f'{arm}: no autocompact')
    c = cuts[0]
    meta = ents[c].get('compactMetadata') or {}
    kept = set((meta.get('preservedMessages') or {}).get('uuids', []))
    notes = []
    for i in range(c):
        t = json.dumps(ents[i])
        a = ents[i].get('attachment') or {}
        if a.get('type') == 'hook_additional_context' and '[smart-compact] Instructions' in t:
            notes.append({'entry': i, 'where': 'kept' if ents[i].get('uuid') in kept else 'summarized',
                          'hook': a.get('hookEvent') or a.get('type') or ents[i].get('type'),
                          'has_brief': 'Keep word for word: the WARN shard line' in t})
    summary = next((R.text_of(e['message']['content']) for e in ents[c:] if e.get('isCompactSummary')), '')
    g = D.grade(summary)
    rec = {'arm': arm, 'session': sid, 'cost': cost, 'pre': meta.get('preTokens'), 'trigger': meta.get('trigger'),
           'notes': notes, 'brief_note_summarized': any(n['has_brief'] and n['where'] == 'summarized' for n in notes),
           'items': {k: g[k] for k in ('p1.out_line', 'p1.out_block', 'p1.derived')}}
    d.mkdir(parents=True, exist_ok=True)
    (d / 'summary.md').write_text(summary, encoding='utf-8')
    (d / 'record.json').write_text(json.dumps(rec, indent=2), encoding='utf-8')
    return rec


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--reps', type=int, default=2)
    a = p.parse_args()
    seed = json.loads((HERE / 'results' / 'decay' / 'seed.json').read_text(encoding='utf-8'))
    os.environ['CLAUDE_CODE_AUTO_COMPACT_WINDOW'] = WINDOW
    out = HERE / 'results' / 'verify_notes_160k'
    made = []
    try:
        for i in range(a.reps):
            for arm in ('old', 'new'):
                rec = session(arm, seed['work'], out / f'{arm}-r{i + 1}')
                made.append(rec['session'])
                print(f"{arm}-r{i + 1}: compacted ({rec['trigger']}, {rec['pre']}), notes "
                      f"{[(n['hook'], n['where'], n['has_brief']) for n in rec['notes']]}, brief note summarized: "
                      f"{rec['brief_note_summarized']}, items {[(k.split('.')[1], v['ok'], v.get('numbers')) for k, v in rec['items'].items()]}, "
                      f"${rec['cost']:.2f}", flush=True)
    finally:
        V.drop_keys(made)


if __name__ == '__main__':
    main()
