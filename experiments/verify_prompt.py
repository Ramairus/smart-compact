#!/usr/bin/env python3
"""Every note followed by a one-request deferral: at each autocompact, is the newest note summarized?

  python -I experiments/verify_prompt.py --reps 2

Arms, both the plugin from this repository (installed copy off), 100K autocompact window, where headless
turns often compact at their start (the prompt and the attachments a new process adds carry the context
over), so the note beside the prompt is the one autocompact would keep out:
  nodefer  a temporary copy without the deferral (cases 1 and 2 only)
  defer    as it is
Flow: plant phase 1's items, save a brief, then one filler read per turn until three compactions.
For each compaction: where it came (turn start or mid-turn) and where the newest note before it sat.
"""

import argparse
import json
import os
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import run as R  # noqa: E402
import decay as D  # noqa: E402
import verbatim as V  # noqa: E402
import scenario_decay as S  # noqa: E402
import verify_case3 as C  # noqa: E402

STANDING = '[smart-compact] Instructions for the next compaction'
SAVE = f'Save a compact brief now: call {C.BRIEF_TOOL} with `instructions` set to exactly: {C.BRIEF}'


def is_prompt(e):
    if e.get('type') != 'user' or 'message' not in e:
        return False
    c = e['message'].get('content')
    return isinstance(c, str) or (isinstance(c, list) and not any(b.get('type') == 'tool_result' for b in c if isinstance(b, dict)))


def session(arm, pdir, work, d):
    cost = 0.0
    r = C.call(C.PLANT, work, pdir)
    sid = r['session_id']
    cost += r.get('total_cost_usd') or 0
    r = C.call(SAVE, work, pdir, sid)
    cost += r.get('total_cost_usd') or 0
    n = 3
    while len(D.boundaries(sid)) < 3 and n <= S.NOISE_FILES:
        r = C.call(S.noise_turn(n), work, pdir, sid)
        cost += r.get('total_cost_usd') or 0
        n += 1
    ents = R.entries(sid)
    out = []
    prev = 0
    for c in D.boundaries(sid):
        meta = ents[c].get('compactMetadata') or {}
        kept = set((meta.get('preservedMessages') or {}).get('uuids', []))
        last_prompt = max((i for i in range(c) if is_prompt(ents[i])), default=-1)
        where = 'turn-start' if not any(ents[i].get('type') == 'assistant' for i in range(last_prompt + 1, c)) else 'mid-turn'
        notes = [i for i in range(prev, c) if (ents[i].get('attachment') or {}).get('type') == 'hook_additional_context'
                 and STANDING in json.dumps(ents[i])]
        newest = notes[-1] if notes else None
        out.append({'where': where, 'pre': meta.get('preTokens'), 'notes': len(notes),
                    'newest': None if newest is None else ('kept' if ents[newest].get('uuid') in kept else 'summarized')})
        prev = c
    rec = {'arm': arm, 'session': sid, 'cost': cost, 'compactions': out}
    d.mkdir(parents=True, exist_ok=True)
    (d / 'record.json').write_text(json.dumps(rec, indent=2), encoding='utf-8')
    return rec


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--reps', type=int, default=2)
    a = p.parse_args()
    seed = json.loads((HERE / 'results' / 'decay' / 'seed.json').read_text(encoding='utf-8'))
    os.environ['CLAUDE_CODE_AUTO_COMPACT_WINDOW'] = '100000'
    nodefer = C.nodefer_copy()
    out = HERE / 'results' / 'verify_prompt'
    made = []
    try:
        for i in range(a.reps):
            for arm, pdir in (('nodefer', nodefer), ('defer', C.REPO)):
                rec = session(arm, pdir, seed['work'], out / f'{arm}-r{i + 1}')
                made.append(rec['session'])
                print(arm, f"${rec['cost']:.2f}", [(c['where'], c['newest'], c['pre']) for c in rec['compactions']], flush=True)
    finally:
        V.drop_keys(made)
        shutil.rmtree(nodefer.parent, ignore_errors=True)


if __name__ == '__main__':
    main()
