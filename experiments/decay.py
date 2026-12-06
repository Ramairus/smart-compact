#!/usr/bin/env python3
"""Do facts survive repeated autocompaction, and does a brief help? (scenario_decay)

  python -I experiments/decay.py seed --model haiku [--work DIR] [--fresh]
  python -I experiments/decay.py arms --model haiku --reps 3 [--arms A,B,P] [-j 3]
  python -I experiments/decay.py report experiments/results/decay/<stamp>

The seed holds phase 1's items and filler, just under the autocompact window. Each run copies it, then with
CLAUDE_CODE_AUTO_COMPACT_WINDOW=100000 it reads filler until autocompact fires, plants phase 2's items, fills
until the second autocompact, plants phase 3's, fills until the third, and is probed. Arms:
  A  no plugin
  B  plugin, no brief
  P  plugin, a pointer brief naming every item planted so far, written into the plugin store before each
     phase's filler (P1 terse, P2 character for character, P3 with a reason)
Every summary is graded for the items planted before it, so phase-1 items are graded three times.
"""

import argparse
import concurrent.futures as cf
import datetime
import json
import os
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import run as R  # noqa: E402
import verbatim as V  # noqa: E402
import scenario_decay as SCN  # noqa: E402

WINDOW = '100000'
MAX_FILL = 5


def context_tokens(result):
    """The context size of a call's last request, from its usage."""
    it = (result.get('usage') or {}).get('iterations') or []
    if not it:
        return None
    last = it[-1]
    return sum(last.get(k) or 0 for k in ('input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens'))


def grade(text):
    """Every item of every phase, graded against text."""
    text = text.replace('\r\n', '\n')
    lt = V.loose(text)
    out = {}
    for p in SCN.PHASES:
        for key, it in SCN.items(p).items():
            if it['kind'] == 'line':
                out[key] = {'ok': it['text'] in text, 'loose': V.loose(it['text']) in lt}
            elif it['kind'] == 'block':
                exact = it['text'] in text or V.dedent_lines(it['text']) in V.dedent_lines(text)
                nums = sum(bool(re.search(rf'(?<![\d.]){re.escape(n)}(?![\d])', text)) for n in it['numbers'])
                out[key] = {'ok': exact, 'loose': V.loose(it['text']) in lt, 'numbers': nums, 'of': len(it['numbers'])}
            else:
                hits = sum(t in text for t in it['tokens'])
                out[key] = {'ok': hits == len(it['tokens']), 'loose': hits == len(it['tokens']), 'hits': hits}
    return out


def boundaries(sid):
    return [i for i, e in enumerate(R.entries(sid)) if e.get('subtype') == 'compact_boundary']


def assistant_text(ents):
    return '\n'.join(R.text_of(e['message'].get('content')) for e in ents
                     if e.get('type') == 'assistant' and 'message' in e).replace('\r\n', '\n')


def run_one(spec, seed, a, outdir, made):
    d = outdir / 'runs' / spec['name']
    d.mkdir(parents=True, exist_ok=True)
    arm, variant = spec['arm'], spec['variant']
    plugin = arm != 'A'
    rec = {**spec, 'cost': 0.0, 'phases': {}, 'calls': 0}
    sid = V.fork(seed['session'])
    made.append(sid)
    rec['session'] = sid
    noise = iter(range(max(SCN.SEED_NOISE) + 1, SCN.NOISE_FILES + 1))

    def say(prompt, **kw):
        r = R.claude(prompt, seed['work'], a.model, resume=sid, plugin=plugin, allow=SCN.TOOLS, **kw)
        rec['cost'] += r.get('total_cost_usd') or 0
        rec['calls'] += 1
        return r

    for p in SCN.PHASES:
        ph = {'fill': 0}
        start = len(R.entries(sid))
        if p > 1:
            for t in SCN.plant_turns(p):
                say(t)
        if arm == 'P':
            text = SCN.brief(variant, p)
            (d / f'brief-{p}.txt').write_text(text, encoding='utf-8')
            V.inject_brief(sid, text)
        while len(boundaries(sid)) < p and ph['fill'] < MAX_FILL:
            r = say(SCN.noise_turn(next(noise)))
            ph['fill'] += 1
            ph['context'] = context_tokens(r)
        ents = R.entries(sid)
        cuts = boundaries(sid)
        if len(cuts) < p:
            raise RuntimeError(f'{spec["name"]}: no autocompact in phase {p} after {ph["fill"]} filler turns')
        cut = cuts[p - 1]
        meta = ents[cut].get('compactMetadata') or {}
        ph.update(trigger=meta.get('trigger'), pre=meta.get('preTokens'), post=meta.get('postTokens'))
        summary = next((R.text_of(e['message']['content']) for e in ents[cut:] if e.get('isCompactSummary')), '')
        (d / f'summary-{p}.md').write_text(summary, encoding='utf-8')
        end = cuts[p] if len(cuts) > p else len(ents)
        (d / f'context-{p}.md').write_text(R.render(ents[cut:end]), encoding='utf-8')
        before = R.render(ents[:cut])
        ph['plugin_note'] = before.count('[smart-compact] Instructions')
        ph['brief_seen'] = arm == 'P' and SCN.brief(variant, p)[:60] in before
        g = grade(summary)
        ph['summary'] = {k: v for k, v in g.items() if int(k[1]) <= p}
        ph['words'] = len(summary.split())
        # Did Claude repeat this phase's output-only line, or quote the line it was asked to?
        said = assistant_text(ents[start:cut])
        ph['echo'] = {'out_line': SCN.PHASES[p]['warn'] in said, 'out_echo': SCN.PHASES[p]['elapsed'] in said}
        ph['self_briefs'] = sum(1 for e in ents[start:cut] if e.get('type') == 'assistant'
                                for b in (e['message'].get('content') or []) if isinstance(b, dict)
                                and str(b.get('name', '')).endswith('set_compact_brief'))
        rec['phases'][p] = ph
        R.log(f"{spec['name']} phase {p}: compacted ({ph['trigger']}, {ph['pre']}->{ph['post']}), "
              f"summary {sum(v['ok'] for v in ph['summary'].values())}/{len(ph['summary'])}")

    pr = R.claude(SCN.probe(), seed['work'], a.model, resume=sid, fork=True, plugin=plugin, deny=SCN.PROBE_DENY)
    rec['cost'] += pr.get('total_cost_usd') or 0
    made.append(pr.get('session_id'))
    (d / 'probe.md').write_text(pr.get('result', ''), encoding='utf-8')
    rec['probe'] = grade(pr.get('result', ''))
    rec['probe_na'] = pr.get('result', '').count('NOT AVAILABLE')
    (d / 'transcript.md').write_text(R.render(R.entries(sid)), encoding='utf-8')
    (d / 'grades.json').write_text(json.dumps(rec, indent=2), encoding='utf-8')
    R.log(f"{spec['name']}: probe {sum(v['ok'] for v in rec['probe'].values())}/18, ${rec['cost']:.2f}")
    return rec


def plan(arms, reps):
    return [{'arm': arm, 'variant': f'P{i % 3 + 1}' if arm == 'P' else None,
             'name': f'{arm}-{"P" + str(i % 3 + 1) if arm == "P" else "x"}-r{i + 1}'}
            for arm in arms for i in range(reps)]


def cmd_arms(a):
    seed = json.loads((HERE / 'results' / SCN.NAME / 'seed.json').read_text(encoding='utf-8'))
    os.environ['CLAUDE_CODE_AUTO_COMPACT_WINDOW'] = WINDOW
    stamp = datetime.datetime.now().strftime('%Y%m%d-%H%M%S')
    outdir = HERE / 'results' / SCN.NAME / stamp
    outdir.mkdir(parents=True)
    runs = plan(a.arms.split(','), a.reps)
    (outdir / 'config.json').write_text(json.dumps({'model': a.model, 'seed': seed['session'], 'window': WINDOW,
                                                    'runs': runs}, indent=2), encoding='utf-8')
    R.log(f'{len(runs)} runs -> {outdir}')
    made = []
    try:
        with cf.ThreadPoolExecutor(max_workers=a.jobs) as pool:
            futures = {pool.submit(run_one, s, seed, a, outdir, made): s for s in runs}
            for f in cf.as_completed(futures):
                if f.exception():
                    name = futures[f]['name']
                    R.log(f'{name} FAILED: {f.exception()}')
                    (outdir / 'runs' / name).mkdir(parents=True, exist_ok=True)
                    (outdir / 'runs' / name / 'error.txt').write_text(str(f.exception()), encoding='utf-8')
    finally:
        V.drop_keys([s for s in made if s])
    report(outdir)


def report(outdir):
    outdir = Path(outdir)
    recs = [json.loads(p.read_text(encoding='utf-8')) for p in sorted(outdir.glob('runs/*/grades.json'))]
    arms = [x for x in 'ABP' if any(r['arm'] == x for r in recs)]
    by = {x: [r for r in recs if r['arm'] == x] for x in arms}

    def rate(rs, f):
        vals = [f(r) for r in rs]
        vals = [v for v in vals if v is not None]
        return f'{sum(vals) / len(vals) * 100:.0f}%' if vals else '—'

    L = [f'# Decay experiment: {outdir.name}', '', f'{len(recs)} runs, ${sum(r["cost"] for r in recs):.2f}.', '',
         '## Items kept per summary, by how many compactions they had been through', '',
         'Rate of phase-p items kept exactly in summary k (k - p + 1 = compactions survived).', '',
         '| compactions survived | ' + ' | '.join(arms) + ' |', '|---|' + '---|' * len(arms)]
    for n in (1, 2, 3):
        cells = []
        for x in arms:
            vals = [v['ok'] for r in by[x] for k, ph in r['phases'].items() for key, v in ph['summary'].items()
                    if int(k) - int(key[1]) + 1 == n]
            cells.append(f'{sum(vals) / len(vals) * 100:.0f}% ({len(vals)})' if vals else '—')
        L.append(f'| {n} | ' + ' | '.join(cells) + ' |')
    L += ['', '## By item kind, final summary (after the third compaction), all phases', '',
          '| kind | ' + ' | '.join(arms) + ' |', '|---|' + '---|' * len(arms)]
    for kind in SCN.KINDS:
        cells = [rate([r for r in by[x]], lambda r, kind=kind: sum(r['phases']['3']['summary'][f'p{p}.{kind}']['ok'] for p in (1, 2, 3)) / 3
                      if '3' in r['phases'] else None) for x in arms]
        L.append(f'| {kind} | ' + ' | '.join(cells) + ' |')
    L += ['', '## By item kind and phase, final summary', '', '| item | ' + ' | '.join(arms) + ' |', '|---|' + '---|' * len(arms)]
    for p in (1, 2, 3):
        for kind in SCN.KINDS:
            key = f'p{p}.{kind}'
            cells = [rate(by[x], lambda r, key=key: float(r['phases']['3']['summary'][key]['ok']) if '3' in r['phases'] else None) for x in arms]
            L.append(f'| {key} | ' + ' | '.join(cells) + ' |')
    L += ['', '## Probe after the third compaction (quote exactly, no tools)', '', '| kind | ' + ' | '.join(arms) + ' |', '|---|' + '---|' * len(arms)]
    for kind in SCN.KINDS:
        cells = [rate(by[x], lambda r, kind=kind: sum(r['probe'][f'p{p}.{kind}']['ok'] for p in (1, 2, 3)) / 3) for x in arms]
        L.append(f'| {kind} | ' + ' | '.join(cells) + ' |')
    L += ['', '## Per run', '', '| run | summaries kept (1, 2, 3) | probe | NOT AVAILABLE | words (1, 2, 3) | brief seen | plugin notes | self briefs | echo out_line | compactions (pre->post) |',
          '|---|---|---|---|---|---|---|---|---|---|']
    for r in recs:
        ph = [r['phases'].get(str(p), {}) for p in (1, 2, 3)]
        kept = ', '.join(f"{sum(v['ok'] for v in x.get('summary', {}).values())}/{len(x.get('summary', {}))}" for x in ph)
        L.append(f"| {r['name']} | {kept} | {sum(v['ok'] for v in r['probe'].values())}/18 | {r['probe_na']} | "
                 f"{', '.join(str(x.get('words')) for x in ph)} | {', '.join(str(x.get('brief_seen')) for x in ph)} | "
                 f"{', '.join(str(x.get('plugin_note')) for x in ph)} | {sum(x.get('self_briefs', 0) for x in ph)} | "
                 f"{', '.join(str(x.get('echo', {}).get('out_line')) for x in ph)} | "
                 f"{', '.join(f'{x.get(chr(112) + chr(114) + chr(101))}->{x.get(chr(112) + chr(111) + chr(115) + chr(116))}' for x in ph)} |")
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
    r.add_argument('--arms', default='A,B,P')
    r.add_argument('-j', '--jobs', type=int, default=3)
    g = sub.add_parser('report')
    g.add_argument('dir')
    a = p.parse_args()
    if a.cmd == 'seed':
        os.environ.pop('CLAUDE_CODE_AUTO_COMPACT_WINDOW', None)
        R.SCN = SCN
        R.cmd_seed(a)
        seed = json.loads((HERE / 'results' / SCN.NAME / 'seed.json').read_text(encoding='utf-8'))
        print('seed context tokens (last call):', context_tokens(R.claude('Reply only OK.', seed['work'], a.model,
              resume=seed['session'], fork=True, plugin=False, deny=SCN.PROBE_DENY)))
    elif a.cmd == 'arms':
        cmd_arms(a)
    else:
        report(a.dir)


if __name__ == '__main__':
    main()
