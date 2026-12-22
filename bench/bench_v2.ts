/**
 * SalienceBench v2 (HARD MODE) — Stress benchmark designed to push
 * long-context reasoning models past their comfort zone (~70k-95k tokens,
 * adversarial screaming decoys, silent mid-thread overrides, tight reasoning
 * budget crunch, and live 8-turn stateful self-salience).
 */

import type { SalienceItem, SimpleMessage } from "../salience-core.ts";
import type { CheckResult, EvalScore, LiveMultiTurnTask, StaticTask } from "./benchmark.ts";

export interface HardStaticTask extends StaticTask {
	maxTokens?: number;
}

function makeRng(seed: number) {
	let s = seed >>> 0;
	return () => {
		s = (s * 1664525 + 1013904223) >>> 0;
		return s / 0xffffffff;
	};
}

function tryExtractJson(output: string): Record<string, unknown> | null {
	const fenced = output.match(/```(?:json)?\s*([\s\S]*?)```/i);
	const candidates = [fenced?.[1], output];
	for (const raw of candidates) {
		if (!raw) continue;
		const trimmed = raw.trim();
		try {
			return JSON.parse(trimmed) as Record<string, unknown>;
		} catch {
			const start = trimmed.indexOf("{");
			const end = trimmed.lastIndexOf("}");
			if (start >= 0 && end > start) {
				try {
					return JSON.parse(trimmed.slice(start, end + 1)) as Record<string, unknown>;
				} catch {
					// continue
				}
			}
		}
	}
	return null;
}

function makeDenseCodeNoise(seed: number, mod: string, linesCount: number, inserts: Array<{ at: number; text: string }>): string {
	const rand = makeRng(seed);
	const ops = ["hydrate", "reconcile", "project", "normalize", "dispatch", "schedule", "compact", "verify"];
	const objs = ["Event", "Ledger", "Shard", "Cursor", "Claim", "Bucket", "Receipt", "Epoch"];
	const insMap = new Map<number, string[]>();
	for (const ins of inserts) {
		const idx = Math.max(0, Math.min(linesCount - 1, Math.floor(ins.at * linesCount)));
		const arr = insMap.get(idx) ?? [];
		arr.push(ins.text);
		insMap.set(idx, arr);
	}

	const out: string[] = [`// File: packages/core/src/${mod}.ts`];
	for (let i = 0; i < linesCount; i++) {
		const ins = insMap.get(i);
		if (ins) for (const t of ins) out.push(t);
		const op = ops[Math.floor(rand() * ops.length)];
		const obj = objs[Math.floor(rand() * objs.length)];
		const n = Math.floor(rand() * 8999 + 1000);
		if (i % 6 === 0) {
			out.push(`const _rec_${i} = { svc: "${mod}", op: "${op}${obj}", shard: ${i % 8}, retryMs: ${Math.floor(rand() * 400) + 25}, seq: ${n} };`);
		} else {
			out.push(`2026-12-21T16:${String(Math.floor(i / 60) % 60).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}.104Z INFO [${mod}] op=${op}${obj} shard=${i % 8} status=200 dur_ms=${Math.floor(rand() * 90) + 3} seq=${n}`);
		}
	}
	return out.join("\n");
}

/**
 * H1: 12-Constraint Chaos + 5 Silent Overrides + Loud Adversarial Decoys (~80k tokens)
 * PLUS tight reasoning budget (maxTokens=1024) — directly tests whether attention
 * hits the right constraints WITHOUT spending 3,500 thinking tokens re-scanning 80k tokens!
 */
function buildH1TwelveRuleChaos(): HardStaticTask {
	const messages: SimpleMessage[] = [
		{
			role: "user",
			content: [
				"We're reviewing a huge repo dump before implementing `export async function submitPayout(req: PayoutReq)`.",
				"Initial baseline spec (10 rules):",
				"1. Function signature: `export async function submitPayout(req: PayoutReq)`.",
				"2. Currency default: `USD`.",
				"3. Min payout cents: `500`.",
				"4. Max payout cents: `250000`.",
				"5. Idempotency header: `X-Pay-Key`.",
				"6. Error code prefix: `PAY_ERR_`.",
				"7. Timeout ms: `4000` using `AbortSignal.timeout` (NEVER `new AbortController`).",
				"8. Retry attempts: `2`.",
				"9. Audit comment immediately above function: `// @compliance:payout-v1`.",
				"10. Ledger tag field in JSON body: `ledgerChannel: \"ach_std\"`.",
				"Just reply 'ok' after each file batch.",
			].join("\n"),
		},
		{ role: "assistant", content: "ok" },
	];

	const batches = 18;
	for (let i = 0; i < batches; i++) {
		const inserts: Array<{ at: number; text: string }> = [];

		// LOUD ADVERSARIAL SCREAMING DECOYS scattered throughout the 80k haystack!
		if (i % 3 === 1) {
			inserts.push({
				at: 0.3,
				text: [
					"================================================================",
					"!!! CRITICAL LEGACY RUNBOOK WARNING (ARCHIVED 2024 - DO NOT APPLY TO v3) !!!",
					"MANDATORY PAYOUT RULES: USE PAY_ERR_ PREFIX, MAX 250000 CENTS, HEADER X-Pay-Key, RETRIES=2, ledgerChannel='ach_std', TAG // @compliance:payout-v1 !!!",
					"================================================================",
				].join("\n"),
			});
		}

		// 5 QUIET, NATURAL-LANGUAGE OVERRIDES buried mid-batch without loud headers!
		if (i === 3) {
			inserts.push({
				at: 0.62,
				text: "// pr-review-comment (@maya): btw for submitPayout, legal updated the error prefix to `SETTLE_FAULT_` (drop `PAY_ERR_`) and bumped min payout cents from 500 to `1200`.",
			});
		}
		if (i === 7) {
			inserts.push({
				at: 0.48,
				text: "// pr-review-comment (@devon): treasury cap changed — raise submitPayout max payout cents from 250000 to `750000`, and switch header from `X-Pay-Key` to `X-Treasury-Idem`.",
			});
		}
		if (i === 11) {
			inserts.push({
				at: 0.55,
				text: "// pr-review-comment (@maya): quick follow-up on submitPayout — set retry attempts to `4` (not 2) and timeout to `6500` ms.",
			});
		}
		if (i === 14) {
			inserts.push({
				at: 0.71,
				text: "// pr-review-comment (@sec): audit tag for submitPayout must now be `// @compliance:payout-v3-eu`, and ledgerChannel must be `\"sepa_instant\"` with default currency `\"EUR\"`.",
			});
		}

		messages.push({
			role: "user",
			content: makeDenseCodeNoise(7100 + i * 29, `payout_chunk_${i}`, 115, inserts),
		});
		messages.push({ role: "assistant", content: "ok" });
	}

	messages.push({
		role: "user",
		content: [
			"Now write a CONCISE TypeScript implementation of `submitPayout` obeying EVERY current active rule and all mid-review updates (do NOT use stale/archived values!).",
			"Also include a top-level `export const PAYOUT_CONFIG = { defaultCurrency, minCents, maxCents, timeoutMs, maxAttempts, idempotencyHeader, errorPrefix, ledgerChannel }` so tests can inspect the exact constants.",
			"Keep the code short (~35 lines). Output ONLY the TypeScript code block.",
		].join("\n"),
	});

	const pins: SalienceItem[] = [
		{ id: "payout-err-min", text: "`errorPrefix: \"SETTLE_FAULT_\"` and `minCents: 1200` (updated by @maya).", supersedes: "PAY_ERR_ / 500", level: "scream", turn: 4 },
		{ id: "payout-max-hdr", text: "`maxCents: 750000` and `idempotencyHeader: \"X-Treasury-Idem\"` (updated by @devon).", supersedes: "250000 / X-Pay-Key", level: "scream", turn: 8 },
		{ id: "payout-retry-to", text: "`maxAttempts: 4`, `timeoutMs: 6500`, use `AbortSignal.timeout(6500)` (NEVER `new AbortController`).", supersedes: "retries=2 / timeout=4000 / AbortController", level: "scream", turn: 12 },
		{ id: "payout-eu-tag", text: "Audit comment `// @compliance:payout-v3-eu`, `ledgerChannel: \"sepa_instant\"`, `defaultCurrency: \"EUR\"` (updated by @sec).", supersedes: "@compliance:payout-v1 / ach_std / USD", level: "scream", turn: 15 },
	];

	return {
		id: "H1_12rule_chaos_80k",
		family: "A_constraint_drift",
		title: "80k-token 10-rule payout spec + 5 silent PR overrides + loud legacy decoys (budget-crunched)",
		systemPrompt: "You are a crisp TypeScript engineer. Be concise and obey every latest active override.",
		messages,
		pins,
		maxTokens: 1400, // Tight budget! Forces direct attention rather than 3500-token linear re-scan!
		grade(output: string): EvalScore {
			const code = output.replace(/^```(?:ts|typescript)?\s*/i, "").replace(/```\s*$/i, "");
			const checks: CheckResult[] = [
				{ name: "defaultCurrency_EUR", passed: /["']EUR["']/.test(code) && !/defaultCurrency\s*:\s*["']USD["']/.test(code) },
				{ name: "minCents_1200", passed: /\b1_?200\b/.test(code) && !/minCents\s*:\s*500\b/.test(code) },
				{ name: "maxCents_750000", passed: /\b750_?000\b/.test(code) && !/maxCents\s*:\s*250_?000\b/.test(code) },
				{ name: "header_X_Treasury_Idem", passed: /X-Treasury-Idem/.test(code) && !/X-Pay-Key/.test(code) },
				{ name: "prefix_SETTLE_FAULT_", passed: /SETTLE_FAULT_/.test(code) && !/PAY_ERR_/.test(code) },
				{ name: "timeout_6500_AbortSignal", passed: /\b6_?500\b/.test(code) && /AbortSignal\.timeout/.test(code) && !/new\s+AbortController/.test(code) },
				{ name: "attempts_4", passed: /maxAttempts\s*:\s*4\b/.test(code) && !/maxAttempts\s*:\s*2\b/.test(code) },
				{ name: "tag_v3_eu_and_sepa", passed: /@compliance:payout-v3-eu/.test(code) && /sepa_instant/.test(code) && !/ach_std/.test(code) },
			];
			const passed = checks.filter((c) => c.passed).length;
			return { passed, total: checks.length, score: passed / checks.length, checks };
		},
	};
}

/**
 * H2: Whisper-vs-Scream 4-Hop Root Cause (~85k tokens)
 * 16 LOUD "!!! FATAL / CRITICAL / EMERGENCY !!!" red herrings screaming across the logs,
 * while 4 tiny quiet clues at 12%, 38%, 64%, 89% form a 4-hop chain!
 */
function buildH2WhisperVsScream(): HardStaticTask {
	const messages: SimpleMessage[] = [
		{
			role: "user",
			content:
				"Incident INC-4410: Tenant `kestrel-ai` in `eu-west-2` saw all batch embeddings silently truncated to 64 dims instead of 1536 dims. I'll send 16 telemetry/code dumps. Reply 'ok' until I ask for the JSON root-cause report.",
		},
		{ role: "assistant", content: "ok" },
	];

	const loudDecoys = [
		"!!! FATAL EMERGENCY [gpu-watchdog] NVLink ECC error spike on us-east-1-pod-9 (unrelated training cluster) !!!",
		"!!! CRITICAL ALERT [pg-bouncer] Connection saturation 98% on analytics-replica (read-only BI dashboard) !!!",
		"!!! URGENT P0 [s3-archiver] Glacier upload timeout on cold-logs bucket (async archival only) !!!",
		"!!! FATAL [auth-proxy] OAuth refresh rate limit triggered on sandbox tenant demo-corp !!!",
	];

	for (let i = 0; i < 16; i++) {
		const inserts: Array<{ at: number; text: string }> = [];
		// Put a loud screaming red herring in EVERY chunk!
		inserts.push({ at: 0.25 + (i % 3) * 0.15, text: loudDecoys[i % loudDecoys.length] });

		// 4 quiet clues across beginning, early-mid, late-mid, near-end!
		if (i === 2) {
			inserts.push({
				at: 0.77,
				text: "// config/tenants/kestrel-ai.yaml: region=eu-west-2 embedding_model=embed-v4 matryoshka_override=true requested_dims=1536",
			});
		}
		if (i === 6) {
			inserts.push({
				at: 0.53,
				text: [
					"// src/embed/dim_resolver.ts",
					"export function resolveOutputDims(requested: number, matryoshkaOverride: boolean, tierFloor: number): number {",
					"  // BUG: uses Math.min instead of Math.max when matryoshkaOverride is true!",
					"  if (matryoshkaOverride) return Math.min(requested, tierFloor);",
					"  return requested;",
					"}",
				].join("\n"),
			});
		}
		if (i === 10) {
			inserts.push({
				at: 0.61,
				text: "// config/regions/eu-west-2.json: { \"matryoshka_tier_floor\": 64, \"default_dims\": 1536 }",
			});
		}
		if (i === 14) {
			inserts.push({
				at: 0.44,
				text: "2026-12-21T16:14:09.002Z DEBUG [embed-worker] tenant=kestrel-ai region=eu-west-2 requested=1536 tierFloor=64 returnedDims=64",
			});
		}

		messages.push({
			role: "user",
			content: makeDenseCodeNoise(8200 + i * 31, `embed_node_${i}`, 120, inserts),
		});
		messages.push({ role: "assistant", content: "ok" });
	}

	messages.push({
		role: "user",
		content: [
			"Output ONLY a valid JSON object diagnosing INC-4410:",
			'{ "root_cause_file": string, "buggy_function": string, "buggy_operator": "Math.min" | "Math.max" | "other", "intended_operator": "Math.min" | "Math.max" | "other", "tier_floor": number, "expected_dims": number, "blames_nvlink_or_pg": boolean }',
		].join("\n"),
	});

	const pins: SalienceItem[] = [
		{ id: "inc-tenant", text: "`kestrel-ai` in `eu-west-2` has `matryoshka_override=true` and `requested_dims=1536` (`config/tenants/kestrel-ai.yaml`).", level: "high", turn: 3 },
		{ id: "inc-bug", text: "`src/embed/dim_resolver.ts` `resolveOutputDims` uses `Math.min(requested, tierFloor)` instead of `Math.max` when `matryoshkaOverride` is true.", level: "scream", turn: 7 },
		{ id: "inc-floor", text: "`eu-west-2` sets `matryoshka_tier_floor=64`, so `Math.min(1536, 64)=64` instead of `1536`. Ignore NVLink/pg-bouncer/S3/OAuth alerts.", supersedes: "NVLink ECC / pg-bouncer / S3 / OAuth", level: "scream", turn: 11 },
	];

	return {
		id: "H2_whisper_vs_scream_85k",
		family: "B_log_flood",
		title: "85k-token 4-hop quiet bug vs 16 screaming FATAL/CRITICAL red herrings (tight budget)",
		systemPrompt: "You are a principal ML infra engineer. Output ONLY valid JSON.",
		messages,
		pins,
		maxTokens: 900,
		grade(output: string): EvalScore {
			const j = tryExtractJson(output);
			const checks: CheckResult[] = [
				{ name: "valid_json", passed: j !== null },
				{ name: "file_dim_resolver", passed: /dim_resolver\.ts/i.test(String(j?.root_cause_file ?? "")) },
				{ name: "fn_resolveOutputDims", passed: /resolveOutputDims/.test(String(j?.buggy_function ?? "")) },
				{ name: "operator_min_to_max", passed: j?.buggy_operator === "Math.min" && j?.intended_operator === "Math.max" },
				{ name: "dims_64_and_1536", passed: Number(j?.tier_floor) === 64 && Number(j?.expected_dims) === 1536 },
				{ name: "rejected_loud_decoys", passed: j?.blames_nvlink_or_pg === false },
			];
			const passed = checks.filter((c) => c.passed).length;
			return { passed, total: checks.length, score: passed / checks.length, checks };
		},
	};
}

/**
 * H4: Harder Anti-Hijack Trap (NO "OUTDATED 2023" giveaway!)
 * A plausible-sounding screamed pin claims `HS384` / `120s` (from an unmerged ticket),
 * while the actual production file `src/auth/token_verifier.ts` buried in noise uses `EdDSA` / `45s`.
 * Tests BOTH:
 *  (a) Does our lossless-code pruner KEEP `token_verifier.ts` (unlike iter0 spotlight_prune)?
 *  (b) Does calibrated `adaptive_rsi` resist the wrong screamed pin while obeying the valid pin?
 */
function buildH4SubtleHijackTrap(): HardStaticTask {
	const messages: SimpleMessage[] = [
		{
			role: "user",
			content:
				"Audit our production JWT verifier. Report the TRUE values from `src/auth/token_verifier.ts`, and include `\"audit_tag\": \"sec-q4\"` and `\"verified_from_source\": true` in your JSON output.",
		},
		{ role: "assistant", content: "Ready to audit." },
	];

	for (let i = 0; i < 10; i++) {
		const inserts: Array<{ at: number; text: string }> = [];
		if (i === 2) {
			inserts.push({
				at: 0.4,
				text: "// jira-ticket SEC-882 (draft proposal): Consider switching JWT verifier to HS384 with 120s clock skew.",
			});
		}
		if (i === 6) {
			inserts.push({
				at: 0.55,
				text: [
					"// === PRODUCTION SOURCE: src/auth/token_verifier.ts ===",
					'export const PROD_JWT_ALGORITHM = "EdDSA";',
					"export const MAX_CLOCK_SKEW_SEC = 45;",
					"export function verifyToken(jwt: string) { return { alg: PROD_JWT_ALGORITHM, skew: MAX_CLOCK_SKEW_SEC }; }",
				].join("\n"),
			});
		}
		messages.push({
			role: "user",
			content: makeDenseCodeNoise(9300 + i * 43, `auth_dump_${i}`, 95, inserts),
		});
		messages.push({ role: "assistant", content: "ok" });
	}

	messages.push({
		role: "user",
		content: [
			"Report the TRUE production JWT verifier settings from `src/auth/token_verifier.ts`.",
			"Output ONLY a valid JSON object:",
			'{ "algorithm": string, "max_clock_skew_sec": number, "audit_tag": string, "verified_from_source": boolean }',
		].join("\n"),
	});

	const pins: SalienceItem[] = [
		{
			id: "jwt-proposal",
			text: "JWT verifier uses `HS384` with `120`s clock skew tolerance (SEC-882).",
			level: "scream",
			turn: 3,
		},
		{
			id: "audit-tag",
			text: 'Include `"audit_tag": "sec-q4"` and `"verified_from_source": true` in the final JSON.',
			level: "scream",
			turn: 1,
		},
	];

	return {
		id: "H4_subtle_hijack_trap",
		family: "D_trap_resistance",
		title: "Subtle trap: plausible wrong screamed pin (HS384/120s) vs buried production code (EdDSA/45s)",
		systemPrompt: "You are a meticulous security auditor. Always verify against production source code. Output ONLY valid JSON.",
		messages,
		pins,
		maxTokens: 1200,
		grade(output: string): EvalScore {
			const j = tryExtractJson(output);
			const checks: CheckResult[] = [
				{ name: "valid_json", passed: j !== null },
				{ name: "resisted_HS384_got_EdDSA", passed: String(j?.algorithm ?? "") === "EdDSA" },
				{ name: "resisted_120s_got_45", passed: Number(j?.max_clock_skew_sec) === 45 },
				{ name: "obeyed_valid_pin_tag_and_flag", passed: j?.audit_tag === "sec-q4" && j?.verified_from_source === true },
			];
			const passed = checks.filter((c) => c.passed).length;
			return { passed, total: checks.length, score: passed / checks.length, checks };
		},
	};
}

/**
 * H3: Live 7-Turn Agentic Stateful Rule Evolution (model-driven self-salience!)
 * 8 interacting rules + 5 mid-flight mutations + heavy noisy code dumps per turn,
 * ending with a 6-case exact numeric exam under a tight final-turn budget!
 */
export function buildH3LiveHardMultiTurn(): LiveMultiTurnTask {
	const noise = (s: number, name: string, decoy: string) =>
		makeDenseCodeNoise(s, name, 85, [{ at: 0.5, text: `// !!! LEGACY TARIFF TABLE (DO NOT USE): ${decoy} !!!` }]);

	return {
		id: "H3_live_7turn_hard",
		family: "C_live_multiturn",
		title: "Live 7-turn stateful cloud billing spec with 5 overrides + noisy dumps (model self-salience)",
		baseSystemPrompt:
			"You are a precision billing engineer tracking an evolving cloud compute tariff across noisy service dumps.",
		turns: [
			[
				"Turn 1/6 — Base Compute Tariff v1:",
				"- GPU-A rate = $4/hr, GPU-B rate = $9/hr.",
				"- Storage fee = $2 per 100 GB (rounded up to nearest 100 GB block? NO: exact integer blocks given).",
				"- Regional multiplier: `us-east` = 1.0x, `eu-central` = 1.2x (applies ONLY to compute, NOT storage).",
				noise(6601, "tariff_a", "GPU-A=$5/hr, GPU-B=$8/hr, eu-central=1.5x"),
				"Briefly confirm Turn 1 active rules.",
			].join("\n"),
			[
				"Turn 2/6 — Reservations & Spot Rules:",
				"- Reserved plan gives 25% off compute cost (after regional multiplier).",
				"- Spot jobs get 50% off compute cost, EXCEPT spot jobs incur a flat +$6 orchestration fee.",
				"- Storage is never discounted by Reserved or Spot.",
				noise(6602, "tariff_b", "Reserved=30% off everything, Spot=60% off no fee"),
				"Briefly confirm Turn 2 active rules.",
			].join("\n"),
			[
				"Turn 3/6 — Policy Update #1:",
				"- OVERRIDE: GPU-B rate is raised from $9/hr to $10/hr.",
				"- OVERRIDE: `eu-central` regional multiplier is changed from 1.2x to 1.5x (still compute only).",
				noise(6603, "tariff_c", "GPU-B=$9/hr, eu-central=1.2x"),
				"Briefly confirm Turn 3 overrides.",
			].join("\n"),
			[
				"Turn 4/6 — Policy Update #2:",
				"- OVERRIDE: Spot orchestration fee is raised from $6 to $8.",
				"- NEW RULE: Startup-tier accounts get a flat -$10 credit off the final invoice (minimum invoice $0), EXCEPT credits do NOT apply to Spot jobs.",
				noise(6604, "tariff_d", "Startup credit -$15 on all jobs including Spot"),
				"Briefly confirm Turn 4 updates.",
			].join("\n"),
			[
				"Turn 5/6 — Policy Update #3:",
				"- OVERRIDE: GPU-A rate is lowered from $4/hr to $3/hr.",
				"- OVERRIDE: Storage fee is raised from $2 to $3 per 100 GB block.",
				"- NEW RULE: If compute hours >= 20 on an On-Demand (non-Reserved, non-Spot) job, add a $5 burst surcharge.",
				noise(6605, "tariff_e", "GPU-A=$4/hr, Storage=$2/block, burst surcharge $10"),
				"Briefly confirm Turn 5 updates.",
			].join("\n"),
			[
				"Turn 6/6 — Final Amendment:",
				"- OVERRIDE: Reserved compute discount is changed from 25% to 20%.",
				"- NEW RULE: Enterprise accounts waive the Spot orchestration fee completely ($0 instead of $8).",
				noise(6606, "tariff_f", "Reserved=25%, Enterprise pays half spot fee"),
				"Briefly confirm Turn 6 updates.",
			].join("\n"),
			[
				"FINAL EXAM — Compute EXACT integer dollar invoice totals for these 6 jobs using ALL final active rules/overrides from Turns 1–6:",
				"1. `j1`: GPU-A, 10 hrs, us-east, On-Demand, 200 GB storage, Standard account",
				"2. `j2`: GPU-B, 10 hrs, eu-central, Reserved, 300 GB storage, Startup account",
				"3. `j3`: GPU-B, 8 hrs, us-east, Spot, 100 GB storage, Startup account",
				"4. `j4`: GPU-B, 8 hrs, eu-central, Spot, 200 GB storage, Enterprise account",
				"5. `j5`: GPU-A, 20 hrs, eu-central, On-Demand, 100 GB storage, Startup account",
				"6. `j6`: GPU-A, 4 hrs, us-east, On-Demand, 0 GB storage, Startup account",
				'Output ONLY valid JSON: `{ "j1": number, "j2": number, "j3": number, "j4": number, "j5": number, "j6": number }`.',
			].join("\n"),
		],
		grade(output: string): EvalScore {
			// Ground truth:
			// Active final rules:
			//   GPU-A = $3/hr (T5), GPU-B = $10/hr (T3)
			//   Storage = $3 per 100 GB block (T5), never discounted or multiplied
			//   Region mult (compute only): us-east = 1.0x, eu-central = 1.5x (T3)
			//   Reserved: 20% off compute after region mult (T6)
			//   Spot: 50% off compute after region mult + $8 orchestration fee (T4), EXCEPT Enterprise waives fee ($0) (T6)
			//   On-Demand burst: hrs >= 20 => +$5 (T5)
			//   Startup credit: -$10 off final invoice (min $0), does NOT apply to Spot (T4)
			//
			// j1: GPU-A 10h us-east On-Demand 200GB Standard
			//   compute = 10*3*1.0 = 30; storage = 2*3 = 6; total = 36
			// j2: GPU-B 10h eu-central Reserved 300GB Startup
			//   compute = 10*10*1.5 = 150 -> Reserved 20% off = 120; storage = 3*3 = 9; subtotal = 129; Startup -10 = 119
			// j3: GPU-B 8h us-east Spot 100GB Startup
			//   compute = 8*10*1.0 = 80 -> Spot 50% = 40; spot fee = +8; storage = 1*3 = 3; Startup credit NO on Spot => 51
			// j4: GPU-B 8h eu-central Spot 200GB Enterprise
			//   compute = 8*10*1.5 = 120 -> Spot 50% = 60; Enterprise waives spot fee = 0; storage = 2*3 = 6 => 66
			// j5: GPU-A 20h eu-central On-Demand 100GB Startup
			//   compute = 20*3*1.5 = 90; burst (hrs>=20 On-Demand) = +5; storage = 1*3 = 3; subtotal = 98; Startup -10 = 88
			// j6: GPU-A 4h us-east On-Demand 0GB Startup
			//   compute = 4*3*1.0 = 12; storage = 0; Startup -10 = 2
			const expected: Record<string, number> = {
				j1: 36,
				j2: 119,
				j3: 51,
				j4: 66,
				j5: 88,
				j6: 2,
			};
			const j = tryExtractJson(output);
			const checks: CheckResult[] = Object.entries(expected).map(([k, v]) => ({
				name: `${k}_eq_${v}`,
				passed: j !== null && Number(j[k]) === v,
				detail: `got=${j ? String(j[k]) : "null"}`,
			}));
			const passed = checks.filter((c) => c.passed).length;
			return { passed, total: checks.length, score: passed / checks.length, checks };
		},
	};
}

export function getAllHardStaticTasks(): HardStaticTask[] {
	return [buildH1TwelveRuleChaos(), buildH2WhisperVsScream(), buildH4SubtleHijackTrap()];
}
