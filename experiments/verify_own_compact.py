#!/usr/bin/env python3
"""The plugin's own compact call mid-turn, where the hook is passed over (this org-managed machine): the
instructions ride the call's result and the window goes down a step later, so the compaction comes a
request after the call and the call (with its instructions) is summarized, not kept out.

  python -I experiments/verify_own_compact.py

One session with the plugin from this repository, 160K window: plant, read a filler log, then one turn
that calls compact and then reads a second log.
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

COMPACT_TOOL = 'mcp__smart-compact__compact'
MARK = 'own-compact probe'
TURN = (f'Call {COMPACT_TOOL} with `instructions` set to exactly "Keep the failed batch ids ({MARK})." and `reason` '
        f'"test". Then, whatever its result says, Read data/archive-04.log in full and tell me in one sentence '
        f'whether it mentions shard warnings.')


def main():
    seed = json.loads((HERE / 'results' / 'decay' / 'seed.json').read_text(encoding='utf-8'))
    work = seed['work']
    os.environ['CLAUDE_CODE_AUTO_COMPACT_WINDOW'] = '160000'
    C.TOOLS.append(COMPACT_TOOL)
    sid = None
    try:
        sid = C.call(C.PLANT, work, C.REPO)['session_id']
        C.call(C.FILL, work, C.REPO, sid)
        C.call(TURN, work, C.REPO, sid)
        ents = R.entries(sid)
        call = next((i for i, e in enumerate(ents) if any(str(b.get('name', '')).endswith('__compact')
                                                          for b in C.tool_uses(e))), None)
        if call is None:
            print('compact was never called')
            return
        result = next((R.text_of(e['message']['content']) for e in ents[call:] if e.get('type') == 'user'
                       and 'Compaction' in R.text_of(e['message']['content'])), '')
        print('compact result:', result[:120].replace('\n', ' '))
        cuts = [c for c in D.boundaries(sid) if c > call]
        if not cuts:
            print('no compaction after the call')
            return
        c = cuts[0]
        meta = ents[c].get('compactMetadata') or {}
        kept = set((meta.get('preservedMessages') or {}).get('uuids', []))
        mids = {e['message'].get('id') for e in ents[call + 1:c] if e.get('type') == 'assistant'} - {ents[call]['message'].get('id')}
        notes = [i for i in range(call, c) if (ents[i].get('attachment') or {}).get('type') == 'hook_additional_context'
                 and MARK in json.dumps(ents[i])]
        print(f"compaction: {meta.get('trigger')}, pre {meta.get('preTokens')}, assistant messages between call and it: {len(mids)}")
        print('compact call kept out of the summary:', ents[call].get('uuid') in kept)
        print('note with its instructions:', ['kept' if ents[i].get('uuid') in kept else 'summarized' for i in notes])
        after = R.render(ents[c:])
        print('handback says the call outranks the summary:', 'the call and its instructions are right' in after)
    finally:
        if sid:
            V.drop_keys([sid])


if __name__ == '__main__':
    main()
