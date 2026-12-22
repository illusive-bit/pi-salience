# pi-salience

Dynamic attention-shaping and context spotlighting for the pi coding agent.

Long agent sessions flood the context window with noisy tool outputs and cause
constraint drift ("lost in the middle"). `pi-salience` tracks active
constraints, mid-session overrides, and discovered invariants, then projects
them into a compact, case-preserving spotlight at the tail of the context
window right before each LLM call — preserving KV prefix-cache hits while
steering attention and reducing wasted reasoning tokens.

## Install

From a clone of this repo:

```bash
ln -s "$PWD/salience.ts" ~/.pi/agent/extensions/salience.ts
```

Then run `/reload` in pi. To try it without installing:

```bash
pi -e ./salience.ts
```

## How it works

Pins enter the spotlight in three ways:

1. **Zero-tax automatic extraction (`auto_adaptive`, default):** Deterministically
   scans user messages for explicit constraints and mid-session overrides
   (`OVERRIDE`, `NEVER`, `changed X to Y`, etc.) in `<1ms` with zero extra LLM
   calls, ignoring archived/legacy decoy blocks.
2. **Model-chosen pins (`salience_focus` tool):** The model can pin, update
   (with `supersedes`), or drop buried code-level discoveries on demand.
3. **Manual commands (`/salience`):** You can pin, scream, drop, or switch modes
   at any time, with a live spotlight widget above the editor.

Before each provider call, the `context` hook:
- Appends a tiered, case-preserving `<salience_spotlight>` block to the latest
  turn (preserving KV prefix cache for all earlier turns).
- Formats overrides contrastively (`[DO NOT USE SUPERSEDED: ...]`) and includes
  a source-code verification guardrail to resist stale or conflicting pins.
- Engages **lossless-code repetitive-template folding** once context exceeds
  `120,000` characters (or immediately in `adaptive_rsi` mode): lines whose
  structural skeleton repeats 4+ times (log/telemetry boilerplate) are folded,
  while unique code definitions, configs, and clues are always preserved.

## Commands

- `/salience`: inspect active pins and current mode
- `/salience pin <text>`: add a high-salience anchor
- `/salience scream <text>`: add a `[!!!]` hard invariant
- `/salience drop <id>`: remove a pin
- `/salience clear`: clear all pins
- `/salience mode <mode>`: switch mode (`auto_adaptive`, `adaptive_rsi`, `adaptive_rsi_noprune`, `structured_spotlight`, `recency_scream`, `inplace_bracket`, `baseline`)
- `/salience on` / `/salience off`: enable or disable projection

CLI flag: `--salience-mode <mode>`.

## Empirical Findings (Iterative Benchmark)

The `bench/` directory contains a deterministic multi-suite benchmark (buried
constraint drift, multi-hop log flood with screaming red herrings, 350–520
competing service-mesh mutations, counter-prior ES5/DSL tasks, live multi-turn
state tracking, and anti-hijack trap resistance).

Key findings from iterative testing on a local open-weights MoE reasoning model:

- **Reasoning-token compression:** Case-preserving tail spotlighting cut
  reasoning tokens by **50%–82%** on long-context constraint & root-cause tasks
  while preserving **~99% KV prefix-cache hits** (`3×–5×` lower latency).
- **Literal ALL CAPS hurts:** Uppercasing lines in-place corrupted case-sensitive
  identifiers and dropped macro accuracy from **97% → 49%**. Tail ALL CAPS
  (`recency_scream`) caused **5× reasoning confusion** (`474` vs `94` thinking
  tokens) on subtle verification traps.
- **Lossless folding vs. naive pruning:** Keyword-only pruning deleted unpinned
  ground-truth source files (`100% → 25%` on hijack traps). Folding only
  repetitive structural templates kept trap resistance at **100%** while cutting
  noisy contexts by **27%–38%**.
- **Zero-tax extraction beats mandatory per-turn self-tagging:** Requiring the
  model to emit salience tags on every turn doubled live multi-turn thinking
  tokens; automatic extraction cut that overhead in half.

## Running Tests & Benchmarks

Unit tests (requires Node with `--experimental-strip-types`):

```bash
node --experimental-strip-types test/test-salience.ts
```

Run the benchmark suite against any OpenAI-compatible endpoint:

```bash
OPENAI_BASE_URL=http://localhost:8080/v1 \
OPENAI_MODEL=your-model-id \
OPENAI_API_KEY=local \
node --experimental-strip-types bench/runner.ts \
  --iter run1 \
  --suite v3 \
  --live false \
  --modes baseline,recency_scream,adaptive_rsi_noprune,adaptive_rsi
```

Available suites: `v1` (constraint drift, log flood, live 5-turn, trap),
`v2` (80k+ stress + live 7-turn), `v3` (semantic interference + counter-prior
ES5/DSL + twin-service hijack trap), `v4` (520-mutation cliff + metacognitive
traps + live 7-turn).

## License

MIT
