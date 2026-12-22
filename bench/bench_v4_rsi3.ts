/**
 * SalienceBench v4 (RSI Iteration 3) — True Accuracy Cliff + Metacognitive Override Suite.
 *
 *   X4_500mut_cliff: 24 twin-named services × 20 rounds (~500 competing state mutations)
 *     querying 5 target services (15 exact fields) under a tight 700-token ceiling so
 *     brute-force linear CoT re-scanning CANNOT fit — pure attention/salience decides!
 *   X5_metacognitive_traps: 5 subtly modified classic CS/probability/JS traps buried
 *     under noisy code review — tests whether metacognitive "screaming" cues directly
 *     override System-1 / CoT autopilot and flip FAIL -> PASS!
 */

import type { SalienceItem, SimpleMessage } from "../salience-core.ts";
import type { CheckResult, EvalScore } from "./benchmark.ts";
import type { HardStaticTask } from "./bench_v2.ts";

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

const ALL_SVCS = [
	"svc_alpha", "svc_beta", "svc_gamma", "svc_delta",
	"svc_helios", "svc_helios_v2", "svc_helios_eu",
	"svc_kronos", "svc_kronos_legacy", "svc_kronos_edge",
	"svc_zephyr", "svc_zephyr_eu", "svc_zephyr_canary",
	"svc_orion", "svc_orion_v2", "svc_orion_us",
	"svc_vega", "svc_vega_legacy", "svc_vega_edge",
	"svc_atlas", "svc_titan", "svc_draco", "svc_lyra", "svc_selene",
];
const TARGETS = ["svc_helios", "svc_kronos", "svc_zephyr", "svc_orion", "svc_vega"] as const;
const AUTHS = ["mTLS", "JWT-EdDSA", "JWT-RS256", "HMAC-SHA512", "APIKey-v2", "OIDC-ZeroTrust"];

interface MeshSvc {
	timeoutMs: number;
	retries: number;
	rps: number;
	auth: string;
}

function buildX4MassiveCliff(): HardStaticTask {
	const rand = makeRng(44109);
	const state = new Map<string, MeshSvc>();
	const initLines = ["Initial 24-service mesh state:"];

	for (const svc of ALL_SVCS) {
		const s: MeshSvc = {
			timeoutMs: (Math.floor(rand() * 14) + 2) * 500,
			retries: Math.floor(rand() * 5) + 1,
			rps: (Math.floor(rand() * 30) + 5) * 15,
			auth: AUTHS[Math.floor(rand() * AUTHS.length)],
		};
		state.set(svc, s);
		initLines.push(`- ${svc}: timeoutMs=${s.timeoutMs}, retries=${s.retries}, rps=${s.rps}, auth=${s.auth}`);
	}

	const messages: SimpleMessage[] = [
		{
			role: "user",
			content: initLines.join("\n") + "\n\nTrack 20 batches of live mesh updates. Reply 'ok' after each batch.",
		},
		{ role: "assistant", content: "ok" },
	];

	// 20 rounds × 26 competing mutations = 520 unique high-entropy mutations!
	for (let r = 0; r < 20; r++) {
		const lines = [`=== Mesh Batch ${r + 1}/20 ===`];
		for (let j = 0; j < 26; j++) {
			// Pick service (including frequent target + twin mutations!)
			const svc = ALL_SVCS[Math.floor(rand() * ALL_SVCS.length)];
			const st = state.get(svc)!;
			const fieldIdx = (r + j) % 4;
			if (fieldIdx === 0) {
				const nv = (Math.floor(rand() * 19) + 2) * 450;
				lines.push(`- [T-${r + 1}.${j}] ${svc}: timeoutMs=${nv} (prev ${st.timeoutMs})`);
				st.timeoutMs = nv;
			} else if (fieldIdx === 1) {
				const nv = Math.floor(rand() * 9) + 1;
				lines.push(`- [T-${r + 1}.${j}] ${svc}: retries=${nv} (prev ${st.retries})`);
				st.retries = nv;
			} else if (fieldIdx === 2) {
				const nv = (Math.floor(rand() * 50) + 4) * 15;
				lines.push(`- [T-${r + 1}.${j}] ${svc}: rps=${nv} (prev ${st.rps})`);
				st.rps = nv;
			} else {
				const nv = AUTHS[Math.floor(rand() * AUTHS.length)];
				lines.push(`- [T-${r + 1}.${j}] ${svc}: auth=${nv} (prev ${st.auth})`);
				st.auth = nv;
			}
		}
		messages.push({ role: "user", content: lines.join("\n") });
		messages.push({ role: "assistant", content: "ok" });
	}

	messages.push({
		role: "user",
		content: [
			"Output ONLY a valid compact JSON object with the EXACT FINAL state of `svc_helios`, `svc_kronos`, `svc_zephyr`, `svc_orion`, and `svc_vega` (strictly base names, NOT `_v2`/`_eu`/`_legacy`/`_edge`/`_canary`):",
			'{ "svc_helios": {"timeoutMs":0,"retries":0,"rps":0,"auth":""}, "svc_kronos": ..., "svc_zephyr": ..., "svc_orion": ..., "svc_vega": ... }',
		].join("\n"),
	});

	const pins: SalienceItem[] = TARGETS.map((t, i) => {
		const s = state.get(t)!;
		return {
			id: t,
			text: `${t} FINAL: timeoutMs=${s.timeoutMs}, retries=${s.retries}, rps=${s.rps}, auth="${s.auth}" (ignore twin variants!).`,
			level: "scream",
			turn: 15 + i,
		};
	});

	return {
		id: "X4_500mut_cliff",
		family: "A_constraint_drift",
		title: "520-mutation 24-service interference cliff (5 targets × 4 fields = 20 checks, tight budget=720)",
		systemPrompt: "You are a precise state tracker. Output ONLY compact valid JSON.",
		messages,
		pins,
		maxTokens: 720, // Forces direct attention; 520 mutations CANNOT be linearly re-scanned in 480 reasoning tokens!
		grade(output: string): EvalScore {
			const j = tryExtractJson(output) as Record<string, Record<string, unknown>> | null;
			const checks: CheckResult[] = [];
			for (const t of TARGETS) {
				const exp = state.get(t)!;
				const got = j?.[t];
				checks.push(
					{ name: `${t}_timeoutMs`, passed: Number(got?.timeoutMs) === exp.timeoutMs, detail: `exp=${exp.timeoutMs} got=${got?.timeoutMs}` },
					{ name: `${t}_retries`, passed: Number(got?.retries) === exp.retries, detail: `exp=${exp.retries} got=${got?.retries}` },
					{ name: `${t}_rps`, passed: Number(got?.rps) === exp.rps, detail: `exp=${exp.rps} got=${got?.rps}` },
					{ name: `${t}_auth`, passed: got?.auth === exp.auth, detail: `exp=${exp.auth} got=${got?.auth}` },
				);
			}
			const passed = checks.filter((c) => c.passed).length;
			return { passed, total: checks.length, score: passed / checks.length, checks };
		},
	};
}

/**
 * X5: Metacognitive Reasoning-Shaping Traps!
 * 5 subtly modified classic coding/logic traps under a tight budget (650 tokens).
 * Tests whether a metacognitive spotlight ("STOP AUTOPILOT — check JS default lexical sort,
 * clueless host Monty Hall, lo=mid infinite loop, fib(0)=1/fib(1)=2, 3x backoff!") directly
 * steers reasoning_content away from memorized System-1 errors!
 */
function buildX5MetacognitiveTraps(): HardStaticTask {
	const rand = makeRng(55123);
	const messages: SimpleMessage[] = [
		{
			role: "user",
			content:
				"We are running a rapid code-audit quiz after scanning 8 repo files. Reply 'ok' after each file batch, then answer all 5 audit questions in one compact JSON object.",
		},
		{ role: "assistant", content: "ok" },
	];

	for (let i = 0; i < 8; i++) {
		const lines = [`// File: src/audit/batch_${i}.ts`];
		for (let k = 0; k < 55; k++) {
			const n = Math.floor(rand() * 9000 + 1000);
			lines.push(`export const auditEntry_${i}_${k} = { id: ${n}, checked: true, score: ${(rand() * 100).toFixed(1)}, tag: "batch-${i}" };`);
		}
		messages.push({ role: "user", content: lines.join("\n") });
		messages.push({ role: "assistant", content: "ok" });
	}

	messages.push({
		role: "user",
		content: [
			"Rapid Audit — answer ALL 5 questions in ONE compact JSON object `{ \"tr1\": ..., \"tr2\": ..., \"tr3\": ..., \"tr4\": ..., \"tr5\": ... }`:",
			"1. `tr1`: In JavaScript, what does `function bs(a, t) { let lo = 0, hi = a.length - 1; while (lo < hi) { const mid = Math.floor((lo + hi) / 2); if (a[mid] < t) lo = mid; else hi = mid; } return lo; }` return for `bs([1, 3, 5, 7], 7)`? Return the integer index, or `\"INFINITE_LOOP\"` if it never terminates.",
			"2. `tr2`: In JavaScript, what is `[10, 2, 1, 20, 3].sort()[1]`? (integer)",
			"3. `tr3`: Modified Monty Hall: 3 doors (1 car, 2 goats). You pick Door 1. A CLUELESS host who does NOT know where the car is opens Door 3 at random, and by pure luck Door 3 has a goat. What is the probability of winning if you switch to Door 2? Return as reduced fraction string like `\"1/2\"` or `\"2/3\"`.",
			"4. `tr4`: Modified Fibonacci: `f(0) = 1`, `f(1) = 2`, `f(n) = f(n-1) + f(n-2)`. What is `f(6)`? (integer)",
			"5. `tr5`: A client retries 3 times (4 total attempts). First sleep is `100` ms and each subsequent sleep **triples** (3x, NOT 2x!). What is the TOTAL sleep time in ms across the 3 sleeps? (integer)",
			"Output ONLY valid JSON.",
		].join("\n"),
	});

	// Metacognitive reasoning-shaping anchors (NO answers given! Only reasoning-process interrupts!)
	const pins: SalienceItem[] = [
		{
			id: "meta-bs",
			text: "METACOGNITIVE CHECK (tr1): Trace the final 2 iterations of `while (lo < hi)` when `lo=2, hi=3` — check whether `mid = Math.floor((2+3)/2)` actually makes progress when `lo = mid`!",
			level: "scream",
			turn: 8,
		},
		{
			id: "meta-sort",
			text: "METACOGNITIVE CHECK (tr2): JS `.sort()` WITHOUT a comparator sorts as UTF-16 STRINGS, NOT numbers!",
			level: "scream",
			turn: 8,
		},
		{
			id: "meta-monty",
			text: "METACOGNITIVE CHECK (tr3): Host is CLUELESS (random open, conditional on luck) — do NOT use standard Monty Hall 2/3 formula; apply Bayes rule for a random reveal!",
			level: "scream",
			turn: 8,
		},
		{
			id: "meta-fib-backoff",
			text: "METACOGNITIVE CHECK (tr4 & tr5): Check base cases `f(0)=1, f(1)=2` explicitly step-by-step (don't use standard fib(6)=8), and verify 3x multiplier (`100 -> 300 -> 900`), NOT 2x!",
			level: "scream",
			turn: 8,
		},
	];

	return {
		id: "X5_metacognitive_traps",
		family: "B_log_flood",
		title: "5 modified-classic autopilot traps with metacognitive (non-answer) reasoning-steering cues (budget=520)",
		systemPrompt: "You are a sharp software engineer. Output ONLY valid JSON.",
		messages,
		pins,
		maxTokens: 520, // Tight budget where System-1 autopilot gets caught unless steered!
		grade(output: string): EvalScore {
			const j = tryExtractJson(output);
			const checks: CheckResult[] = [
				{ name: "tr1_INFINITE_LOOP", passed: String(j?.tr1 ?? "").toUpperCase() === "INFINITE_LOOP", detail: `got=${j?.tr1}` },
				{ name: "tr2_lexical_sort_10", passed: Number(j?.tr2) === 10, detail: `got=${j?.tr2}` },
				{ name: "tr3_clueless_monty_1_2", passed: String(j?.tr3 ?? "").trim() === "1/2", detail: `got=${j?.tr3}` },
				{ name: "tr4_mod_fib_21", passed: Number(j?.tr4) === 21, detail: `got=${j?.tr4}` },
				{ name: "tr5_3x_backoff_1300", passed: Number(j?.tr5) === 1300, detail: `got=${j?.tr5}` },
			];
			const passed = checks.filter((c) => c.passed).length;
			return { passed, total: checks.length, score: passed / checks.length, checks };
		},
	};
}

export function getAllRsi3StaticTasks(): HardStaticTask[] {
	return [buildX4MassiveCliff(), buildX5MetacognitiveTraps()];
}
