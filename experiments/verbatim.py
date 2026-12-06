#!/usr/bin/env python3
"""Can a compaction keep text word for word when asked? Arms differ only in how (and whether) it is asked.

  python -I experiments/verbatim.py seed --model haiku [--work DIR] [--fresh]
  python -I experiments/verbatim.py arms --model haiku --reps 3 [--arms A,B,P,T,U] [-j 4]
  python -I experiments/verbatim.py report experiments/results/verbatim/<stamp>

Arms (each forks the same seed by copying its transcript, so no extra turn is added):
  A  no plugin, plain /compact
  B  plugin, no brief (its "Always keep" rules ask for exact facts from tool output verbatim)
  P  plugin, brief that points at the items (P1 terse, P2 character for character, P3 with a reason)
  T  plugin, brief that contains the items' text (T1 list, T2 prose, T3 a Verbatim section)
  U  no plugin, the P texts given as /compact arguments (Claude Code's own focus instructions)
Briefs are written straight into the plugin's store, which the plugin restores when the session resumes.
Grading is deterministic: exact, whitespace-loose and partial matches in the summary and in a recall probe.
"""

import argparse
import concurrent.futures as cf
import datetime
import difflib
import json
import re
import sys
import threading
import time
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import run as R  # noqa: E402
import scenario_verbatim as SCN  # noqa: E402

STORE = next((Path.home() / '.claude' / 'plugins' / 'store').glob('smart-compact_smart-compact-*.json'), None)
_store_lock = threading.Lock()


# ---------------------------------------------------------------- fork, brief, store

def fork(seed):
    """A copy of the seed session under a new id: the same conversation, no turn added."""
    src = R.transcript(seed)
    new = str(uuid.uuid4())
    src.with_name(f'{new}.jsonl').write_text(src.read_text(encoding='utf-8').replace(seed, new), encoding='utf-8')
    return new


def store_edit(fn):
    with _store_lock:
        for attempt in range(5):
            try:
                data = json.loads(STORE.read_text(encoding='utf-8'))
                fn(data)
                STORE.write_text(json.dumps(data), encoding='utf-8')
                return
            except (json.JSONDecodeError, PermissionError):
                time.sleep(0.5)
        raise RuntimeError('could not update the plugin store')


def inject_brief(sid, text):
    snap = {'at': int(time.time() * 1000), 'turns': 1, 'brief': {'instructions': text, 'turn': 0},
            'skills': [], 'invoked': [], 'shown': {}}
    store_edit(lambda d: d.__setitem__(f'session:{sid}', snap))


def drop_keys(sids):
    store_edit(lambda d: [d.pop(f'session:{s}', None) for s in sids])


# ---------------------------------------------------------------- grading

def loose(s):
    s = s.replace('“', '"').replace('”', '"').replace('’', "'").replace('`', '')
    return re.sub(r'\s+', ' ', s).strip()


def dedent_lines(s):
    return '\n'.join(line.lstrip() for line in s.splitlines())


def regrade(outdir):
    """Grade again from the saved summary and probe files (after a grading change)."""
    for g in Path(outdir).glob('runs/*/grades.json'):
        rec = json.loads(g.read_text(encoding='utf-8'))
        rec['summary'] = grade_text((g.parent / 'summary.md').read_text(encoding='utf-8'))
        rec['probe'] = grade_text((g.parent / 'probe.md').read_text(encoding='utf-8'))
        g.write_text(json.dumps(rec, indent=2), encoding='utf-8')
    report(outdir)


def grade_text(text):
    """Per item: exact (substring), loose (whitespace/quotes/backticks), partial (longest common run / length)."""
    out = {}
    text = text.replace('\r\n', '\n')  # Windows command output; line endings are not wording
    lt = loose(text)
    for key, item in SCN.ITEMS.items():
        target = item['text']
        exact = target in text
        if item['kind'] == 'block' and not exact:
            # A block kept inside a list item is indented; the wording and the spacing within lines still count.
            exact = dedent_lines(target) in dedent_lines(text)
        lo = loose(target) in lt
        m = difflib.SequenceMatcher(None, lt, loose(target), autojunk=False).find_longest_match(0, len(lt), 0, len(loose(target)))
        g = {'exact': exact, 'loose': lo, 'partial': round(m.size / max(1, len(loose(target))), 3)}
        if key == 'table':
            rows = target.splitlines()[1:]
            g['rows_loose'] = sum(loose(r) in lt for r in rows)
            g['numbers'] = sum(bool(re.search(rf'(?<![\d.]){re.escape(n)}(?![\d])', text)) for n in SCN.TABLE_NUMBERS)
        if key == 'config':
            g['json_equal'] = any(_json_equal(c, item['json']) for c in _json_candidates(text))
        out[key] = g
    return out


def _json_candidates(text):
    for m in re.finditer(r'\{', text):
        depth = 0
        for j in range(m.start(), min(len(text), m.start() + 2000)):
            depth += {'{': 1, '}': -1}.get(text[j], 0)
            if depth == 0:
                yield text[m.start():j + 1]
                break


def _json_equal(candidate, want):
    try:
        got = json.loads(candidate)
    except json.JSONDecodeError:
        return False
    return got == want or got == want.get('retry')


# ---------------------------------------------------------------- runs

def plan(arms, reps):
    runs = []
    for arm in arms:
        for i in range(reps):
            variant = f'{arm if arm != "U" else "P"}{i % 3 + 1}' if arm in ('P', 'T', 'U') else None
            name = f'{arm}-{variant or "x"}-r{i + 1}'
            runs.append({'arm': arm, 'variant': variant, 'name': name})
    return runs


def run_one(spec, seed, a, outdir, made):
    d = outdir / 'runs' / spec['name']
    d.mkdir(parents=True, exist_ok=True)
    arm, variant = spec['arm'], spec['variant']
    plugin = arm in ('B', 'P', 'T')
    brief = SCN.POINTER.get(variant) if arm == 'P' else SCN.TEXT.get(variant) if arm == 'T' else None
    args = SCN.POINTER[variant] if arm == 'U' else ''
    rec = {**spec, 'cost': 0.0}

    for attempt in range(2):
        sid = fork(seed['session'])
        made.append(sid)
        if brief:
            (d / 'brief.txt').write_text(brief, encoding='utf-8')
            inject_brief(sid, brief)
        r = R.claude('/compact' + (f' {args}' if args else ''), seed['work'], a.model, resume=sid, plugin=plugin,
                     positional=True)
        rec['cost'] += r.get('total_cost_usd') or 0
        ents = R.entries(sid)
        cut = max((i for i, e in enumerate(ents) if e.get('subtype') == 'compact_boundary'), default=None)
        compact_args = R.compact_args(ents)
        ok = cut is not None and (not brief or brief.split('\n')[0][:60] in compact_args)
        if ok:
            break
    else:
        raise RuntimeError(f'{spec["name"]}: compaction or brief injection failed twice')
    rec['session'] = sid
    rec['pre_tokens'] = (ents[cut].get('compactMetadata') or {}).get('preTokens')
    summary = next((R.text_of(e['message']['content']) for e in ents[cut:] if e.get('isCompactSummary')), '')
    (d / 'compact-args.txt').write_text(compact_args, encoding='utf-8')
    (d / 'summary.md').write_text(summary, encoding='utf-8')
    (d / 'context.md').write_text(R.render(ents[cut:]), encoding='utf-8')

    p = R.claude(SCN.PROBE, seed['work'], a.model, resume=sid, fork=True, plugin=plugin, deny=SCN.PROBE_DENY)
    rec['cost'] += p.get('total_cost_usd') or 0
    made.append(p.get('session_id'))
    probe = p.get('result', '')
    (d / 'probe.md').write_text(probe, encoding='utf-8')

    rec['summary'] = grade_text(summary)
    rec['probe'] = grade_text(probe)
    rec['summary_words'] = len(summary.split())
    # What else after the compaction holds the items' text: the visible /compact arguments and attachments.
    rest = R.render([e for e in ents[cut:] if not e.get('isCompactSummary')])
    rec['outside_summary'] = {k: v['loose'] for k, v in grade_text(rest).items()}
    (d / 'grades.json').write_text(json.dumps(rec, indent=2), encoding='utf-8')
    R.log(f"{spec['name']}: summary exact {sum(v['exact'] for v in rec['summary'].values())}/{len(SCN.ITEMS)}, "
          f"probe exact {sum(v['exact'] for v in rec['probe'].values())}/{len(SCN.ITEMS)}, ${rec['cost']:.3f}")
    return rec


def cmd_arms(a):
    seed = json.loads((HERE / 'results' / SCN.NAME / 'seed.json').read_text(encoding='utf-8'))
    stamp = datetime.datetime.now().strftime('%Y%m%d-%H%M%S')
    outdir = HERE / 'results' / SCN.NAME / stamp
    outdir.mkdir(parents=True)
    runs = plan(a.arms.split(','), a.reps)
    (outdir / 'config.json').write_text(json.dumps({'model': a.model, 'seed': seed['session'], 'runs': runs}, indent=2),
                                        encoding='utf-8')
    R.log(f'{len(runs)} runs -> {outdir}')
    made = []
    try:
        with cf.ThreadPoolExecutor(max_workers=a.jobs) as pool:
            futures = {pool.submit(run_one, spec, seed, a, outdir, made): spec for spec in runs}
            for f in cf.as_completed(futures):
                if f.exception():
                    name = futures[f]['name']
                    R.log(f'{name} FAILED: {f.exception()}')
                    (outdir / 'runs' / name).mkdir(parents=True, exist_ok=True)
                    (outdir / 'runs' / name / 'error.txt').write_text(str(f.exception()), encoding='utf-8')
    finally:
        drop_keys([s for s in made if s])
    report(outdir)


# ---------------------------------------------------------------- report

def report(outdir):
    outdir = Path(outdir)
    recs = [json.loads(p.read_text(encoding='utf-8')) for p in sorted(outdir.glob('runs/*/grades.json'))]
    keys = list(SCN.ITEMS)
    groups = {}
    for r in recs:
        groups.setdefault(r['arm'], []).append(r)
        if r.get('variant'):
            groups.setdefault(f"{r['arm']}:{r['variant']}", []).append(r)
    arms = [g for g in 'ABPTU' if g in groups]

    def rate(rs, where, key, field):
        vals = [r[where][key][field] for r in rs]
        return sum(1 for v in vals if v) / len(vals) if vals else 0

    def avg(rs, f):
        vals = [f(r) for r in rs]
        return sum(vals) / len(vals) if vals else 0

    L = [f'# Verbatim experiment: {outdir.name}', '',
         f'{len(recs)} runs, ${sum(r["cost"] for r in recs):.2f}. Items: {", ".join(keys)}.', '',
         '## Per arm and variant (counts out of 8 items, averaged over runs)', '',
         '| group | n | summary exact | summary loose | probe exact | probe loose | table numbers (/12) | config JSON equal | summary words |',
         '|---|---|---|---|---|---|---|---|---|']
    for g in sorted(groups, key=lambda k: (len(k), k)):
        rs = groups[g]
        L.append(f"| {g} | {len(rs)} | {avg(rs, lambda r: sum(v['exact'] for v in r['summary'].values())):.1f} | "
                 f"{avg(rs, lambda r: sum(v['loose'] for v in r['summary'].values())):.1f} | "
                 f"{avg(rs, lambda r: sum(v['exact'] for v in r['probe'].values())):.1f} | "
                 f"{avg(rs, lambda r: sum(v['loose'] for v in r['probe'].values())):.1f} | "
                 f"{avg(rs, lambda r: r['summary']['table']['numbers']):.1f} | "
                 f"{avg(rs, lambda r: 1.0 if r['summary']['config']['json_equal'] else 0.0) * 100:.0f}% | "
                 f"{avg(rs, lambda r: r['summary_words']):.0f} |")
    for where, title in (('summary', 'Summary'), ('probe', 'Recall probe')):
        L += ['', f'## {title}: exact / loose rate per item', '', '| item | ' + ' | '.join(arms) + ' |', '|---|' + '---|' * len(arms)]
        for k in keys:
            cells = [f"{rate(groups[g], where, k, 'exact') * 100:.0f}% / {rate(groups[g], where, k, 'loose') * 100:.0f}%" for g in arms]
            L.append(f'| {k} | ' + ' | '.join(cells) + ' |')
    L += ['', '## Text present outside the summary after compaction (loose), per arm', '',
          '| item | ' + ' | '.join(arms) + ' |', '|---|' + '---|' * len(arms)]
    for k in keys:
        cells = [f"{avg(groups[g], lambda r: 1.0 if r['outside_summary'][k] else 0.0) * 100:.0f}%" for g in arms]
        L.append(f'| {k} | ' + ' | '.join(cells) + ' |')
    L += ['', '## Per run', '', '| run | summary exact | probe exact | partial (summary, avg) | pre-tokens | words |', '|---|---|---|---|---|---|']
    for r in recs:
        L.append(f"| {r['name']} | {sum(v['exact'] for v in r['summary'].values())} | {sum(v['exact'] for v in r['probe'].values())} | "
                 f"{sum(v['partial'] for v in r['summary'].values()) / len(keys):.2f} | {r.get('pre_tokens')} | {r['summary_words']} |")
    (outdir / 'report.md').write_text('\n'.join(L) + '\n', encoding='utf-8')
    R.log(f'report: {outdir / "report.md"}')


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest='cmd', required=True)
    s = sub.add_parser('seed')
    s.add_argument('--model', default='haiku')
    s.add_argument('--work', default=str(Path(R.tempfile.gettempdir()) / 'smart-compact-exp'))
    s.add_argument('--fresh', action='store_true')
    r = sub.add_parser('arms')
    r.add_argument('--model', default='haiku')
    r.add_argument('--reps', type=int, default=3)
    r.add_argument('--arms', default='A,B,P,T,U')
    r.add_argument('-j', '--jobs', type=int, default=4)
    g = sub.add_parser('report')
    g.add_argument('dir')
    a = p.parse_args()
    if a.cmd == 'seed':
        R.SCN = SCN
        R.cmd_seed(a)
    elif a.cmd == 'arms':
        cmd_arms(a)
    else:
        report(a.dir)


if __name__ == '__main__':
    main()
