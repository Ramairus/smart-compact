# Compaction benchmarks

Two benchmarks that measure what a compaction keeps and drops, and how much a brief changes that. Each one seeds a long conversation once, then forks it by copying its transcript, so every arm compacts the identical conversation with no turn added. Briefs go straight into the plugin's store. Grading is deterministic: marker strings, no judge model.

| benchmark | question | arms | one run |
|---|---|---|---|
| `verbatim.py` | When asked, does a compaction keep text word for word: error lines, IDs, a table, JSON, a rule, a regex, a command? | A no plugin · B plugin, no brief · P brief that names the items · T brief that contains them · U native `/compact` arguments | about $0.30 |
| `keepdrop.py` | Can a brief make a compaction keep what it would lose and drop what it would keep, through two compactions? | N · B · S status-style brief · K keep only · D drop only · KD keep and drop · KN drop silently · KT keep text in the brief · U native arguments | about $1.50 |

`harness.py` holds what both share: headless `claude -p` calls with auto-memory and unrelated plugins off, transcript reading, seeding, forking, and the store helpers. The `scenario_*.py` files hold each benchmark's conversation, planted facts, briefs and markers. `fixtures/` holds the starting files.

## Running

```powershell
python -I experiments/keepdrop.py seed --model haiku
```

```powershell
python -I experiments/keepdrop.py arms --model haiku --reps 3 --arms B,KD,KN -j 5
```

```powershell
python -I experiments/keepdrop.py arms --dev --model haiku --reps 3 --arms B,KD,KN -j 5
```

- **`seed`** builds the work folder (in `%TEMP%\smart-compact-exp`) and runs the conversation once. It writes `results/<name>/seed.json`, which `arms` reuses, so seed once per model.
- **`arms`** writes `results/<name>/<stamp>/` with `report.md`, and per run: the summaries, the full post-compaction context, the `/compact` arguments, the probe answer and `grades.json`.
- **`--dev`** (keepdrop) runs the plugin from this repository instead of the installed copy, so wording changes can be measured before release.
- **Other commands:** `report <dir>` rebuilds a report, `regrade <dir>` grades saved runs again after a grading change, and `combine <out> <dirs…>` (keepdrop) reports several batches together. `verbatim.py` has the same `seed`, `arms` and `report`.

`results/` is gitignored. The baselines from December 2026 (Haiku) and their analyses are in `results/verbatim/20261205-210806/analysis.md` and `results/keepdrop/combined/analysis.md` on the machine that ran them.

## Limits

- **Manual `/compact` only.** Neither benchmark exercises autocompact or the session.compact hook route.
- **The seed's model compacts too.** A seed made with Haiku measures Haiku's summaries.
- **Small samples.** A single run says little, because baselines are bimodal (the same arm keeps a list in one run and drops it in the next). Use 3 or more runs per arm.
