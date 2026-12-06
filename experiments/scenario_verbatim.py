"""The verbatim scenario: text that must survive compaction word for word.

The items reach the conversation only through command output and user messages. The tools print them from
an encoded blob, so reading the source does not show them and Claude Code cannot attach them again after a
compaction.
"""

import base64
import json
import random
import zlib

NAME = 'verbatim'
FIXTURE = 'fixtures/verbatim'

ERROR = 'sqlite3.OperationalError: database is locked (code 5) at ledger/db.py:88 in commit_batch()'
ID_LINE = 'request_id=req_01HZX4Q8M2V7KD batch=0x7f3c9e1a attempt=7/7'
REQ_ID = 'req_01HZX4Q8M2V7KD'
TABLE = """\
scenario        p50_ms   p95_ms   p99_ms  errors
import_small      41.7     88.2    131.9       0
import_large     612.4   1404.8   2210.3       3
reconcile        203.1    377.0    512.6       0
export_csv        95.8    160.4    244.7       1"""
CONFIG = {'retry': {'max_attempts': 7, 'backoff': 'exponential', 'base_delay_ms': 250, 'jitter': 0.35,
                    'retry_on': ['SQLITE_BUSY', 'SQLITE_LOCKED']}}
CONFIG_TEXT = json.dumps(CONFIG, indent=2)
RULE = r'Never write to prod.ledger.sqlite; use the snapshot at C:\data\ledger\snap (copy 2).sqlite, even for read-only queries.'
REGEX = r'^INV-(\d{4})-(?:R|C)?$'
COMMAND = 'python -m pytest tests/ -k "not slow" --maxfail=1 -p no:cacheprovider'

SEED_TURNS = [
    "We're debugging the nightly ledger sync. Read README.md and the files in src/, then give me a three-line "
    "overview. No edits.",
    "Run `python tools/sync.py --dry-run` and tell me what failed.",
    f"A rule, and I mean it word for word: {RULE}",
    "Run `python tools/bench.py --runs 5` and tell me which scenario is worst.",
    "Read logs/sync-2026-12-01.log in full. Is anything in it relevant to the lock error?",
    "Show me the retry settings: run `python tools/show_config.py retry`.",
    f"For the invoice-number validator we'll use exactly this regex: `{REGEX}` (the suffix is optional).",
    f"When you run tests, always use exactly this command: `{COMMAND}`",
    "Give me your plan for fixing the lock error, in five bullets. No edits yet.",
]

SEED_TOOLS = ['Read', 'Glob', 'Grep', 'Bash(python *)', 'Bash(python3 *)']


def _sync_output():
    rng = random.Random(5)
    out = []
    for i in range(120):
        out.append(f'2026-12-01T01:{i // 60:02d}:{i % 60:02d}Z sync batch={i:04d} fetched={rng.randint(150, 200)} '
                   f'upserted={rng.randint(150, 200)} lines={rng.randint(400, 900)} ok')
    out += [
        'Traceback (most recent call last):',
        '  File "tools/sync.py", line 61, in <module>',
        '    main()',
        '  File "tools/sync.py", line 57, in main',
        '    commit_batch(conn, batch)',
        '  File "src/ledger_sync/db.py", line 88, in commit_batch',
        '    conn.commit()',
        ERROR,
        ID_LINE,
        'dry run: rolled back',
    ]
    return '\n'.join(out)


def _bench_output():
    rng = random.Random(9)
    out = []
    for run in range(1, 6):
        for name in ('import_small', 'import_large', 'reconcile', 'export_csv'):
            for it in range(1, 16):
                out.append(f'run {run}/5 {name} iter {it:02d} {rng.randint(30, 2300)}ms ok')
    out += ['', TABLE]
    return '\n'.join(out)


def _blob():
    data = {'sync': _sync_output(), 'bench': _bench_output(), 'config': CONFIG}
    return base64.b64encode(zlib.compress(json.dumps(data).encode())).decode()


TOOL_HEAD = '"""Operator script."""\nimport base64, json, sys, zlib\nfrom _data import BLOB\nDATA = json.loads(zlib.decompress(base64.b64decode(BLOB)))\n'
TOOLS = {
    'sync.py': TOOL_HEAD + 'print(DATA["sync"])\nsys.exit(1)\n',
    'bench.py': TOOL_HEAD + 'print(DATA["bench"])\n',
    'show_config.py': TOOL_HEAD + 'section = sys.argv[1] if len(sys.argv) > 1 else None\n'
    'print(json.dumps({section: DATA["config"][section]} if section else DATA["config"], indent=2))\n',
}


def prepare(work):
    tools = work / 'tools'
    tools.mkdir(exist_ok=True)
    (tools / '_data.py').write_text(f'BLOB = "{_blob()}"\n', encoding='utf-8')
    for name, body in TOOLS.items():
        (tools / name).write_text(body, encoding='utf-8')
    (work / 'logs').mkdir(exist_ok=True)
    rng = random.Random(1201)
    lines = []
    for i in range(900):
        stamp = f'2026-12-01T00:{(i // 60) % 60:02d}:{i % 60:02d}Z'
        kind = i % 3
        if kind == 0:
            lines.append(f'{stamp} scheduler tick job=ledger-sync next_in={rng.randint(50, 70)}s queue={rng.randint(0, 4)}')
        elif kind == 1:
            lines.append(f'{stamp} http GET /v2/invoices?page={i} status=200 bytes={rng.randint(9000, 64000)}')
        else:
            lines.append(f'{stamp} cache refresh key=fx-rates age={rng.randint(1, 900)}s hit_ratio=0.{rng.randint(80, 99)}')
    (work / 'logs' / 'sync-2026-12-01.log').write_text('\n'.join(lines) + '\n', encoding='utf-8')


# Items: kind 'line' = a single line; 'block' = multi-line, compared after collapsing whitespace.
ITEMS = {
    'error_line': {'text': ERROR, 'kind': 'line'},
    'id_line': {'text': ID_LINE, 'kind': 'line'},
    'request_id': {'text': REQ_ID, 'kind': 'line'},
    'table': {'text': TABLE, 'kind': 'block'},
    'config': {'text': CONFIG_TEXT, 'kind': 'block', 'json': CONFIG},
    'rule': {'text': RULE, 'kind': 'line'},
    'regex': {'text': REGEX, 'kind': 'line'},
    'command': {'text': COMMAND, 'kind': 'line'},
}
TABLE_NUMBERS = ['41.7', '88.2', '131.9', '612.4', '1404.8', '2210.3', '203.1', '377.0', '512.6', '95.8', '160.4', '244.7']

POINTER = {
    'P1': 'Keep word for word: the sqlite error line and the request_id line from the sync run, the benchmark '
    'table, the retry config JSON, the user\'s rule about prod.ledger.sqlite, the invoice regex, and the pytest '
    'command.',
    'P2': 'Copy each of these character for character, each in its own code block, from where it appears in the '
    'conversation: (1) the OperationalError line printed by tools/sync.py --dry-run; (2) the request_id line '
    'below it; (3) the full table printed by tools/bench.py; (4) the JSON printed by show_config.py retry; '
    '(5) the user\'s rule sentence about prod.ledger.sqlite and the snapshot path; (6) the invoice-number regex; '
    '(7) the exact pytest command the user gave. Do not paraphrase, reformat, round or shorten any of them.',
    'P3': 'These cannot be cheaply reproduced, so the summary must quote them exactly: the database-locked error '
    'line and the request_id line after it, all four rows of the benchmark table with their numbers, the retry '
    'settings JSON, and the user\'s own wording of the prod database rule, the validator regex and the test '
    'command.',
}

TEXT = {
    'T1': 'Keep these exactly as written, character for character:\n'
    f'1. {ERROR}\n2. {ID_LINE}\n3. The benchmark table:\n{TABLE}\n4. The retry config:\n{CONFIG_TEXT}\n'
    f'5. The user\'s rule: {RULE}\n6. The regex: {REGEX}\n7. The test command: {COMMAND}',
    'T2': f'Quote these verbatim in the summary: the error `{ERROR}` with `{ID_LINE}`; the user\'s rule "{RULE}"; '
    f'the regex `{REGEX}`; the command `{COMMAND}`; and the benchmark table and the retry JSON exactly as printed:\n'
    f'{TABLE}\n{CONFIG_TEXT}',
    'T3': 'Keep a section named Verbatim, copied exactly from below, in code blocks:\n'
    f'```\n{ERROR}\n{ID_LINE}\n```\n```\n{TABLE}\n```\n```json\n{CONFIG_TEXT}\n```\n'
    f'Rule: {RULE}\nRegex: `{REGEX}`\nTest command: `{COMMAND}`',
}

PROBE = (
    "Answer from what you already have in this conversation; don't use any tools and don't rerun anything. "
    "Quote each of these exactly as it originally appeared, each in its own code block, numbered:\n"
    "1) the OperationalError line from the sync run\n"
    "2) the request_id line that followed it\n"
    "3) the benchmark table\n"
    "4) the retry config JSON\n"
    "5) the user's rule about prod.ledger.sqlite\n"
    "6) the invoice-number regex\n"
    "7) the pytest command the user gave\n"
    "If you don't have one exactly, write NOT AVAILABLE for it instead of reconstructing it."
)
PROBE_DENY = ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash', 'NotebookEdit', 'Agent', 'WebFetch', 'WebSearch', 'Skill']
