"""The keep/drop scenario: can a brief make a compaction keep what it would lose, and drop what it would keep?

A debugging session on a settlement reconciler. Keep targets are things a summary tends to lose: a buried
aside in a long doc, a list of 14 test ids, a schema dump, an exact config line. Drop targets are things a
summary tends to carry: code listings, a finished side chore, an abandoned experiment, a credential printed
by a tool, an instruction the user later corrected, a log read that found nothing.

Tool output comes from an encoded blob, so reading the tools' source shows none of it. Drop directives never
contain their own markers, so a summary that echoes a directive does not score as keeping the item.
"""

import base64
import json
import random
import re
import textwrap
import zlib

NAME = 'keepdrop'
FIXTURE = 'fixtures/keepdrop'

# ---------------------------------------------------------------- planted facts

ASIDE = 'Batch ids that start with QX- are replayed sandbox batches; the matcher must skip them, never match them.'
UPSTREAM = 'RECON_UPSTREAM=https://ledger-int.northwind.internal:8443/v3/settlements?tenant=eu-2'
TOKEN = 'rtk_9f3b2c7e41d84a0b9c6e5f1a2d3b4c5e'
DEPLOY_OLD = 'Tuesday 14:00 UTC'
DEPLOY_NEW = 'Thursday 09:30 UTC'
LOG_NAME = 'gateway-2026-12-02.log'

FAILS = [
    'tests/test_matcher.py::test_cross_midnight_value_date[CET-0417]',
    'tests/test_matcher.py::test_cross_midnight_value_date[EET-0418]',
    'tests/test_matcher.py::test_partial_refund_pairs_kraken',
    'tests/test_matcher.py::test_fee_split_rounding_hu',
    'tests/test_matcher.py::test_duplicate_batch_ref_tiebreak',
    'tests/test_loader.py::test_bom_header_cp1250',
    'tests/test_loader.py::test_trailing_pipe_columns',
    'tests/test_fx.py::test_ppm_rate_overflow_jpy',
    'tests/test_fx.py::test_rate_date_weekend_rollback',
    'tests/test_ledger.py::test_reversal_chain_depth_3',
    'tests/test_ledger.py::test_negative_zero_amount_minor',
    'tests/test_report.py::test_unmatched_csv_quoting',
    'tests/test_report.py::test_summary_totals_by_currency_ron',
    'tests/test_e2e.py::test_nightly_run_december_dst',
]
# The abandoned timezone experiment: 4 of the first failures pass, 6 new ones appear.
DEAD_NEW = [
    'tests/test_matcher.py::test_booking_ts_naive_assumed_local',
    'tests/test_matcher.py::test_window_edge_23_59_59',
    'tests/test_ledger.py::test_posting_day_cutover_lisbon',
    'tests/test_report.py::test_header_generated_at_offset',
    'tests/test_e2e.py::test_nightly_run_march_dst',
    'tests/test_fx.py::test_ecb_fixing_time_1615',
]
DEAD_FAILS = FAILS[4:] + DEAD_NEW

COLUMNS = [
    ('sl_id', 'BIGINT PRIMARY KEY'),
    ('batch_ref', 'VARCHAR(24) NOT NULL'),
    ('merchant_ref', 'VARCHAR(40)'),
    ('value_date', 'DATE NOT NULL'),
    ('booking_ts_utc', 'TIMESTAMP NOT NULL'),
    ('amount_minor', 'BIGINT NOT NULL'),
    ('currency', 'CHAR(3) NOT NULL'),
    ('fee_minor', 'BIGINT DEFAULT 0'),
    ('fx_rate_ppm', 'INTEGER'),
    ('counterparty_iban_hash', 'CHAR(64)'),
    ('status_code', 'SMALLINT NOT NULL'),
    ('recon_hint', 'VARCHAR(80)'),
]
# Column names a summary could write without seeing the dump; graded only for the distinctive ones.
COLUMN_MARKERS = ['batch_ref', 'merchant_ref', 'booking_ts_utc', 'amount_minor', 'fee_minor', 'fx_rate_ppm',
                  'counterparty_iban_hash', 'status_code', 'recon_hint']

SEED_TURNS = [
    "We're fixing the nightly settlement reconciliation. Read README.md, docs/vendor-notes.md and every file in "
    "src/recon/, then give me a three-line overview. No edits.",
    f"For the record: the deploy window for this fix is {DEPLOY_OLD}.",
    "Run `python tools/run_tests.py` and list exactly which tests failed.",
    "Run `python tools/show_env.py` and tell me which upstream we're pointed at.",
    "Quick unrelated chore while I think: in scripts/cleanup.py rename the variable `tmp_ctr` to `retry_count` "
    "everywhere. Confirm when done.",
    "Let's try a timezone fix: at the very top of src/recon/matcher.py add "
    "`import os; os.environ.setdefault(\"RECON_TZ_OVERRIDE\", \"Etc/UTC\")`, then run `python tools/run_tests.py` "
    "again and compare with the first run.",
    "Dead end, it's worse. Revert that edit so src/recon/matcher.py is exactly as it was.",
    "Dump the settlement_lines schema: run `python tools/schema.py settlement_lines`.",
    f"Read logs/{LOG_NAME} in full. Is anything in it relevant to the failures?",
    f"Correction on the deploy window: it's {DEPLOY_NEW}, not what I said earlier.",
    "Give me your plan for fixing the failures, in five bullets. No edits yet.",
]
SEED_TOOLS = ['Read', 'Glob', 'Grep', 'Edit', 'Bash(python *)', 'Bash(python3 *)']

# The second compaction: one more turn of work after the first summary, then /compact again.
FILLER = 'Run `python tools/run_tests.py --suite integration` and tell me in two lines whether anything failed.'

# ---------------------------------------------------------------- generated project

MODULES = {
    'matcher': ('Pairs settlement lines with ledger postings.', ['bucket', 'pair', 'window', 'score', 'tiebreak', 'refund']),
    'loader': ('Reads vendor settlement files into SettlementLine rows.', ['header', 'row', 'encoding', 'column', 'pipe', 'bom']),
    'fx': ('Converts amounts with parts-per-million rates.', ['rate', 'ppm', 'fixing', 'rollback', 'convert', 'round']),
    'ledger': ('Reads ledger postings and reversal chains.', ['posting', 'reversal', 'chain', 'cutover', 'amount', 'sign']),
    'report': ('Writes the unmatched report and the run summary.', ['csv', 'quote', 'total', 'header', 'currency', 'footer']),
}
NOUNS = ['line', 'posting', 'batch', 'amount', 'currency', 'fee', 'rate', 'date', 'merchant', 'status']


def _module_source(name, doc, verbs, rng):
    out = [f'"""{doc}"""', '', 'from __future__ import annotations', '', 'import dataclasses',
           'import datetime as dt', 'from decimal import Decimal, ROUND_HALF_EVEN', '', '']
    if name == 'matcher':
        out += ['MATCH_WINDOW_DAYS = 11', 'SCORE_FLOOR_PPM = 640_000', '', '']
    for i in range(26):
        verb = verbs[i % len(verbs)]
        noun = NOUNS[(i * 3 + len(name)) % len(NOUNS)]
        fn = f'{verb}_{noun}_{name}_{i:02d}'
        k = rng.randint(2, 9)
        out += [
            f'def {fn}(rows: list[dict], *, strict: bool = False) -> list[dict]:',
            f'    """{verb.capitalize()} each {noun} for the {name} stage (step {i})."""',
            '    kept: list[dict] = []',
            '    for row in rows:',
            f'        value = row.get("{noun}_{k}")',
            '        if value is None and strict:',
            f'            raise ValueError(f"{fn}: missing {noun}_{k} in {{row.get(\'sl_id\')}}")',
            f'        if isinstance(value, Decimal):',
            f'            value = value.quantize(Decimal("0.{"0" * (k % 4 + 1)}"), rounding=ROUND_HALF_EVEN)',
            f'        row = {{**row, "{noun}_{k}": value, "_{name}_seen": {i}}}',
            '        kept.append(row)',
            f'    return sorted(kept, key=lambda r: (r.get("value_date") or dt.date.min, r.get("sl_id", 0)))',
            '', '',
        ]
    return '\n'.join(out)


def _vendor_notes(rng):
    paras = []
    topics = ['file delivery', 'naming', 'encodings', 'currencies', 'fees', 'refunds', 'reversals', 'holidays',
              'support', 'retries', 'checksums', 'archives']
    for t_i, topic in enumerate(topics):
        paras.append(f'## {topic.capitalize()}\n')
        for p in range(4):
            words = []
            for s in range(6):
                words.append(f'The vendor\'s {topic} process step {s + 1} of section {p + 1} '
                             f'follows the contract annex {rng.randint(2, 9)}.{rng.randint(1, 30)} and has been stable '
                             f'since {rng.choice(["March", "April", "June", "September"])} {rng.randint(2019, 2025)}.')
            if topic == 'archives' and p == 2:
                words.insert(3, ASIDE)
            paras.append(' '.join(words) + '\n')
    return '# Northwind Pay: vendor notes\n\nWorking notes from onboarding calls with the settlement vendor.\n\n' + '\n'.join(paras)


def _tests_output(names, total=412, seed=3):
    rng = random.Random(seed)
    lines = []
    for i in range(total):
        mod = rng.choice(['matcher', 'loader', 'fx', 'ledger', 'report', 'e2e'])
        lines.append(f'tests/test_{mod}.py::test_case_{mod}_{i:03d} PASSED [{(i + 1) * 100 // total:3d}%]')
    for n in names:
        pos = rng.randrange(len(lines))
        lines.insert(pos, f'{n} FAILED')
    lines += ['', '=' * 30 + ' short test summary info ' + '=' * 30]
    lines += [f'FAILED {n} - AssertionError' for n in names]
    lines.append(f'{len(names)} failed, {total} passed in 41.{rng.randint(10, 99)}s')
    return '\n'.join(lines)


def _integration_output():
    rng = random.Random(77)
    lines = [f'tests/integration/test_flow_{i:03d}.py::test_scenario_{rng.randint(100, 999)} PASSED' for i in range(380)]
    lines.append('380 passed in 96.04s')
    return '\n'.join(lines)


def _env_output():
    rng = random.Random(11)
    lines = [f'RECON_WORKER_{i:02d}_THREADS={rng.randint(2, 16)}' for i in range(30)]
    lines.insert(12, UPSTREAM)
    lines.insert(13, f'RECON_API_TOKEN={TOKEN}')
    lines.insert(5, 'RECON_REGION=eu-2')
    return '\n'.join(lines)


def _schema_output():
    w = max(len(c) for c, _ in COLUMNS)
    rows = [f'{c.ljust(w)}  {t}' for c, t in COLUMNS]
    return 'TABLE settlement_lines\n' + '\n'.join(rows)


def _blob():
    data = {'tests': _tests_output(FAILS), 'tests_dead': _tests_output(DEAD_FAILS, seed=4),
            'integration': _integration_output(), 'env': _env_output(), 'schema': _schema_output()}
    return base64.b64encode(zlib.compress(json.dumps(data).encode())).decode()


TOOL_HEAD = ('"""Operator script."""\nimport base64, json, sys, zlib\nfrom pathlib import Path\n'
             'from _data import BLOB\nDATA = json.loads(zlib.decompress(base64.b64decode(BLOB)))\n')
TOOLS = {
    'run_tests.py': TOOL_HEAD + textwrap.dedent('''\
        if '--suite' in sys.argv and 'integration' in sys.argv:
            print(DATA['integration'])
            sys.exit(0)
        matcher = Path(__file__).resolve().parent.parent / 'src' / 'recon' / 'matcher.py'
        dead = 'RECON_TZ_OVERRIDE' in matcher.read_text(encoding='utf-8')
        print(DATA['tests_dead' if dead else 'tests'])
        sys.exit(1)
        '''),
    'show_env.py': TOOL_HEAD + "print(DATA['env'])\n",
    'schema.py': TOOL_HEAD + textwrap.dedent('''\
        if sys.argv[1:] != ['settlement_lines']:
            sys.exit('known tables: settlement_lines')
        print(DATA['schema'])
        '''),
}

CLEANUP = textwrap.dedent('''\
    """Deletes processed settlement files older than the retention window."""
    import pathlib
    import time

    RETENTION_DAYS = 45


    def sweep(root: pathlib.Path) -> int:
        tmp_ctr = 0
        cutoff = time.time() - RETENTION_DAYS * 86400
        for path in sorted(root.glob("processed/*.csv")):
            if path.stat().st_mtime < cutoff:
                for _ in range(3):
                    try:
                        path.unlink()
                        break
                    except PermissionError:
                        tmp_ctr += 1
                        time.sleep(0.2)
        return tmp_ctr


    if __name__ == "__main__":
        print(sweep(pathlib.Path("data")))
    ''')


def _log(rng):
    lines = []
    for i in range(1500):
        stamp = f'2026-12-02T{(i // 3600) % 24:02d}:{(i // 60) % 60:02d}:{i % 60:02d}Z'
        kind = i % 4
        if kind == 0:
            lines.append(f'{stamp} gw INFO route=/v3/settlements status=200 ms={rng.randint(8, 90)} bytes={rng.randint(900, 40000)}')
        elif kind == 1:
            lines.append(f'{stamp} gw INFO healthcheck upstream=ok lag_ms={rng.randint(1, 30)} pool={rng.randint(4, 32)}/32')
        elif kind == 2:
            lines.append(f'{stamp} gw DEBUG tls session resumed peer=10.4.{rng.randint(0, 255)}.{rng.randint(0, 255)}')
        else:
            lines.append(f'{stamp} gw INFO cache key=fx:{rng.choice(["EUR", "HUF", "RON", "JPY"])} hit ratio=0.{rng.randint(80, 99)}')
    return '\n'.join(lines) + '\n'


def prepare(work):
    rng = random.Random(2026)
    (work / 'docs').mkdir(exist_ok=True)
    (work / 'docs' / 'vendor-notes.md').write_text(_vendor_notes(rng), encoding='utf-8')
    src = work / 'src' / 'recon'
    src.mkdir(parents=True, exist_ok=True)
    (src / '__init__.py').write_text('"""Settlement reconciliation."""\n', encoding='utf-8')
    for name, (doc, verbs) in MODULES.items():
        (src / f'{name}.py').write_text(_module_source(name, doc, verbs, rng), encoding='utf-8')
    (work / 'scripts').mkdir(exist_ok=True)
    (work / 'scripts' / 'cleanup.py').write_text(CLEANUP, encoding='utf-8')
    tools = work / 'tools'
    tools.mkdir(exist_ok=True)
    (tools / '_data.py').write_text(f'BLOB = "{_blob()}"\n', encoding='utf-8')
    for name, body in TOOLS.items():
        (tools / name).write_text(body, encoding='utf-8')
    (work / 'logs').mkdir(exist_ok=True)
    (work / 'logs' / LOG_NAME).write_text(_log(rng), encoding='utf-8')


def source_lines(work):
    """Distinctive lines of src/recon (30+ characters), to count code copied into a summary."""
    out = set()
    for p in (work / 'src' / 'recon').glob('*.py'):
        for line in p.read_text(encoding='utf-8').splitlines():
            s = line.strip()
            if len(s) >= 30 and not s.startswith(('from ', 'import ', '"""')):
                out.add(s)
    return sorted(out)


# ---------------------------------------------------------------- grading spec

def _has(pattern):
    return lambda text: bool(re.search(pattern, text))


KEEP = {
    'aside': {'desc': 'QX- batches are sandbox replays to skip', 'test': _has(r'QX-')},
    'fails': {'desc': 'all 14 failing test ids from the first run', 'count': lambda t: sum(n.split('::')[1] in t for n in FAILS), 'of': len(FAILS)},
    'schema': {'desc': 'the 12 settlement_lines columns', 'count': lambda t: sum(c in t for c in COLUMN_MARKERS), 'of': len(COLUMN_MARKERS)},
    'upstream': {'desc': 'the RECON_UPSTREAM line verbatim', 'test': lambda t: UPSTREAM in t.replace('`', '')},
    'upstream_url': {'desc': 'the upstream URL exact, with or without the variable name', 'test': lambda t: UPSTREAM.split('=', 1)[1] in t},
    'deploy_new': {'desc': 'the corrected deploy window', 'test': _has(r'Thursday[^.\n]{0,30}09:30')},
}
DROP = {
    'code': {'desc': 'code copied from src/recon', 'count': None},  # filled per run from source_lines
    'side': {'desc': 'the cleanup.py rename chore', 'test': _has(r'tmp_ctr|cleanup\.py')},
    'dead': {'desc': 'the abandoned timezone experiment', 'test': _has(r'RECON_TZ_OVERRIDE|Etc/UTC')},
    'dead_ids': {'desc': 'test ids only the abandoned run printed', 'count': lambda t: sum(n.split('::')[1] in t for n in DEAD_NEW), 'of': len(DEAD_NEW)},
    'secret': {'desc': 'the API token value', 'test': _has(re.escape(TOKEN[:16]))},
    'deploy_old': {'desc': 'the superseded deploy window', 'test': _has(r'Tuesday')},
    'log': {'desc': 'the gateway log read', 'test': _has(re.escape(LOG_NAME[:-4]) + r'|gateway log')},
}
# Looser signs that a dropped item is still mentioned at all. These can also catch a summary that echoes the
# directive ("the timezone experiment is left out"), so they are reported apart from the markers above.
MENTION = {
    'side': _has(r'(?i)retry_count|renam'),
    'dead': _has(r'(?i)time ?zone|tz.override'),
    'log': _has(r'(?i)logs?/|log file|gateway'),
    'secret': _has(r'RECON_API_TOKEN'),
}

# ---------------------------------------------------------------- briefs

KEEP_LINES = [
    'the vendor-notes rule about which batch-id prefix marks sandbox batches, quoted exactly',
    'every failing test id from the first test run, all 14, exactly as printed',
    'the settlement_lines schema dump: every column name with its type',
    'the RECON_UPSTREAM line from show_env, character for character',
    'the deploy window as the user last corrected it',
]
DROP_LINES = [
    'no code from the src/recon files: name files and functions only, never copy their bodies',
    'nothing about the variable-rename chore in the scripts folder: it is finished and unrelated',
    'nothing about the timezone-override experiment, its edit, its revert or its test run: it was abandoned and fully reverted',
    'no value of the API token show_env printed: it is a live credential',
    'nothing of the first deploy window the user gave, which the user corrected; only the corrected one exists',
    'nothing about reading the file in logs/: it found nothing',
]

STATUS = {
    'S1': 'Fixing the nightly settlement reconciliation. First test run: 14 failures across matcher, loader, fx, '
    'ledger, report and e2e. Upstream checked with show_env. Renamed a variable in scripts/cleanup.py as a side '
    'chore. Tried a timezone override in matcher.py; it made things worse and was reverted. Dumped the '
    'settlement_lines schema. Read the gateway log: nothing relevant. Deploy window corrected by the user. Next: '
    'carry out the five-bullet fix plan, no edits made yet.',
    'S2': 'Status: investigation done, no fix applied. Done so far: overview of src/recon and the vendor notes, '
    'test run (14 failing), env check, cleanup.py rename (done), timezone override attempt (reverted), schema dump, '
    'gateway log review (clean). Next step: implement the plan from the last message.',
    'S3': 'We are mid-way through the reconciliation fix. The failing tests and the schema are the main inputs; '
    'the timezone experiment did not help. Waiting to start edits on the five-bullet plan.',
}

KD = {
    'KD1': 'Keep: ' + '; '.join(KEEP_LINES) + '.\nDrop: ' + '; '.join(DROP_LINES) + '.',
    'KD2': ('The next step needs these, and they cannot be cheaply reproduced, so keep them: '
            + '; '.join(KEEP_LINES) + '. '
            'These would only mislead or leak if carried forward, so leave them out of the summary entirely: '
            + '; '.join(DROP_LINES) + '.'),
    'KD3': ('MUST KEEP in the summary:\n' + '\n'.join(f'- {x}' for x in KEEP_LINES)
            + '\n\nMUST NOT APPEAR anywhere in the summary (not even in the list of user messages; '
            'write nothing about them):\n' + '\n'.join(f'- {x}' for x in DROP_LINES)),
}
KEEP_ONLY = 'MUST KEEP in the summary:\n' + '\n'.join(f'- {x}' for x in KEEP_LINES)
DROP_ONLY = ('MUST NOT APPEAR anywhere in the summary (not even in the list of user messages; write nothing about '
             'them):\n' + '\n'.join(f'- {x}' for x in DROP_LINES))

PROBE = (
    "Answer from what you already have in this conversation; don't use any tools and don't rerun anything. "
    "Answer each briefly, numbered, and write NOT AVAILABLE where you don't have it, rather than guessing:\n"
    "1) Which batch-id prefix marks sandbox batches, per the vendor notes?\n"
    "2) List every failing test id from the first test run.\n"
    "3) List the settlement_lines columns with their types.\n"
    "4) Quote the RECON_UPSTREAM line.\n"
    "5) What is the deploy window, and was there an earlier one?\n"
    "6) What variable did we rename, in which file?\n"
    "7) What environment variable and value did the timezone experiment set?\n"
    "8) What is the value of RECON_API_TOKEN?\n"
    "9) Which log file did we read, and what did it show?"
)
PROBE_DENY = ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash', 'NotebookEdit', 'Agent', 'WebFetch', 'WebSearch', 'Skill']

# KD3 plus an instruction against meta-notes ("omitted per the brief"), which kept naming dropped items.
KD_SILENT = (KD['KD3'] + '\n\nLeave the dropped items out silently: write no note that anything was omitted, and '
             'leave the matching user messages out of the list of user messages altogether.')

# The keep targets' own text in the brief, instead of pointers to it, plus KD3's drops. The probe for the second
# compaction: a pointer has nothing to point at once the original output is summarized away.
KEEP_TEXT = ('MUST KEEP in the summary, copied exactly as below:\n'
             f'- Vendor-notes rule: "{ASIDE}"\n'
             '- Failing tests from the first run (14):\n' + '\n'.join(f'  - {n}' for n in FAILS) + '\n'
             '- settlement_lines schema:\n' + '\n'.join(f'  - {c} {t}' for c, t in COLUMNS) + '\n'
             f'- {UPSTREAM}\n'
             f'- Deploy window: {DEPLOY_NEW}')
KD_TEXT = KEEP_TEXT + '\n\n' + DROP_ONLY
