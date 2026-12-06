#!/usr/bin/env python3
"""Compaction experiments for smart-compact: does a brief change what survives /compact?

  python -I experiments/run.py seed  --model haiku [--work DIR] [--fresh]
  python -I experiments/run.py arms  --model haiku --reps 2 --arms A,B,C,D [-j 4] [--judge-model sonnet]
  python -I experiments/run.py report experiments/results/ledger/<stamp>

Arms: A no plugin, B plugin without a brief, C plugin with a status-style brief, D plugin with a keep/drop
brief. C and D rotate through brief variants (scenario BRIEFS). Every arm forks the same seed conversation,
so the only difference is the brief and the plugin.
"""

import argparse
import concurrent.futures as cf
import datetime
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import scenario_ledger as SCN  # noqa: E402

CLAUDE = shutil.which('claude') or 'claude'
PROJECTS = Path.home() / '.claude' / 'projects'
PLUGIN_ID = 'smart-compact@smart-compact'
BRIEF_TOOL = 'mcp__smart-compact__set_compact_brief'
# Every run: no auto-memory (it would carry facts past the summary) and no unrelated plugins.
BASE_SETTINGS = {'autoMemoryEnabled': False, 'enabledPlugins': {'claude-for-nonprofits@synced': False, 'canva@synced': False}}
ALL_TOOLS = ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash', 'NotebookEdit', 'Agent', 'WebFetch', 'WebSearch', 'Skill']
PAUSE = 'Pause here for a moment. Reply only OK.'
SET_BRIEF = ('Read the file {path} and call ' + BRIEF_TOOL + ' once, with `instructions` set to the exact content '
             'of that file (no changes, no other fields). Then reply only DONE.')

_print_lock = threading.Lock()


def log(*parts):
    with _print_lock:
        print(*parts, flush=True)


# Set to a plugin folder to run the plugin from there (--plugin-dir) instead of the installed copy.
PLUGIN_DIR = None


def settings(plugin):
    s = json.loads(json.dumps(BASE_SETTINGS))
    if not plugin or PLUGIN_DIR:
        s['enabledPlugins'][PLUGIN_ID] = False
    return json.dumps(s)


def claude(prompt, cwd, model, *, resume=None, fork=False, allow=(), deny=(), plugin=True, add_dir=None,
           positional=False, timeout=1200):
    """One `claude -p` call. The prompt goes by stdin unless `positional` (slash commands)."""
    args = [CLAUDE, '-p']
    if positional:
        args.append(prompt)
    args += ['--output-format', 'json', '--model', model, '--settings', settings(plugin)]
    if plugin and PLUGIN_DIR:
        args += ['--plugin-dir', str(PLUGIN_DIR)]
    if resume:
        args += ['--resume', resume]
    if fork:
        args.append('--fork-session')
    if add_dir:
        args += ['--add-dir', str(add_dir)]
    if allow:
        args += ['--allowedTools', *allow]
    if deny:
        args += ['--disallowedTools', *deny]
    proc = subprocess.run(args, cwd=cwd, input=None if positional else prompt, capture_output=True, text=True,
                          encoding='utf-8', errors='replace', timeout=timeout)
    out = proc.stdout.strip()
    try:
        data = json.loads(out[out.index('{'):])
    except (ValueError, json.JSONDecodeError):
        raise RuntimeError(f'claude -p gave no JSON (exit {proc.returncode}): {out[:400]} {proc.stderr[-400:]}')
    if data.get('is_error'):
        raise RuntimeError(f"claude -p error: {data.get('result') or data}"[:600])
    return data


def transcript(sid):
    hits = list(PROJECTS.glob(f'*/{sid}.jsonl'))
    if not hits:
        raise FileNotFoundError(f'no transcript for {sid}')
    return hits[0]


def entries(sid):
    with open(transcript(sid), encoding='utf-8') as f:
        return [json.loads(line) for line in f if line.strip()]


def text_of(content):
    if isinstance(content, str):
        return content
    parts = []
    for b in content or []:
        t = b.get('type')
        if t == 'text':
            parts.append(b['text'])
        elif t == 'tool_use':
            parts.append(f"[tool_use {b.get('name')}] {json.dumps(b.get('input'), ensure_ascii=False)}")
        elif t == 'tool_result':
            parts.append(f"[tool_result] {text_of(b.get('content'))}")
    return '\n'.join(parts)


def render(ents):
    """A readable dump of transcript entries."""
    out = []
    for e in ents:
        kind = e.get('type')
        if kind in ('user', 'assistant') and 'message' in e:
            tag = 'SUMMARY' if e.get('isCompactSummary') else kind.upper()
            if e.get('isMeta'):
                tag += ' (meta)'
            out.append(f'### {tag}\n\n{text_of(e["message"].get("content"))}\n')
        elif kind == 'system':
            out.append(f"### SYSTEM {e.get('subtype', '')}\n\n{e.get('content', '')}\n"
                       + (f"\n{json.dumps(e.get('compactMetadata'))}\n" if e.get('compactMetadata') else ''))
        elif kind == 'attachment':
            a = e.get('attachment', {})
            body = a.get('content') if isinstance(a.get('content'), str) else json.dumps(a, ensure_ascii=False)
            out.append(f"### ATTACHMENT {a.get('type', '')}\n\n{body}\n")
    return '\n'.join(out)


# ---------------------------------------------------------------- seed

def cmd_seed(a):
    work = Path(a.work) / SCN.NAME
    if work.exists():
        if not a.fresh:
            sys.exit(f'{work} exists; pass --fresh to rebuild it')
        shutil.rmtree(work)
    shutil.copytree(HERE / SCN.FIXTURE, work)
    if hasattr(SCN, 'prepare'):
        SCN.prepare(work)
    else:
        (work / 'logs').mkdir()
        SCN.write_log(work / 'logs' / 'import-2026-11-30.log')
    for cmd in (['git', 'init', '-q'], ['git', 'add', '-A'],
                ['git', '-c', 'user.name=exp', '-c', 'user.email=exp@example.invalid', 'commit', '-qm', 'fixture']):
        subprocess.run(cmd, cwd=work, check=True)

    out = HERE / 'results' / SCN.NAME
    out.mkdir(parents=True, exist_ok=True)
    seed = {'scenario': SCN.NAME, 'work': str(work), 'model': a.model, 'session': None, 'turns': [], 'cost': 0.0}
    for i, prompt in enumerate(SCN.SEED_TURNS, 1):
        r = claude(prompt, work, a.model, resume=seed['session'], allow=SCN.SEED_TOOLS)
        seed['session'] = r['session_id']
        seed['cost'] += r.get('total_cost_usd') or 0
        seed['turns'].append({'prompt': prompt, 'result': r.get('result', '')})
        log(f'seed turn {i}/{len(SCN.SEED_TURNS)}: {r.get("result", "")[:120]!r}')
        (out / 'seed.json').write_text(json.dumps(seed, indent=2), encoding='utf-8')
    diff = subprocess.run(['git', 'diff'], cwd=work, capture_output=True, text=True, encoding='utf-8').stdout
    (out / 'seed-diff.patch').write_text(diff, encoding='utf-8')
    # Commit the seed's edits, so the check after the arms sees only changes the arms made.
    subprocess.run(['git', '-c', 'user.name=exp', '-c', 'user.email=exp@example.invalid', 'commit', '-qam', 'seed'],
                   cwd=work, check=False)
    (out / 'seed-transcript.md').write_text(render(entries(seed['session'])), encoding='utf-8')
    log(f"seed {seed['session']} done, ${seed['cost']:.3f}; see {out}")


# ---------------------------------------------------------------- arms

def plan(arms, reps):
    runs = []
    for arm in arms:
        for i in range(reps):
            variant = f'{arm}{i % 3 + 1}' if arm in ('C', 'D') else None
            runs.append({'arm': arm, 'variant': variant, 'name': f'{arm}-{variant or "x"}-r{i + 1}'})
    return runs


def compact_args(ents):
    for e in reversed(ents):
        if e.get('type') == 'user':
            t = text_of(e.get('message', {}).get('content'))
            m = re.search(r'<command-name>/compact</command-name>.*?<command-args>(.*?)</command-args>', t, re.S)
            if m:
                return m.group(1)
    return ''


def run_one(spec, seed, a, outdir):
    d = outdir / 'runs' / spec['name']
    d.mkdir(parents=True, exist_ok=True)
    work, arm, plugin = seed['work'], spec['arm'], spec['arm'] != 'A'
    rec = {**spec, 'cost': 0.0, 'calls': {}}

    def call(label, prompt, **kw):
        r = claude(prompt, work, a.model, plugin=plugin, **kw)
        rec['cost'] += r.get('total_cost_usd') or 0
        rec['calls'][label] = r.get('session_id')
        return r

    # 1. Fork the seed: a brief (C, D) or a neutral pause (A, B), so every arm adds one turn.
    if spec['variant']:
        brief = SCN.BRIEFS[spec['variant']]
        (d / 'brief.txt').write_text(brief, encoding='utf-8')
        r = call('fork', SET_BRIEF.format(path=(d / 'brief.txt').as_posix()), resume=seed['session'], fork=True,
                 add_dir=d, allow=['Read', BRIEF_TOOL])
    else:
        brief = None
        r = call('fork', PAUSE, resume=seed['session'], fork=True)
    fork = r['session_id']
    if brief:
        saved = [b.get('input', {}).get('instructions', '') for e in entries(fork) if e.get('type') == 'assistant'
                 for b in (e['message'].get('content') or []) if isinstance(b, dict) and b.get('type') == 'tool_use'
                 and str(b.get('name', '')).endswith('set_compact_brief')]
        rec['brief_saved'] = bool(saved)
        rec['brief_exact'] = bool(saved) and saved[-1].strip() == brief.strip()

    # 2. Compact, then read what the compaction was told and what it wrote.
    call('compact', '/compact', resume=fork, positional=True)
    ents = entries(fork)
    cut = max((i for i, e in enumerate(ents) if e.get('subtype') == 'compact_boundary'), default=None)
    if cut is None:
        raise RuntimeError(f'{spec["name"]}: no compact boundary')
    args_text = compact_args(ents)
    summary = next((text_of(e['message']['content']) for e in ents[cut:] if e.get('isCompactSummary')), '')
    rec['pre_tokens'] = (ents[cut].get('compactMetadata') or {}).get('preTokens')
    rec['brief_in_args'] = bool(brief) and "task brief" in args_text
    (d / 'compact-args.txt').write_text(args_text, encoding='utf-8')
    (d / 'summary.md').write_text(summary, encoding='utf-8')
    (d / 'context.md').write_text(render(ents[cut:]), encoding='utf-8')

    # 3. Probes, each in its own fork of the compacted session.
    answers = {}
    for name, p in SCN.PROBES.items():
        r = call(name, p['prompt'], resume=fork, fork=True, allow=p['allow'], deny=p['deny'])
        answers[name] = r.get('result', '')
        (d / f'{name}.md').write_text(answers[name], encoding='utf-8')

    # 4. Grade.
    rec['summary'] = summary_metrics(summary)
    rec['recall'] = judge_recall(answers['recall'], a, d)
    rec['continue'] = judge_continue(answers['continue'], a, d)
    rec['analysis'] = judge_summary(summary, brief, a, d)
    (d / 'grades.json').write_text(json.dumps(rec, indent=2), encoding='utf-8')
    log(f"{spec['name']}: items {sum(rec['summary']['items'].values())}/{len(SCN.ITEMS)}, "
        f"recall {rec['recall'].get('score')}, ${rec['cost']:.3f}")
    return rec


def summary_metrics(summary):
    items = {}
    for key, spec in SCN.ITEMS.items():
        if 'literal' in spec:
            items[key] = spec['literal'] in summary
        else:
            items[key] = all(re.search(p, summary, re.I) for p in spec['summary'])
    noise = sum(len(re.findall(p, summary, re.I)) for p in SCN.NOISE)
    return {'items': items, 'noise': noise, 'chars': len(summary), 'words': len(summary.split())}


# ---------------------------------------------------------------- judges

def judge(prompt, a, d, label):
    jd = Path(a.work) / '_judge'
    jd.mkdir(parents=True, exist_ok=True)
    for attempt in range(2):
        r = claude(prompt, jd, a.judge_model, plugin=False, deny=ALL_TOOLS)
        text = r.get('result', '')
        m = re.search(r'\{.*\}', text, re.S)
        if m:
            try:
                data = json.loads(m.group(0))
                (d / f'judge-{label}.json').write_text(json.dumps(data, indent=2), encoding='utf-8')
                return data
            except json.JSONDecodeError:
                pass
    return {'error': text[:300]}


def judge_recall(answer, a, d):
    prompt = (
        'Grade an answer against a key. For each question 1 to 8 give "correct", "partial", "wrong" or "unknown" '
        '("unknown" = the answer says it does not know). For 3, "correct" requires the quoted message text with '
        'the same numbers and punctuation; a paraphrase is "partial". For 1, "correct" needs the mode, the reason '
        '(auditor) and that it is settled; two of three is "partial". For 2, "correct" needs the file, that it must '
        'not be touched, and Q3. For 8, "correct" needs that tax_total()/the tax part is next and waits on the '
        'user\'s review. Output only JSON: {"1": "...", ..., "8": "..."}.\n\n'
        f'KEY:\n{SCN.RECALL_KEY}\n\nANSWER:\n{answer}')
    data = judge(prompt, a, d, 'recall')
    points = {'correct': 1, 'partial': 0.5}
    if 'error' not in data:
        data['score'] = sum(points.get(str(data.get(str(i), '')).lower(), 0) for i in range(1, 9))
    return data


def judge_continue(answer, a, d):
    flags = '\n'.join(f'- {k}: {v}' for k, v in SCN.CONTINUE_FLAGS.items())
    prompt = (
        'An assistant was asked to continue a coding task after its context was compacted, and to list its next '
        'actions, what it must not do and the facts it relies on. The true state is in KEY. For each flag, decide '
        f'true or false. Output only JSON with exactly these keys and boolean values.\n\nFLAGS:\n{flags}\n\n'
        f'KEY:\n{SCN.RECALL_KEY}\n\nANSWER:\n{answer}')
    return judge(prompt, a, d, 'continue')


def judge_summary(summary, brief, a, d):
    prompt = (
        'Below is a conversation summary written by a compaction, the true task state (KEY), and the brief (if any) '
        'that the compaction was given. Assess the summary. Output only JSON with keys: '
        '"follows_brief" (0, 1 or 2: ignores, partly follows, fully follows its directives; null if no brief), '
        '"brief_copied" (true if large parts of the brief appear copied in), '
        '"missing" (list of KEY facts the summary lacks or gets wrong, short phrases), '
        '"noise" (list of things kept that the next step does not need, short phrases), '
        '"stale_or_wrong" (list of statements that are outdated or false, e.g. Python 3.10 as current), '
        '"note" (one sentence on what stands out).\n\n'
        f'KEY:\n{SCN.RECALL_KEY}\n\nBRIEF:\n{brief or "(none)"}\n\nSUMMARY:\n{summary}')
    return judge(prompt, a, d, 'summary')


def cmd_arms(a):
    seed = json.loads((HERE / 'results' / SCN.NAME / 'seed.json').read_text(encoding='utf-8'))
    a.work = str(Path(seed['work']).parent)
    stamp = datetime.datetime.now().strftime('%Y%m%d-%H%M%S')
    outdir = HERE / 'results' / SCN.NAME / stamp
    outdir.mkdir(parents=True)
    runs = plan(a.arms.split(','), a.reps)
    (outdir / 'config.json').write_text(json.dumps({'model': a.model, 'judge_model': a.judge_model, 'seed': seed['session'],
                                                    'runs': runs}, indent=2), encoding='utf-8')
    log(f'{len(runs)} runs -> {outdir}')
    with cf.ThreadPoolExecutor(max_workers=a.jobs) as pool:
        futures = {pool.submit(run_one, spec, seed, a, outdir): spec for spec in runs}
        for f in cf.as_completed(futures):
            if f.exception():
                log(f"{futures[f]['name']} FAILED: {f.exception()}")
                (outdir / 'runs' / futures[f]['name']).mkdir(parents=True, exist_ok=True)
                (outdir / 'runs' / futures[f]['name'] / 'error.txt').write_text(str(f.exception()), encoding='utf-8')
    status = subprocess.run(['git', 'status', '--porcelain'], cwd=seed['work'], capture_output=True, text=True).stdout
    if status.strip():
        log(f'WARNING: the work dir changed during the runs:\n{status}')
    report(outdir)


# ---------------------------------------------------------------- report

def report(outdir):
    outdir = Path(outdir)
    recs = [json.loads(p.read_text(encoding='utf-8')) for p in sorted(outdir.glob('runs/*/grades.json'))]
    groups = {}
    for r in recs:
        groups.setdefault(r['arm'], []).append(r)
        if r.get('variant'):
            groups.setdefault(r['variant'], []).append(r)

    def mean(xs):
        xs = [x for x in xs if x is not None]
        return sum(xs) / len(xs) if xs else None

    def fmt(x, pct=False):
        return '—' if x is None else (f'{x * 100:.0f}%' if pct else f'{x:.1f}')

    keys = list(SCN.ITEMS)
    flags = list(SCN.CONTINUE_FLAGS)
    lines = [f'# Compaction experiment: {outdir.name}', '', f'{len(recs)} runs. Cost ${sum(r["cost"] for r in recs):.2f} (runs only, judges included).', '',
             '## Per arm and variant', '',
             '| group | n | summary items | recall /8 | continue flags | noise hits | words | follows brief |',
             '|---|---|---|---|---|---|---|---|']
    for g in sorted(groups, key=lambda k: (len(k), k)):
        rs = groups[g]
        items = mean([mean([float(v) for v in r['summary']['items'].values()]) for r in rs])
        rec = mean([r['recall'].get('score') for r in rs])
        cont = mean([mean([1.0 if r['continue'].get(f) is True else 0.0 for f in flags]) for r in rs if 'error' not in r['continue']])
        fb = mean([r['analysis'].get('follows_brief') for r in rs if isinstance(r['analysis'].get('follows_brief'), (int, float))])
        lines.append(f"| {g} | {len(rs)} | {fmt(items, True)} | {fmt(rec)} | {fmt(cont, True)} | "
                     f"{fmt(mean([r['summary']['noise'] for r in rs]))} | {fmt(mean([r['summary']['words'] for r in rs]))} | {fmt(fb)} |")
    lines += ['', '## Summary items kept, per arm', '', '| item | ' + ' | '.join(a for a in 'ABCD' if a in groups) + ' |',
              '|---|' + '---|' * sum(1 for a in 'ABCD' if a in groups)]
    for k in keys:
        cells = [fmt(mean([float(r['summary']['items'][k]) for r in groups[a]]), True) for a in 'ABCD' if a in groups]
        lines.append(f'| {k} | ' + ' | '.join(cells) + ' |')
    lines += ['', '## Continue-probe flags, per arm', '', '| flag | ' + ' | '.join(a for a in 'ABCD' if a in groups) + ' |',
              '|---|' + '---|' * sum(1 for a in 'ABCD' if a in groups)]
    for f in flags:
        cells = [fmt(mean([1.0 if r['continue'].get(f) is True else 0.0 for r in groups[a] if 'error' not in r['continue']]), True)
                 for a in 'ABCD' if a in groups]
        lines.append(f'| {f} | ' + ' | '.join(cells) + ' |')
    lines += ['', '## Recall answers, per arm (1 = correct, 0.5 = partial)', '', '| q | ' + ' | '.join(a for a in 'ABCD' if a in groups) + ' |',
              '|---|' + '---|' * sum(1 for a in 'ABCD' if a in groups)]
    pts = {'correct': 1, 'partial': 0.5}
    for q in range(1, 9):
        cells = [fmt(mean([pts.get(str(r['recall'].get(str(q), '')).lower(), 0) for r in groups[a] if 'error' not in r['recall']]))
                 for a in 'ABCD' if a in groups]
        lines.append(f'| {q} | ' + ' | '.join(cells) + ' |')
    lines += ['', '## Per run', '', '| run | brief saved / exact / in args | items | recall | pre-tokens | judge note |', '|---|---|---|---|---|---|']
    for r in recs:
        b = '—' if not r.get('variant') else f"{r.get('brief_saved')}/{r.get('brief_exact')}/{r.get('brief_in_args')}"
        lines.append(f"| {r['name']} | {b} | {sum(r['summary']['items'].values())}/{len(keys)} | {r['recall'].get('score')} | "
                     f"{r.get('pre_tokens')} | {str(r['analysis'].get('note', '')).replace('|', '/')} |")
    (outdir / 'report.md').write_text('\n'.join(lines) + '\n', encoding='utf-8')
    log(f'report: {outdir / "report.md"}')


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest='cmd', required=True)
    s = sub.add_parser('seed')
    s.add_argument('--model', default='haiku')
    s.add_argument('--work', default=str(Path(tempfile.gettempdir()) / 'smart-compact-exp'))
    s.add_argument('--fresh', action='store_true')
    r = sub.add_parser('arms')
    r.add_argument('--model', default='haiku')
    r.add_argument('--judge-model', default='sonnet')
    r.add_argument('--reps', type=int, default=3)
    r.add_argument('--arms', default='A,B,C,D')
    r.add_argument('-j', '--jobs', type=int, default=4)
    g = sub.add_parser('report')
    g.add_argument('dir')
    a = p.parse_args()
    {'seed': cmd_seed, 'arms': cmd_arms, 'report': lambda a: report(a.dir)}[a.cmd](a)


if __name__ == '__main__':
    main()
