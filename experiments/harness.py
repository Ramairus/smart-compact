#!/usr/bin/env python3
"""Shared harness for the compaction benchmarks (verbatim.py, keepdrop.py).

Runs `claude -p` headless with auto-memory and unrelated plugins off, reads session transcripts, seeds a
scenario's conversation, forks it by copying its transcript (no turn added), and writes briefs straight into
the plugin's store, which the plugin restores when the session resumes.
"""

import json
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCN = None  # the scenario module; each benchmark sets it before cmd_seed

CLAUDE = shutil.which('claude') or 'claude'
PROJECTS = Path.home() / '.claude' / 'projects'
PLUGIN_ID = 'smart-compact@smart-compact'
# Every run: no auto-memory (it would carry facts past the summary) and no unrelated plugins.
BASE_SETTINGS = {'autoMemoryEnabled': False, 'enabledPlugins': {'claude-for-nonprofits@synced': False, 'canva@synced': False}}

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
    SCN.prepare(work)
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


def compact_args(ents):
    for e in reversed(ents):
        if e.get('type') == 'user':
            t = text_of(e.get('message', {}).get('content'))
            m = re.search(r'<command-name>/compact</command-name>.*?<command-args>(.*?)</command-args>', t, re.S)
            if m:
                return m.group(1)
    return ''


# ---------------------------------------------------------------- fork, brief, store

STORE = next((Path.home() / '.claude' / 'plugins' / 'store').glob('smart-compact_smart-compact-*.json'), None)
_store_lock = threading.Lock()


def fork(seed):
    """A copy of the seed session under a new id: the same conversation, no turn added."""
    src = transcript(seed)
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
