#!/usr/bin/env python3
"""Headless turns each run in a new process. With notes deduplicated against the conversation, a turn
that finds the instructions already there writes no copy and defers nothing, so a short turn with no
tool calls still compacts at its start instead of being put off every time.

  python -I experiments/verify_headless.py

One session with the plugin from this repository: plant, save a brief and read a filler log under a 160K
window (no compaction), then "Reply only OK." under a 100K window, which starts over the threshold.
"""

import json
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import run as R  # noqa: E402
import decay as D  # noqa: E402
import verbatim as V  # noqa: E402
import verify_case3 as C  # noqa: E402
import verify_prompt as P  # noqa: E402

STANDING = '[smart-compact] Instructions for the next compaction'


def notes_in(ents, lo, hi):
    return [i for i in range(lo, hi) if (ents[i].get('attachment') or {}).get('type') == 'hook_additional_context'
            and STANDING in json.dumps(ents[i])]


def main():
    seed = json.loads((HERE / 'results' / 'decay' / 'seed.json').read_text(encoding='utf-8'))
    work = seed['work']
    sid = None
    try:
        os.environ['CLAUDE_CODE_AUTO_COMPACT_WINDOW'] = '160000'
        sid = C.call(C.PLANT, work, C.REPO)['session_id']
        C.call(P.SAVE, work, C.REPO, sid)
        C.call(C.FILL, work, C.REPO, sid)
        before = len(R.entries(sid))
        print('notes so far:', len(notes_in(R.entries(sid), 0, before)), '| compactions:', len(D.boundaries(sid)))
        os.environ['CLAUDE_CODE_AUTO_COMPACT_WINDOW'] = '100000'
        C.call('Reply only OK.', work, C.REPO, sid)
        ents = R.entries(sid)
        cuts = D.boundaries(sid)
        print('notes written by the last turn:', len(notes_in(ents, before, len(ents))), '| compactions:', len(cuts))
        if cuts:
            c = cuts[-1]
            meta = ents[c].get('compactMetadata') or {}
            kept = set((meta.get('preservedMessages') or {}).get('uuids', []))
            assistants = sum(1 for e in ents[before:c] if e.get('type') == 'assistant')
            where = 'turn start' if assistants == 0 else f'after {assistants} assistant entries'
            prior = notes_in(ents, 0, c)
            print(f"compacted at {where} (pre {meta.get('preTokens')}); notes before it: {len(prior)}, "
                  f"kept out of the summary: {sum(1 for i in prior if ents[i].get('uuid') in kept)}")
            summary = next((R.text_of(e['message']['content']) for e in ents[c:] if e.get('isCompactSummary')), '')
            print('summary keeps the brief mark:', C.MARK in summary)
    finally:
        if sid:
            V.drop_keys([sid])


if __name__ == '__main__':
    main()
