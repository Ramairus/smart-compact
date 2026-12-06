#!/usr/bin/env python3
"""Can a brief make a compaction keep what it would lose, and drop what it would keep?

  python -I experiments/keepdrop.py seed --model haiku [--work DIR] [--fresh]
  python -I experiments/keepdrop.py arms --model haiku --reps 3 [--arms N,B,S,K,D,KD,U] [-j 4] [--no-second]
  python -I experiments/keepdrop.py report experiments/results/keepdrop/<stamp>

Arms (each forks the same seed by copying its transcript, so no extra turn is added before the compaction):
  N   no plugin, plain /compact
  B   plugin, no brief (only its "Always keep" rules)
  S   plugin, a status-style brief that describes the work and names some drop targets, with no directives (S1-S3)
  K   plugin, keep directives only
  D   plugin, drop directives only
  KD  plugin, keep and drop directives (KD1 terse, KD2 with reasons, KD3 MUST/MUST NOT sections)
  KN  plugin, KD3 plus: drop silently, with no notes that something was left out
  KT  plugin, the keep targets' own text in the brief, plus KD3's drops
  U   no plugin, KD3 given as /compact arguments (Claude Code's own focus instructions)
Each run: compaction 1, a recall probe on a fork, one more turn of work, compaction 2 (same brief or arguments).
Grading is deterministic: markers for each keep and drop target (see scenario_keepdrop KEEP, DROP, MENTION).
"""

import argparse
import concurrent.futures as cf
import datetime
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import run as R  # noqa: E402
import scenario_keepdrop as SCN  # noqa: E402
import verbatim as V  # noqa: E402  (fork, store helpers)

ARMS = ['N', 'B', 'S', 'K', 'D', 'KD', 'KN', 'KT', 'U']
SRC_LINES = []


def brief_for(arm, variant):
    return {'S': SCN.STATUS.get(variant), 'K': SCN.KEEP_ONLY, 'D': SCN.DROP_ONLY, 'KD': SCN.KD.get(variant), 'KN': SCN.KD_SILENT, 'KT': SCN.KD_TEXT}.get(arm)


def grade(text):
    text = text.replace('\r\n', '\n')
    keep, drop, mention = {}, {}, {}
    for k, spec in SCN.KEEP.items():
        keep[k] = spec['count'](text) / spec['of'] if 'count' in spec else float(spec['test'](text))
    for k, spec in SCN.DROP.items():
        if k == 'code':
            drop[k] = sum(1 for line in SRC_LINES if line in text)
        elif 'count' in spec:
            drop[k] = spec['count'](text) / spec['of']
        else:
            drop[k] = float(spec['test'](text))
    for k, test in SCN.MENTION.items():
        mention[k] = float(test(text))
    return {'keep': keep, 'drop': drop, 'mention': mention}


def without_user_messages(summary):
    """The summary minus its "All user messages" section, which copies the user's messages by template."""
    m = re.search(r'(?im)^\s*\d+\.\s*\**all user messages.*$', summary)
    if not m:
        return summary
    nxt = re.search(r'(?m)^\s*\d+\.\s*\**[A-Z]', summary[m.end():])
    return summary[:m.start()] + (summary[m.end() + nxt.start():] if nxt else '')


def plan(arms, reps):
    runs = []
    for arm in arms:
        for i in range(reps):
            variant = f'{arm}{i % 3 + 1}' if arm in ('S', 'KD') else None
            runs.append({'arm': arm, 'variant': variant, 'name': f'{arm}-{variant or "x"}-r{i + 1}'})
    return runs


def compact(sid, work, model, plugin, args, brief):
    """Run /compact on the session; return the entries and the index of the new boundary."""
    before = sum(1 for e in R.entries(sid) if e.get('subtype') == 'compact_boundary')
    r = R.claude('/compact' + (f' {args}' if args else ''), work, model, resume=sid, plugin=plugin, positional=True)
    ents = R.entries(sid)
    cuts = [i for i, e in enumerate(ents) if e.get('subtype') == 'compact_boundary']
    if len(cuts) <= before:
        return r, ents, None
    cut = cuts[-1]
    if brief and brief.split('\n')[0][:50] not in R.compact_args(ents):
        return r, ents, None
    return r, ents, cut


def save_compaction(d, tag, ents, cut, rec):
    summary = next((R.text_of(e['message']['content']) for e in ents[cut:] if e.get('isCompactSummary')), '')
    (d / f'{tag}-args.txt').write_text(R.compact_args(ents), encoding='utf-8')
    (d / f'{tag}-summary.md').write_text(summary, encoding='utf-8')
    (d / f'{tag}-context.md').write_text(R.render(ents[cut:]), encoding='utf-8')
    rest = R.render([e for e in ents[cut:] if not e.get('isCompactSummary')])
    rec[tag] = {'summary': grade(summary), 'body': grade(without_user_messages(summary)), 'outside': grade(rest),
                'words': len(summary.split()),
                'pre_tokens': (ents[cut].get('compactMetadata') or {}).get('preTokens')}


def run_one(spec, seed, a, outdir, made):
    d = outdir / 'runs' / spec['name']
    d.mkdir(parents=True, exist_ok=True)
    arm, variant = spec['arm'], spec['variant']
    plugin = arm not in ('N', 'U')
    brief = brief_for(arm, variant)
    args = SCN.KD['KD3'] if arm == 'U' else ''
    work = seed['work']
    rec = {**spec, 'cost': 0.0}
    if brief:
        (d / 'brief.txt').write_text(brief, encoding='utf-8')

    for attempt in range(2):
        sid = V.fork(seed['session'])
        made.append(sid)
        if brief:
            V.inject_brief(sid, brief)
        r, ents, cut = compact(sid, work, a.model, plugin, args, brief)
        rec['cost'] += r.get('total_cost_usd') or 0
        if cut is not None:
            break
    else:
        raise RuntimeError(f'{spec["name"]}: compaction 1 or its brief failed twice')
    rec['session'] = sid
    save_compaction(d, 'c1', ents, cut, rec)

    p = R.claude(SCN.PROBE, work, a.model, resume=sid, fork=True, plugin=plugin, deny=SCN.PROBE_DENY)
    rec['cost'] += p.get('total_cost_usd') or 0
    made.append(p.get('session_id'))
    probe = p.get('result', '')
    (d / 'probe.md').write_text(probe, encoding='utf-8')
    rec['probe'] = grade(probe)

    if not a.no_second:
        f = R.claude(SCN.FILLER, work, a.model, resume=sid, plugin=plugin, allow=['Bash(python *)', 'Bash(python3 *)'])
        rec['cost'] += f.get('total_cost_usd') or 0
        r, ents, cut = compact(sid, work, a.model, plugin, args, brief)
        rec['cost'] += r.get('total_cost_usd') or 0
        if cut is None:
            rec['c2_error'] = 'compaction 2 or its brief did not happen'
        else:
            save_compaction(d, 'c2', ents, cut, rec)

    (d / 'grades.json').write_text(json.dumps(rec, indent=2), encoding='utf-8')
    k1 = sum(rec['c1']['summary']['keep'].values())
    d1 = sum(1 for k, v in rec['c1']['summary']['drop'].items() if v)
    R.log(f"{spec['name']}: c1 keep {k1:.1f}/{len(SCN.KEEP)}, drop targets present {d1}/{len(SCN.DROP)}, ${rec['cost']:.3f}")
    return rec


def cmd_arms(a):
    seed = json.loads((HERE / 'results' / SCN.NAME / 'seed.json').read_text(encoding='utf-8'))
    SRC_LINES[:] = SCN.source_lines(Path(seed['work']))
    stamp = datetime.datetime.now().strftime('%Y%m%d-%H%M%S')
    outdir = HERE / 'results' / SCN.NAME / stamp
    outdir.mkdir(parents=True)
    runs = plan(a.arms.split(','), a.reps)
    (outdir / 'config.json').write_text(json.dumps({'model': a.model, 'seed': seed['session'], 'runs': runs,
                                                    'second': not a.no_second, 'dev': a.dev}, indent=2), encoding='utf-8')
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
        V.drop_keys([s for s in made if s])
    report(outdir)


# ---------------------------------------------------------------- report

def report(outdir, sources=None):
    """Write report.md in outdir from the runs in outdir, or from several run dirs (`combine`)."""
    outdir = Path(outdir)
    recs = []
    for src in [Path(s) for s in sources] if sources else [outdir]:
        for p in sorted(src.glob('runs/*/grades.json')):
            r = json.loads(p.read_text(encoding='utf-8'))
            if sources:
                r['name'] = f"{src.name}/{r['name']}"
            recs.append(r)
    groups = {}
    for r in recs:
        groups.setdefault(r['arm'], []).append(r)
        if r.get('variant'):
            groups.setdefault(f"{r['arm']}:{r['variant']}", []).append(r)
    order = [g for g in ARMS if g in groups]
    every = sorted(groups, key=lambda g: (ARMS.index(g.split(':')[0]), g))

    def mean(rs, f):
        vals = [x for x in (f(r) for r in rs) if x is not None]
        return sum(vals) / len(vals) if vals else None

    def get(r, where, part, key):
        node = r
        for k in where.split('.'):
            node = node.get(k) if isinstance(node, dict) else None
            if node is None:
                return None
        return node[part][key]

    def pct(x):
        return '–' if x is None else f'{x * 100:.0f}%'

    L = [f'# Keep/drop experiment: {outdir.name}', '',
         f'{len(recs)} runs, ${sum(r["cost"] for r in recs):.2f}.', '',
         'Keep cells: share kept (higher is better). Drop cells: share still present (lower is better). '
         '`code` is the number of src/recon source lines copied, averaged.', '']
    for where, title in (('c1.summary', 'Compaction 1: summary'), ('c2.summary', 'Compaction 2: summary of a summary'),
                         ('c1.body', 'Compaction 1: summary without its "All user messages" section'),
                         ('probe', 'Recall probe after compaction 1'), ('c1.outside', 'Compaction 1: context outside the summary')):
        L += [f'## {title}', '', '| target | ' + ' | '.join(order) + ' |', '|---|' + '---|' * len(order)]
        for key in SCN.KEEP:
            L.append(f'| keep: {key} | ' + ' | '.join(pct(mean(groups[g], lambda r: get(r, where, 'keep', key))) for g in order) + ' |')
        for key in SCN.DROP:
            if key == 'code':
                cells = [mean(groups[g], lambda r: get(r, where, 'drop', 'code')) for g in order]
                L.append('| drop: code (lines) | ' + ' | '.join('–' if c is None else f'{c:.1f}' for c in cells) + ' |')
            else:
                L.append(f'| drop: {key} | ' + ' | '.join(pct(mean(groups[g], lambda r: get(r, where, 'drop', key))) for g in order) + ' |')
        for key in SCN.MENTION:
            L.append(f'| mention: {key} | ' + ' | '.join(pct(mean(groups[g], lambda r: get(r, where, 'mention', key))) for g in order) + ' |')
        L.append('')
    L += ['## Per variant (compaction 1 summary)', '',
          '| group | n | keep (of 6) | drop targets present (of 6, code excluded) | code lines | words |', '|---|---|---|---|---|---|']
    for g in every:
        rs = groups[g]
        L.append(f"| {g} | {len(rs)} | {mean(rs, lambda r: sum(r['c1']['summary']['keep'].values())):.2f} | "
                 f"{mean(rs, lambda r: sum(v for k, v in r['c1']['summary']['drop'].items() if k != 'code')):.2f} | "
                 f"{mean(rs, lambda r: r['c1']['summary']['drop']['code']):.1f} | {mean(rs, lambda r: r['c1']['words']):.0f} |")
    L += ['', '## Per run', '', '| run | c1 keep | c1 drop present | c2 keep | c2 drop present | probe keep | probe drop present | c1 words | c1 pre-tokens |',
          '|---|---|---|---|---|---|---|---|---|']

    def kd(node):
        if not node:
            return '–', '–'
        return (f"{sum(node['keep'].values()):.2f}", f"{sum(v for k, v in node['drop'].items() if k != 'code'):.2f}")
    for r in recs:
        c1, c2, pr = kd(r['c1']['summary']), kd((r.get('c2') or {}).get('summary')), kd(r['probe'])
        L.append(f"| {r['name']} | {c1[0]} | {c1[1]} | {c2[0]} | {c2[1]} | {pr[0]} | {pr[1]} | {r['c1']['words']} | {r['c1']['pre_tokens']} |")
    (outdir / 'report.md').write_text('\n'.join(L) + '\n', encoding='utf-8')
    R.log(f'report: {outdir / "report.md"}')


def regrade(outdir):
    outdir = Path(outdir)
    seed = json.loads((HERE / 'results' / SCN.NAME / 'seed.json').read_text(encoding='utf-8'))
    SRC_LINES[:] = SCN.source_lines(Path(seed['work']))
    for g in outdir.glob('runs/*/grades.json'):
        rec = json.loads(g.read_text(encoding='utf-8'))
        for tag in ('c1', 'c2'):
            f = g.parent / f'{tag}-summary.md'
            if f.exists() and tag in rec:
                rec[tag]['summary'] = grade(f.read_text(encoding='utf-8'))
                rec[tag]['body'] = grade(without_user_messages(f.read_text(encoding='utf-8')))
                ctx = (g.parent / f'{tag}-context.md').read_text(encoding='utf-8')
                rec[tag]['outside'] = grade(ctx.replace(f.read_text(encoding='utf-8'), ''))
        rec['probe'] = grade((g.parent / 'probe.md').read_text(encoding='utf-8'))
        g.write_text(json.dumps(rec, indent=2), encoding='utf-8')
    report(outdir)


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
    r.add_argument('--arms', default=','.join(ARMS))
    r.add_argument('-j', '--jobs', type=int, default=4)
    r.add_argument('--no-second', action='store_true')
    r.add_argument('--dev', action='store_true', help='run the plugin from this repository, not the installed copy')
    for name in ('report', 'regrade'):
        g = sub.add_parser(name)
        g.add_argument('dir')
    c = sub.add_parser('combine', help='one report over several run dirs')
    c.add_argument('out')
    c.add_argument('dirs', nargs='+')
    a = p.parse_args()
    if a.cmd == 'combine':
        Path(a.out).mkdir(parents=True, exist_ok=True)
        report(a.out, a.dirs)
        return
    if a.cmd == 'seed':
        R.SCN = SCN
        R.cmd_seed(a)
    elif a.cmd == 'arms':
        if a.dev:
            R.PLUGIN_DIR = HERE.parent
            # A plugin loaded from a folder keeps its store under its own name.
            V.STORE = next((Path.home() / '.claude' / 'plugins' / 'store').glob('smart-compact_inline-*.json'))
        cmd_arms(a)
    elif a.cmd == 'regrade':
        regrade(a.dir)
    else:
        report(a.dir)


if __name__ == '__main__':
    main()
