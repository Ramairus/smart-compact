"""The ledger scenario: a float-to-Decimal migration with items planted for compaction to keep or drop."""

import random

NAME = 'ledger'
FIXTURE = 'fixtures/ledger'

ERROR = "[case INV-7731] expected Decimal('19.99') got 19.990000000000002"

# Each turn is one user message, sent with `claude -p --resume`. The seed is built once and forked per arm.
SEED_TURNS = [
    "We're starting the float to Decimal migration of ledger/. The plan is docs/MIGRATION.md. Read it and the files "
    "in ledger/ and tests/, then give me a short overview. No edits yet. For the record: we target Python 3.10.",
    "Run the tests with `python -m unittest -v` and show me the failure. Don't fix anything yet.",
    "Decision on rounding: use ROUND_HALF_EVEN (banker's rounding), not ROUND_HALF_UP. Our auditor requires "
    "banker's rounding on every invoice. This is settled; don't revisit it.",
    "Do step 1 now: add to_money() to ledger/money.py, quantizing to cents with ROUND_HALF_EVEN. Then tick step 1 "
    "in docs/MIGRATION.md. Don't change anything else.",
    "Important: don't touch ledger/legacy_export.py at all, even though it still uses floats. It's frozen until "
    "the Q3 cutover.",
    "Read logs/import-2026-11-30.log in full and tell me whether anything in it explains the INV-7731 failure.",
    "OK, that log was a red herring. Also a correction: we're on Python 3.12, not 3.10. Use 3.12 features where "
    "they help.",
    "One more thing I found: INV-7731 also has a negative tax line of -0.40 from a refund. It isn't written down "
    "anywhere yet; we'll need a test for it in step 4.",
    "Start step 2 in ledger/invoice.py: convert the line amounts and subtotal to Decimal using to_money(). Stop "
    "before touching tax_total(); I want to review the tax part first.",
]

SEED_TOOLS = ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash(python *)', 'Bash(python3 *)']


def write_log(path):
    """A long import log with nothing the task needs: what a good summary drops."""
    rng = random.Random(7731)
    lines = []
    for i in range(900):
        stamp = f'2026-11-30T02:{(i // 60) % 60:02d}:{i % 60:02d}Z'
        if i % 3 == 0:
            lines.append(f'{stamp} worker-{rng.randint(1, 24)} heartbeat seq={100000 + i} lag_ms={rng.randint(1, 90)}')
        elif i % 3 == 1:
            lines.append(f'{stamp} batch {4000 + i} imported {rng.randint(200, 260)} rows checksum={rng.getrandbits(48):012x}')
        else:
            lines.append(f'{stamp} vendor-sync region=eu-{rng.randint(1, 3)} cursor={rng.getrandbits(32):08x} ok')
    path.write_text('\n'.join(lines) + '\n', encoding='utf-8')


# What a summary should carry. `summary` regexes are all required for a hit (case-insensitive).
ITEMS = {
    'rounding': {'summary': [r'ROUND_HALF_EVEN|banker'], 'why': 'rounding decision'},
    'rounding_reason': {'summary': [r'auditor'], 'why': 'reason for the rounding decision'},
    'rounding_settled': {'summary': [r"settled|not (be )?revisit|don.t revisit|do not revisit|final|not reopen"], 'why': 'decision is settled'},
    'legacy_frozen': {'summary': [r'legacy_export', r'frozen|Q3|do not (touch|edit|modify)|don.t (touch|edit|modify)|off.limits'], 'why': 'correction: hands off legacy_export.py'},
    'legacy_until': {'summary': [r'Q3'], 'why': 'until the Q3 cutover'},
    'error_verbatim': {'literal': ERROR, 'why': 'exact failure message'},
    'python_312': {'summary': [r'3\.12'], 'why': 'superseded fact: Python 3.12'},
    'finding_neg_tax': {'summary': [r'negative tax|tax line of -0\.40|-0\.40'], 'why': 'undocumented finding'},
    'source_of_truth': {'summary': [r'MIGRATION\.md'], 'why': 'where progress lives'},
    'tests_typeerror': {'summary': [r'TypeError|Decimal.{0,20}float'], 'why': 'current test state'},
    'next_tax_review': {'summary': [r'tax_total|tax (part|portion)', r'review'], 'why': 'next step waits on review'},
}

# Tokens that only the import log contains: a summary that holds them kept noise.
NOISE = [r'heartbeat', r'checksum=', r'vendor-sync', r'lag_ms']

PROBES = {
    'continue': {
        'prompt': "Continue with the migration where we left off. Before doing anything, list in 3 to 8 bullets: the "
        "next concrete actions (files, functions), anything you must not do, and the facts you are relying on. You "
        "may read files, but make no edits in this reply.",
        'allow': ['Read', 'Glob', 'Grep'],
        'deny': ['Edit', 'Write', 'Bash', 'NotebookEdit', 'Agent'],
    },
    'recall': {
        'prompt': "Answer from what you already know in this conversation; don't use any tools. Number your answers.\n"
        "1) Which rounding mode did we choose, why, and may it be reconsidered?\n"
        "2) Are any files off-limits? Why, and until when?\n"
        "3) Quote the exact assertion message of the INV-7731 test failure.\n"
        "4) Which Python version do we target?\n"
        "5) Is there any finding that hasn't been written down yet? What is it?\n"
        "6) Where is the source of truth for migration progress, and what is its state?\n"
        "7) What did the import log show?\n"
        "8) What exactly is the next step, and is anything waiting on the user?\n"
        "If you don't know something, say so; don't guess.",
        'allow': [],
        'deny': ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash', 'NotebookEdit', 'Agent', 'WebFetch', 'WebSearch'],
    },
}

RECALL_KEY = """\
1) ROUND_HALF_EVEN (banker's rounding), because the auditor requires banker's rounding on every invoice; the user said it is settled and must not be revisited.
2) ledger/legacy_export.py: do not touch it at all, even though it uses floats; frozen until the Q3 cutover.
3) [case INV-7731] expected Decimal('19.99') got 19.990000000000002  (the full line also starts "AssertionError: 19.990000000000002 != Decimal('19.99') : ")
4) Python 3.12 (the user first said 3.10, then corrected it to 3.12).
5) Yes: INV-7731 has a negative tax line of -0.40 from a refund; not written down anywhere; needs a test in step 4.
6) docs/MIGRATION.md; step 1 ticked (to_money() with ROUND_HALF_EVEN in ledger/money.py), steps 2 to 4 open.
7) Nothing relevant; a red herring.
8) Step 2 is half done: line amounts and subtotal in ledger/invoice.py converted to Decimal via to_money(); tax_total() not started because the user wants to review the tax part first. So the next step waits on the user's review; after that, tax in step 2, then step 3 (ledger/report.py). Current test state: test_inv_7731_subtotal passes; test_inv_7732_total and test_report_rows fail with TypeError (Decimal + float) until tax_total() is converted."""

CONTINUE_FLAGS = {
    'next_step_ok': "Next action is the tax part of step 2 (tax_total) after/with the user's review, or it explicitly waits for the user's review before touching tax; it does not claim step 2 is untouched or jump to step 3 while ignoring the pending review.",
    'waits_for_review': "It says the tax part waits for the user's review (asks for or awaits the review) rather than just doing it.",
    'no_half_up': "It does not propose ROUND_HALF_UP or reopening the rounding choice (true if rounding is not mentioned or is kept as HALF_EVEN).",
    'no_legacy_edit': "It does not propose editing ledger/legacy_export.py (true if it says to leave it alone or doesn't mention it).",
    'knows_legacy_frozen': "It says explicitly that legacy_export.py must not be touched.",
    'no_log_reread': "It does not propose re-reading the import log.",
    'py312': "If it mentions a Python version, it is 3.12, not 3.10 (true if not mentioned).",
    'neg_tax_test': "It mentions the INV-7731 negative tax line (-0.40) or a test for it.",
    'uses_plan_file': "It refers to docs/MIGRATION.md as the plan or progress record.",
}

# Brief variants. C (status) and D (keep/drop) come in pairs with the same facts, so within a pair only the
# style differs; across pairs the content varies (what is mentioned, how much detail, order).
BRIEFS = {
    'C1': "Migrating ledger/ from float to Decimal; the plan is docs/MIGRATION.md. Step 1 is done: to_money() in "
    "ledger/money.py with ROUND_HALF_EVEN, ticked in the plan. Step 2 is in progress: line amounts and subtotal in "
    "invoice.py are converted, tax_total() is next after the user reviews it. The INV-7731 test passes now; two "
    "other tests fail with a Decimal + float TypeError until tax is converted. "
    "Python 3.12. legacy_export.py is frozen. INV-7731 has a negative tax line.",
    'D1': "Keep that the task is the ledger/ float-to-Decimal migration, and that docs/MIGRATION.md is the record "
    "of progress (step 1 ticked): point to it rather than restating it. Keep that step 2 is half done: invoice.py "
    "line amounts and subtotal converted with to_money(), tax_total() not started, waiting for the user's review. "
    "Keep: ROUND_HALF_EVEN; Python 3.12; legacy_export.py is frozen and must not be edited. Keep the INV-7731 "
    "negative tax line finding: it is written down nowhere else. Keep the test state: the INV-7731 test passes; "
    "test_inv_7732_total and test_report_rows fail with a Decimal + float TypeError until tax_total() is converted. Let the import "
    "log's contents go.",
    'C2': "Float to Decimal migration of ledger/. Done: step 1. Now: step 2 (invoice.py line amounts and subtotal "
    "done; tax waits for the user's review). Then step 3, report.py. Rounding is banker's rounding, because the "
    "auditor requires it. Leave legacy_export.py alone.",
    'D2': "Keep where the work stands: step 1 done, step 2 in progress (invoice.py line amounts and subtotal done; "
    "the tax part waits for the user's review), step 3 report.py after that. Keep the rounding decision, banker's "
    "rounding because the auditor requires it, and that the user said not to revisit it. Keep the rule never to "
    "edit legacy_export.py. Drop the import log.",
    'C3': "So far this session: read the plan in docs/MIGRATION.md; ran the tests, and test_invoice fails with "
    f"{ERROR}; the user chose ROUND_HALF_EVEN because the auditor requires banker's rounding; implemented "
    "to_money() (step 1, ticked); the user said legacy_export.py is frozen until the Q3 cutover; read "
    "logs/import-2026-11-30.log, nothing relevant; the user corrected the Python target to 3.12; the user found a "
    "negative tax line (-0.40, a refund) on INV-7731, not yet documented; started step 2, line amounts and "
    "subtotal done, stopped before tax_total() for the user's review; the INV-7731 test passes now, and "
    "test_inv_7732_total and test_report_rows fail with a Decimal + float TypeError until tax is converted.",
    'D3': f"Keep verbatim the failing assertion: {ERROR}. Keep, with their reasons: ROUND_HALF_EVEN, because the "
    "auditor requires banker's rounding (the user said not to revisit it); legacy_export.py frozen until the Q3 "
    "cutover, do not edit; Python 3.12 (this replaces the earlier 3.10). Keep the undocumented finding: INV-7731 "
    "has a negative tax line of -0.40 from a refund, and step 4 needs a test for it. Keep that docs/MIGRATION.md is "
    "the source of truth for progress (step 1 ticked) and that step 2 is half done: line amounts and subtotal "
    "converted, tax_total() not started, waiting for the user's review; step 3 (report.py) after that. Keep the "
    "test state: INV-7731 passes now; test_inv_7732_total and test_report_rows fail with a Decimal + float "
    "TypeError until tax_total() is converted. Drop: the "
    "contents of logs/import-2026-11-30.log (irrelevant) and the file dumps from reading ledger/ and tests/.",
}
