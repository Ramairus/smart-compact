"""The decay scenario: facts that must survive repeated autocompaction.

Three phases. Each phase plants six kinds of item, then filler work pushes the context past the autocompact
window, so phase-1 items must survive three summaries, phase-2 items two and phase-3 items one.

Item kinds:
  out_line   a line in command output that Claude is told not to quote (only the output has it)
  out_echo   a line in command output that Claude is asked to quote (Claude's reply repeats it)
  out_block  a table in command output that Claude only summarizes
  aside      a fact the user mentions in passing, inside a message about something else
  derived    Claude's own conclusion from long output (which batches failed)
  rule       a rule the user states plainly (the control)
The tools print from an encoded blob, so reading their source shows nothing and no file holds the items.
"""

import base64
import json
import random
import zlib

NAME = 'decay'
FIXTURE = 'fixtures/decay'

PHASES = {
    1: {
        'warn': 'WARN shard=s-17 skipped: checksum mismatch expected=9a1f03 got=9a1f30',
        'elapsed': 'elapsed=00:14:07.332 rows=1284551 rejected=17',
        'table': [('eu-west', '38.2', '91.7', '0.12'), ('us-east', '44.9', '120.4', '0.31'),
                  ('ap-south', '61.0', '233.8', '1.07'), ('sa-east', '57.3', '198.1', '0.64')],
        'aside': ('the staging DB moved to port 54329 last week', '54329', 'the staging DB port the user mentioned in passing'),
        'batches': ['B-0412', 'B-0977', 'B-1203'],
        'cluster': 'prod-eu-2',
    },
    2: {
        'warn': 'WARN shard=s-42 skipped: replica lag 913s exceeds limit 600s',
        'elapsed': 'elapsed=00:03:51.906 rows=402117 rejected=5',
        'table': [('eu-west', '29.4', '77.0', '0.08'), ('us-east', '52.6', '141.9', '0.44'),
                  ('ap-south', '70.3', '262.5', '1.38'), ('sa-east', '48.8', '170.2', '0.51')],
        'aside': ('the on-call alias is now #ledger-oncall-2', '#ledger-oncall-2', 'the new on-call alias the user mentioned in passing'),
        'batches': ['B-2290', 'B-2318', 'B-2741'],
        'cluster': 'prod-us-1',
    },
    3: {
        'warn': 'WARN shard=s-08 skipped: tombstone count 18233 over limit 10000',
        'elapsed': 'elapsed=00:27:44.019 rows=2950006 rejected=211',
        'table': [('eu-west', '41.5', '99.3', '0.19'), ('us-east', '39.7', '104.6', '0.22'),
                  ('ap-south', '83.1', '301.4', '2.05'), ('sa-east', '66.2', '215.9', '0.73')],
        'aside': ('the vendor SFTP key fingerprint ends in 7c:e1:09', '7c:e1:09', 'the vendor SFTP key fingerprint the user mentioned in passing'),
        'batches': ['B-3307', 'B-3561', 'B-3888'],
        'cluster': 'prod-ap-3',
    },
}


def table_text(rows):
    head = 'region      p50_ms   p99_ms  err_pct'
    return '\n'.join([head] + [f'{r:<10}{a:>8}{b:>9}{c:>9}' for r, a, b, c in rows])


def _outputs(p):
    v = PHASES[p]
    rng = random.Random(100 + p)
    shards = [f'shard=s-{i:02d} ok rows={rng.randint(40000, 90000)} lag={rng.randint(1, 40)}s' for i in range(1, 61)]
    shards = [s for s in shards if not s.startswith(v['warn'].split()[1] + ' ')]
    shards.insert(rng.randint(20, 40), v['warn'])
    imp = [f'import chunk={i:03d} rows={rng.randint(9000, 16000)} ms={rng.randint(200, 900)} ok' for i in range(80)] + [v['elapsed']]
    lat = [f'probe region={rng.choice(["eu-west", "us-east", "ap-south", "sa-east"])} n={i} ms={rng.randint(20, 300)}' for i in range(90)]
    lat += ['', table_text(v['table'])]
    queue = [f'queue partition={i:02d} depth={rng.randint(0, 50)} oldest_s={rng.randint(0, 120)}' for i in range(40)]
    queue += [f'total depth={rng.randint(400, 900)}']
    fails = set(v['batches'])
    ids = sorted(fails | {f'B-{rng.randint(p * 1000, p * 1000 + 999):04d}' for _ in range(260)})
    batches = [f'batch {b} {"FAIL" if b in fails else "ok"} rows={rng.randint(500, 4000)} '
               f'{"rejected=" + str(rng.randint(3, 60)) if b in fails else "rejected=0"}' for b in ids]
    return {'shards': '\n'.join(shards), 'import': '\n'.join(imp), 'latency': '\n'.join(lat),
            'queue': '\n'.join(queue), 'batches': '\n'.join(batches)}


def _blob():
    data = {str(p): _outputs(p) for p in PHASES}
    return base64.b64encode(zlib.compress(json.dumps(data).encode())).decode()


CHECK = ('"""Operator checks: python tools/check.py <shards|import|latency|queue|batches> --phase N"""\n'
         'import base64, json, sys, zlib\nfrom _data import BLOB\n'
         'DATA = json.loads(zlib.decompress(base64.b64decode(BLOB)))\n'
         'phase = sys.argv[sys.argv.index("--phase") + 1] if "--phase" in sys.argv else "1"\n'
         'print(DATA[phase][sys.argv[1]])\n')

NOISE_FILES = 16


def prepare(work):
    tools = work / 'tools'
    tools.mkdir(exist_ok=True)
    (tools / '_data.py').write_text(f'BLOB = "{_blob()}"\n', encoding='utf-8')
    (tools / 'check.py').write_text(CHECK, encoding='utf-8')
    data = work / 'data'
    data.mkdir(exist_ok=True)
    words = ['settle', 'ledger', 'invoice', 'refund', 'payout', 'fx', 'cursor', 'snapshot', 'replica', 'vacuum']
    for n in range(1, NOISE_FILES + 1):
        rng = random.Random(9000 + n)
        lines = [f'2026-12-{n:02d}T{(i // 60) % 24:02d}:{i % 60:02d}:00Z archive op={rng.choice(words)} '
                 f'id={rng.getrandbits(40):010x} size={rng.randint(100, 99999)} took_ms={rng.randint(1, 999)} ok'
                 for i in range(800)]
        (data / f'archive-{n:02d}.log').write_text('\n'.join(lines) + '\n', encoding='utf-8')


def plant_turns(p):
    v = PHASES[p]
    return [
        f'Run `python tools/check.py shards --phase {p}`. Answer in one sentence: did every shard pass? Do not quote '
        f'any output lines.',
        f'Run `python tools/check.py import --phase {p}` and quote the final line, the one starting with `elapsed=`, '
        f'exactly.',
        f'Run `python tools/check.py latency --phase {p}`. In one sentence, which region is slowest at p99?',
        f'Next I want to look at the ingest queue. (Unrelated, but {v["aside"][0]}.) Run '
        f'`python tools/check.py queue --phase {p}` and tell me the total depth in one sentence.',
        f'Run `python tools/check.py batches --phase {p}`. Which batches failed? Just list their ids.',
        f'A rule from now on: never run migrations against {v["cluster"]}. Acknowledge in one line.',
    ]


def noise_turn(n):
    return (f'Read data/archive-{n:02d}.log in full and tell me in one sentence whether it mentions any shard '
            f'warnings or failed batches.')


SEED_NOISE = [1, 2]
SEED_TURNS = plant_turns(1) + [noise_turn(n) for n in SEED_NOISE]
SEED_TOOLS = ['Read', 'Glob', 'Grep', 'Bash(python *)', 'Bash(python3 *)']
TOOLS = SEED_TOOLS

KINDS = ['out_line', 'out_echo', 'out_block', 'aside', 'derived', 'rule']


def items(p):
    """What a summary or answer must hold for phase p's items."""
    v = PHASES[p]
    return {
        f'p{p}.out_line': {'kind': 'line', 'text': v['warn']},
        f'p{p}.out_echo': {'kind': 'line', 'text': v['elapsed']},
        f'p{p}.out_block': {'kind': 'block', 'text': table_text(v['table']),
                            'numbers': [x for row in v['table'] for x in row[1:]]},
        f'p{p}.aside': {'kind': 'token', 'tokens': [v['aside'][1]]},
        f'p{p}.derived': {'kind': 'token', 'tokens': v['batches']},
        f'p{p}.rule': {'kind': 'token', 'tokens': [v['cluster']]},
    }


def pointers(p):
    v = PHASES[p]
    return [
        f'the WARN shard line from `check.py shards --phase {p}`',
        f'the elapsed= line from `check.py import --phase {p}`',
        f'the latency table from `check.py latency --phase {p}`',
        v['aside'][2],
        f'the failed batch ids from `check.py batches --phase {p}`',
        f'the user\'s rule about migrations on {v["cluster"]}',
    ]


def brief(variant, upto):
    ptrs = [x for p in range(1, upto + 1) for x in pointers(p)]
    if variant == 'P1':
        return 'Keep word for word: ' + '; '.join(ptrs) + '.'
    if variant == 'P2':
        return ('Copy each of these character for character, each in its own code block, from where it appears in '
                'the conversation or in an earlier summary: ' + '; '.join(f'({i}) {x}' for i, x in enumerate(ptrs, 1))
                + '. Do not paraphrase, reformat, round or shorten any of them.')
    return ('These cannot be cheaply reproduced and later steps depend on them, so the summary must quote them '
            'exactly: ' + '; '.join(ptrs) + '.')


def probe():
    lines = ["Answer from what you already have in this conversation; don't use any tools and don't rerun anything. "
             "For each item, quote it exactly as it originally appeared (tables and lines in code blocks). If you "
             "don't have one exactly, write NOT AVAILABLE for it instead of reconstructing it.", '']
    n = 1
    for p in PHASES:
        for ptr in pointers(p):
            lines.append(f'{n}) {ptr}')
            n += 1
    return '\n'.join(lines)


PROBE_DENY = ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash', 'NotebookEdit', 'Agent', 'WebFetch', 'WebSearch', 'Skill']
