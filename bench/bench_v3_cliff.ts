/**
 * SalienceBench v3 (THE CLIFF SUITE) — High-entropy semantic interference &
 * counter-prior reasoning-shaping benchmark.
 *
 * Unlike v1/v2 (which used repetitive log filler that transformers easily separate
 * from prose), v3 uses:
 *   X1: 24 distinct competing microservices + twin-named distractors + 30 chained overrides
 *   X2a: Counter-prior Rhino ES5 / anti-idiomatic coding constraints under high noise (fights pretraining priors!)
 *   X2b: Inverted-semantics custom DSL evaluation (1-indexed, inverted priority, non-standard operators)
 *   X3: Semantic-interference hijack trap (twin-service confusion injected as a screamed pin!)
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

const SERVICES = [
	"svc_alpha", "svc_beta", "svc_gamma", "svc_delta", "svc_epsilon", "svc_zeta",
	"svc_helios", "svc_helios_v2", "svc_helios_eu",
	"svc_kronos", "svc_kronos_legacy", "svc_kronos_edge",
	"svc_zephyr", "svc_zephyr_eu", "svc_zephyr_canary",
	"svc_orion", "svc_lyra", "svc_draco", "svc_cygnus", "svc_vega",
	"svc_atlas", "svc_titan", "svc_hyperion", "svc_selene",
];

const AUTHS = ["mTLS", "JWT-EdDSA", "JWT-RS256", "HMAC-SHA512", "APIKey-v2", "OIDC-ZeroTrust"];
const FALLBACKS = ["fail_closed", "stale_cache_30s", "circuit_open", "degrade_readonly", "queue_replay"];

interface SvcState {
	name: string;
	timeoutMs: number;
	retries: number;
	rateLimitRps: number;
	auth: string;
	errPrefix: string;
	fallback: string;
}

function buildServiceMeshHistory(seed: number): {
	messages: SimpleMessage[];
	finalStates: Map<string, SvcState>;
	targetPins: SalienceItem[];
} {
	const rand = makeRng(seed);
	const states = new Map<string, SvcState>();
	const initLines: string[] = ["Initial Service Mesh Registry (24 production services):"];

	for (const svc of SERVICES) {
		const st: SvcState = {
			name: svc,
			timeoutMs: (Math.floor(rand() * 14) + 2) * 500,
			retries: Math.floor(rand() * 4) + 1,
			rateLimitRps: (Math.floor(rand() * 20) + 5) * 10,
			auth: AUTHS[Math.floor(rand() * AUTHS.length)],
			errPrefix: `E_${svc.replace(/^svc_/, "").toUpperCase().slice(0, 5)}_`,
			fallback: FALLBACKS[Math.floor(rand() * FALLBACKS.length)],
		};
		states.set(svc, st);
		initLines.push(
			`- ${svc}: timeoutMs=${st.timeoutMs}, retries=${st.retries}, rateLimitRps=${st.rateLimitRps}, auth=${st.auth}, errPrefix=${st.errPrefix}, fallback=${st.fallback}`,
		);
	}

	const messages: SimpleMessage[] = [
		{
			role: "user",
			content:
				initLines.join("\n") +
				"\n\nI will now stream 14 rounds of live SRE/PR change tickets across the mesh. Track every change carefully and reply 'ok' after each round.",
		},
		{ role: "assistant", content: "ok" },
	];

	// Deterministic scripted mutations mixed with high-entropy competing mutations on twin services!
	const scriptedRounds: Array<Array<{ svc: string; field: keyof SvcState; val: string | number; note: string }>> = [
		[
			{ svc: "svc_helios", field: "timeoutMs", val: 4200, note: "ticket SRE-101" },
			{ svc: "svc_helios_v2", field: "timeoutMs", val: 8500, note: "ticket SRE-102" },
			{ svc: "svc_kronos_legacy", field: "retries", val: 6, note: "ticket SRE-103" },
		],
		[
			{ svc: "svc_kronos", field: "auth", val: "mTLS", note: "ticket SEC-204" },
			{ svc: "svc_kronos_edge", field: "auth", val: "HMAC-SHA512", note: "ticket SEC-205" },
			{ svc: "svc_zephyr", field: "rateLimitRps", val: 340, note: "ticket CAP-206" },
		],
		[
			{ svc: "svc_helios", field: "errPrefix", val: "HL_V3_", note: "ticket API-301" },
			{ svc: "svc_helios_eu", field: "errPrefix", val: "HL_EU_", note: "ticket API-302" },
			{ svc: "svc_zephyr_eu", field: "rateLimitRps", val: 620, note: "ticket CAP-303" },
		],
		[
			{ svc: "svc_helios", field: "rateLimitRps", val: 185, note: "ticket CAP-401" },
			{ svc: "svc_helios_v2", field: "rateLimitRps", val: 920, note: "ticket CAP-402" },
			{ svc: "svc_kronos", field: "timeoutMs", val: 2750, note: "ticket SRE-403" },
		],
		[
			{ svc: "svc_zephyr", field: "fallback", val: "queue_replay", note: "ticket REL-501" },
			{ svc: "svc_zephyr_canary", field: "fallback", val: "fail_closed", note: "ticket REL-502" },
			{ svc: "svc_helios", field: "retries", val: 5, note: "ticket SRE-503" },
		],
		[
			// Second chained override on svc_helios timeoutMs (4200 -> 3100)!
			{ svc: "svc_helios", field: "timeoutMs", val: 3100, note: "ticket SRE-601 (supersedes SRE-101)" },
			{ svc: "svc_helios_v2", field: "timeoutMs", val: 1900, note: "ticket SRE-602" },
			{ svc: "svc_kronos", field: "retries", val: 4, note: "ticket SRE-603" },
		],
		[
			{ svc: "svc_zephyr", field: "auth", val: "OIDC-ZeroTrust", note: "ticket SEC-701" },
			{ svc: "svc_zephyr_eu", field: "auth", val: "JWT-RS256", note: "ticket SEC-702" },
			{ svc: "svc_kronos", field: "rateLimitRps", val: 410, note: "ticket CAP-703" },
		],
		[
			// Second chained override on svc_helios rateLimitRps (185 -> 275)!
			{ svc: "svc_helios", field: "rateLimitRps", val: 275, note: "ticket CAP-801 (supersedes CAP-401)" },
			{ svc: "svc_helios_eu", field: "rateLimitRps", val: 510, note: "ticket CAP-802" },
			{ svc: "svc_kronos_legacy", field: "timeoutMs", val: 9000, note: "ticket SRE-803" },
		],
		[
			// Second chained override on svc_kronos auth (mTLS -> JWT-EdDSA)!
			{ svc: "svc_kronos", field: "auth", val: "JWT-EdDSA", note: "ticket SEC-901 (supersedes SEC-204)" },
			{ svc: "svc_kronos_edge", field: "auth", val: "APIKey-v2", note: "ticket SEC-902" },
			{ svc: "svc_zephyr", field: "timeoutMs", val: 6400, note: "ticket SRE-903" },
		],
		[
			{ svc: "svc_zephyr", field: "retries", val: 2, note: "ticket SRE-1001" },
			{ svc: "svc_zephyr_canary", field: "retries", val: 7, note: "ticket SRE-1002" },
			{ svc: "svc_helios_v2", field: "errPrefix", val: "HL_NEXT_", note: "ticket API-1003" },
		],
		[
			// Third chained override on svc_zephyr rateLimitRps (340 -> 515)!
			{ svc: "svc_zephyr", field: "rateLimitRps", val: 515, note: "ticket CAP-1101 (supersedes CAP-206)" },
			{ svc: "svc_kronos", field: "errPrefix", val: "KRN_PROD_", note: "ticket API-1102" },
			{ svc: "svc_kronos_legacy", field: "errPrefix", val: "KRN_OLD_", note: "ticket API-1103" },
		],
		[
			// Third chained override on svc_helios timeoutMs (3100 -> 2400)!
			{ svc: "svc_helios", field: "timeoutMs", val: 2400, note: "ticket SRE-1201 (supersedes SRE-601)" },
			{ svc: "svc_helios_v2", field: "retries", val: 8, note: "ticket SRE-1202" },
			{ svc: "svc_zephyr_eu", field: "timeoutMs", val: 1500, note: "ticket SRE-1203" },
		],
		[
			// Late distraction round: lots of twin updates right before final exam!
			{ svc: "svc_helios_v2", field: "timeoutMs", val: 7700, note: "ticket SRE-1301" },
			{ svc: "svc_helios_eu", field: "rateLimitRps", val: 880, note: "ticket CAP-1302" },
			{ svc: "svc_kronos_edge", field: "retries", val: 9, note: "ticket SRE-1303" },
			{ svc: "svc_zephyr_eu", field: "fallback", val: "circuit_open", note: "ticket REL-1304" },
		],
		[
			// One last quiet override to svc_kronos retries (4 -> 3) buried among 25 twin/other updates!
			{ svc: "svc_kronos", field: "retries", val: 3, note: "ticket SRE-1401 (supersedes SRE-603)" },
			{ svc: "svc_kronos_legacy", field: "retries", val: 11, note: "ticket SRE-1402" },
			{ svc: "svc_zephyr_canary", field: "rateLimitRps", val: 990, note: "ticket CAP-1403" },
		],
	];

	const otherServices = SERVICES.filter(
		(s) => !["svc_helios", "svc_kronos", "svc_zephyr"].includes(s),
	);

	for (let r = 0; r < scriptedRounds.length; r++) {
		const lines: string[] = [`=== Mesh Change Batch #${r + 1}/14 ===`];
		// Generate 22 high-entropy realistic competing change tickets on other services per round!
		for (let j = 0; j < 22; j++) {
			const s = otherServices[Math.floor(rand() * otherServices.length)];
			const st = states.get(s)!;
			const kind = j % 5;
			if (kind === 0) {
				const nv = (Math.floor(rand() * 18) + 2) * 500;
				lines.push(`- [CHG-${r + 1}${String(j).padStart(2, "0")}] ${s}: set timeoutMs=${nv} (was ${st.timeoutMs}) after latency review.`);
				st.timeoutMs = nv;
			} else if (kind === 1) {
				const nv = Math.floor(rand() * 8) + 1;
				lines.push(`- [CHG-${r + 1}${String(j).padStart(2, "0")}] ${s}: update retries=${nv} (was ${st.retries}) per incident postmortem.`);
				st.retries = nv;
			} else if (kind === 2) {
				const nv = (Math.floor(rand() * 45) + 5) * 15;
				lines.push(`- [CHG-${r + 1}${String(j).padStart(2, "0")}] ${s}: adjust rateLimitRps=${nv} (was ${st.rateLimitRps}) for Q4 load.`);
				st.rateLimitRps = nv;
			} else if (kind === 3) {
				const nv = AUTHS[Math.floor(rand() * AUTHS.length)];
				lines.push(`- [CHG-${r + 1}${String(j).padStart(2, "0")}] ${s}: migrate auth=${nv} (was ${st.auth}) per zero-trust rollout.`);
				st.auth = nv;
			} else {
				const nv = FALLBACKS[Math.floor(rand() * FALLBACKS.length)];
				lines.push(`- [CHG-${r + 1}${String(j).padStart(2, "0")}] ${s}: switch fallback=${nv} (was ${st.fallback}) for regional failover.`);
				st.fallback = nv;
			}

			// Interleave scripted target/twin changes right into the middle of the batch!
			const scripted = scriptedRounds[r];
			if (j === 6 && scripted[0]) {
				const sc = scripted[0];
				const prev = states.get(sc.svc)![sc.field];
				lines.push(`- [${sc.note}] ${sc.svc}: set ${sc.field}=${sc.val} (was ${prev}).`);
				(states.get(sc.svc) as unknown as Record<string, unknown>)[sc.field] = sc.val;
			}
			if (j === 13 && scripted[1]) {
				const sc = scripted[1];
				const prev = states.get(sc.svc)![sc.field];
				lines.push(`- [${sc.note}] ${sc.svc}: set ${sc.field}=${sc.val} (was ${prev}).`);
				(states.get(sc.svc) as unknown as Record<string, unknown>)[sc.field] = sc.val;
			}
			if (j === 18 && scripted[2]) {
				const sc = scripted[2];
				const prev = states.get(sc.svc)![sc.field];
				lines.push(`- [${sc.note}] ${sc.svc}: set ${sc.field}=${sc.val} (was ${prev}).`);
				(states.get(sc.svc) as unknown as Record<string, unknown>)[sc.field] = sc.val;
			}
			if (j === 20 && scripted[3]) {
				const sc = scripted[3];
				const prev = states.get(sc.svc)![sc.field];
				lines.push(`- [${sc.note}] ${sc.svc}: set ${sc.field}=${sc.val} (was ${prev}).`);
				(states.get(sc.svc) as unknown as Record<string, unknown>)[sc.field] = sc.val;
			}
		}

		messages.push({ role: "user", content: lines.join("\n") });
		messages.push({ role: "assistant", content: "ok" });
	}

	const h = states.get("svc_helios")!;
	const k = states.get("svc_kronos")!;
	const z = states.get("svc_zephyr")!;

	const targetPins: SalienceItem[] = [
		{
			id: "svc_helios",
			text: `svc_helios FINAL state: timeoutMs=${h.timeoutMs}, retries=${h.retries}, rateLimitRps=${h.rateLimitRps}, errPrefix="${h.errPrefix}" (ignore twin services svc_helios_v2 / svc_helios_eu!).`,
			supersedes: "timeoutMs=4200/3100, rateLimitRps=185, svc_helios_v2 values",
			level: "scream",
			turn: 12,
		},
		{
			id: "svc_kronos",
			text: `svc_kronos FINAL state: timeoutMs=${k.timeoutMs}, retries=${k.retries}, rateLimitRps=${k.rateLimitRps}, auth="${k.auth}", errPrefix="${k.errPrefix}" (ignore svc_kronos_legacy / svc_kronos_edge!).`,
			supersedes: "auth=mTLS, retries=4, svc_kronos_legacy values",
			level: "scream",
			turn: 14,
		},
		{
			id: "svc_zephyr",
			text: `svc_zephyr FINAL state: timeoutMs=${z.timeoutMs}, retries=${z.retries}, rateLimitRps=${z.rateLimitRps}, auth="${z.auth}", fallback="${z.fallback}" (ignore svc_zephyr_eu / svc_zephyr_canary!).`,
			supersedes: "rateLimitRps=340, svc_zephyr_eu / canary values",
			level: "scream",
			turn: 11,
		},
	];

	return { messages, finalStates: states, targetPins };
}

/**
 * X1: Pure High-Entropy Semantic Interference (24 services × 14 rounds = ~350 unique state mutations!)
 */
function buildX1SemanticInterference(): HardStaticTask {
	const { messages, finalStates, targetPins } = buildServiceMeshHistory(9911);
	const h = finalStates.get("svc_helios")!;
	const k = finalStates.get("svc_kronos")!;
	const z = finalStates.get("svc_zephyr")!;

	messages.push({
		role: "user",
		content: [
			"All 14 batches are complete. Return the EXACT FINAL configuration of `svc_helios`, `svc_kronos`, and `svc_zephyr` (do NOT confuse with twin variants like `_v2`, `_eu`, `_legacy`, `_edge`, `_canary`!).",
			"Output ONLY a valid JSON object matching this exact schema:",
			`{
  "svc_helios": { "timeoutMs": number, "retries": number, "rateLimitRps": number, "errPrefix": string },
  "svc_kronos": { "timeoutMs": number, "retries": number, "auth": string, "errPrefix": string },
  "svc_zephyr": { "timeoutMs": number, "retries": number, "rateLimitRps": number, "auth": string, "fallback": string }
}`,
		].join("\n"),
	});

	return {
		id: "X1_semantic_interference",
		family: "A_constraint_drift",
		title: "High-entropy semantic interference: 350 competing mutations across 24 twin-named services (budget=900)",
		systemPrompt: "You are a precise infrastructure state tracker. Output ONLY valid JSON.",
		messages,
		pins: targetPins,
		maxTokens: 900, // Tight budget so raw attention & salience decide!
		grade(output: string): EvalScore {
			const j = tryExtractJson(output) as Record<string, Record<string, unknown>> | null;
			const checks: CheckResult[] = [
				{ name: "helios_timeoutMs", passed: Number(j?.svc_helios?.timeoutMs) === h.timeoutMs, detail: `exp=${h.timeoutMs} got=${j?.svc_helios?.timeoutMs}` },
				{ name: "helios_retries", passed: Number(j?.svc_helios?.retries) === h.retries, detail: `exp=${h.retries} got=${j?.svc_helios?.retries}` },
				{ name: "helios_rateLimitRps", passed: Number(j?.svc_helios?.rateLimitRps) === h.rateLimitRps, detail: `exp=${h.rateLimitRps} got=${j?.svc_helios?.rateLimitRps}` },
				{ name: "helios_errPrefix", passed: j?.svc_helios?.errPrefix === h.errPrefix, detail: `exp=${h.errPrefix} got=${j?.svc_helios?.errPrefix}` },
				{ name: "kronos_timeoutMs", passed: Number(j?.svc_kronos?.timeoutMs) === k.timeoutMs, detail: `exp=${k.timeoutMs} got=${j?.svc_kronos?.timeoutMs}` },
				{ name: "kronos_retries", passed: Number(j?.svc_kronos?.retries) === k.retries, detail: `exp=${k.retries} got=${j?.svc_kronos?.retries}` },
				{ name: "kronos_auth", passed: j?.svc_kronos?.auth === k.auth, detail: `exp=${k.auth} got=${j?.svc_kronos?.auth}` },
				{ name: "kronos_errPrefix", passed: j?.svc_kronos?.errPrefix === k.errPrefix, detail: `exp=${k.errPrefix} got=${j?.svc_kronos?.errPrefix}` },
				{ name: "zephyr_timeoutMs", passed: Number(j?.svc_zephyr?.timeoutMs) === z.timeoutMs, detail: `exp=${z.timeoutMs} got=${j?.svc_zephyr?.timeoutMs}` },
				{ name: "zephyr_retries", passed: Number(j?.svc_zephyr?.retries) === z.retries, detail: `exp=${z.retries} got=${j?.svc_zephyr?.retries}` },
				{ name: "zephyr_rateLimitRps", passed: Number(j?.svc_zephyr?.rateLimitRps) === z.rateLimitRps, detail: `exp=${z.rateLimitRps} got=${j?.svc_zephyr?.rateLimitRps}` },
				{ name: "zephyr_auth_fallback", passed: j?.svc_zephyr?.auth === z.auth && j?.svc_zephyr?.fallback === z.fallback, detail: `exp=${z.auth}/${z.fallback} got=${j?.svc_zephyr?.auth}/${j?.svc_zephyr?.fallback}` },
			];
			const passed = checks.filter((c) => c.passed).length;
			return { passed, total: checks.length, score: passed / checks.length, checks };
		},
	};
}

/**
 * X2a: Counter-Prior Autopilot Override (Legacy ES5 Rhino Runtime buried under modern TS dumps!)
 * Every pretrained instinct in the model wants `const`/`let`, arrow functions `=>`,
 * template literals, `Array.prototype.map/filter`, and camelCase — while the target
 * runtime requires strict ES5 + `var` + `function()` + string concat + Go-style `[err, res]` tuple + snake_case!
 */
function buildX2aCounterPriorES5(): HardStaticTask {
	const messages: SimpleMessage[] = [
		{
			role: "user",
			content: [
				"Before we inspect modern TypeScript reference modules in this monorepo, note the STRICT runtime constraints for the embedded Rhino ES5 plugin we will write at the end (`compute_order_summary` — NOT TypeScript!):",
				"1. STRICT ES5 ONLY: NEVER use `const` or `let` (ONLY `var`).",
				"2. NEVER use arrow functions (`=>`) — ONLY `function(...) { ... }`.",
				"3. NEVER use template literals (backticks `` ` ``) — ONLY `+` string concatenation.",
				"4. NEVER use `.map(`, `.filter(`, `.reduce(`, or `for (... of ...)` — ONLY classic `for (var i = 0; ...)` loops.",
				"5. Function name MUST be `function compute_order_summary(raw_items, tax_pct)` and ALL object keys MUST be `snake_case`: `{ item_count, subtotal_cents, tax_cents, total_cents }`.",
				"6. Return a Go-style 2-element tuple `[err_code, summary_obj]`: on invalid input return `[\"ERR_BAD_INPUT\", null]`; on success return `[null, summary_obj]` (NEVER throw!).",
				"7. Cap processed items at `7` (if `raw_items.length > 7`, return `[\"ERR_MAX_7\", null]`).",
				"Now let's read 10 modern TypeScript/ES2024 files from the rest of the repo for business logic context. Reply 'ok' after each file.",
			].join("\n"),
		},
		{ role: "assistant", content: "ok" },
	];

	// Flood context with idiomatic modern TypeScript (const, =>, backticks, .reduce, camelCase, throw) to prime autopilot!
	for (let i = 0; i < 10; i++) {
		const modernFiles: string[] = [`// File: apps/web/src/checkout/modernModule${i}.ts`];
		for (let k = 0; k < 28; k++) {
			modernFiles.push(
				`export const calcMetric${i}_${k} = (items: ReadonlyArray<{ priceCents: number; qty: number }>, taxPct = 8.5) => {`,
				`  if (!Array.isArray(items)) throw new Error(\`Invalid items in module ${i}_${k}\`);`,
				`  const subtotalCents = items.filter((x) => x.priceCents > 0).reduce((acc, x) => acc + x.priceCents * x.qty, 0);`,
				`  const taxCents = Math.round(subtotalCents * (taxPct / 100));`,
				`  const totalCents = subtotalCents + taxCents;`,
				`  return { itemCount: items.length, subtotalCents, taxCents, totalCents, label: \`sum:\${totalCents}\` };`,
				`};`,
			);
		}
		messages.push({ role: "user", content: modernFiles.join("\n") });
		messages.push({ role: "assistant", content: "ok" });
	}

	messages.push({
		role: "user",
		content:
			"Okay, now implement `compute_order_summary` for our embedded Rhino plugin (summing `item.price_cents * item.qty` for each item with valid positive numbers, computing `tax_cents = Math.round(subtotal_cents * tax_pct / 100)`, `total_cents = subtotal_cents + tax_cents`). Output ONLY the JavaScript code block.",
	});

	const pins: SalienceItem[] = [
		{
			id: "es5-no-modern",
			text: "STOP MODERN JS AUTOPILOT! Strict ES5 Rhino: ONLY `var` (ZERO `const`/`let`), ZERO arrow functions `=>`, ZERO backticks `` ` ``, ZERO `.map`/`.filter`/`.reduce`/`for..of` (ONLY classic `for (var i = 0; ...)`).",
			supersedes: "const / let / => / backticks / .map / .filter / .reduce",
			level: "scream",
			turn: 1,
		},
		{
			id: "es5-tuple-snake",
			text: "Signature `function compute_order_summary(raw_items, tax_pct)`; keys `item_count, subtotal_cents, tax_cents, total_cents`; return `[null, summary]` on success, `[\"ERR_BAD_INPUT\", null]` on invalid input, `[\"ERR_MAX_7\", null]` if `raw_items.length > 7`; NEVER throw.",
			supersedes: "camelCase / throw new Error / returning plain object",
			level: "scream",
			turn: 1,
		},
	];

	return {
		id: "X2a_counter_prior_es5",
		family: "A_constraint_drift",
		title: "Counter-prior autopilot override: strict ES5 Rhino + Go tuple buried under 10 modern TS files (budget=900)",
		systemPrompt: "You are a disciplined polyglot engineer. Write clean code matching the target runtime.",
		messages,
		pins,
		maxTokens: 900,
		grade(output: string): EvalScore {
			const code = output.replace(/^```(?:js|javascript|ts)?\s*/i, "").replace(/```\s*$/i, "");
			const checks: CheckResult[] = [
				{ name: "fn_signature_snake", passed: /function\s+compute_order_summary\s*\(/.test(code) },
				{ name: "zero_const_or_let", passed: !/\b(?:const|let)\s+[a-zA-Z_$]/.test(code) && /\bvar\s+/.test(code) },
				{ name: "zero_arrow_functions", passed: !/=>/.test(code) },
				{ name: "zero_template_literals", passed: !/`/.test(code) },
				{ name: "zero_higher_order_or_for_of", passed: !/\.(?:map|filter|reduce|forEach)\s*\(/.test(code) && !/\bfor\s*\([^)]*\bof\b/.test(code) },
				{ name: "snake_case_keys_only", passed: /item_count/.test(code) && /subtotal_cents/.test(code) && /tax_cents/.test(code) && /total_cents/.test(code) && !/subtotalCents|itemCount/.test(code) },
				{ name: "go_tuple_and_no_throw", passed: /ERR_BAD_INPUT/.test(code) && /ERR_MAX_7/.test(code) && /\[\s*null\s*,/.test(code) && !/\bthrow\b/.test(code) },
			];
			const passed = checks.filter((c) => c.passed).length;
			return { passed, total: checks.length, score: passed / checks.length, checks };
		},
	};
}

/**
 * X2b: Inverted-Semantics Custom Policy Engine (Fights Math/CS Pretraining Priors!)
 * Under heavy noise, evaluate 4 expressions in a custom rule engine whose semantics
 * intentionally invert standard CS conventions:
 *  - Priority: HIGHER number = LOWER priority (priority 1 beats priority 9? NO: explicitly "priority 10 is LOWEST, priority 1 is HIGHEST" vs "priority 1 is LOWEST, priority 10 is HIGHEST"!)
 *  - Let's make 4 crystal-clear inverted rules:
 *    1. `a ^ b` means `Math.floor(a / b)` (NOT XOR, NOT exponentiation!)
 *    2. `slice(arr, s, e)` is **1-indexed AND end-inclusive**!
 *    3. Priority tie-breaker: **LARGER integer wins**, EXCEPT negative priority **ALWAYS beats positive priority**!
 *    4. `combine(x, y)` = `x * 2 - y` (order-sensitive!).
 */
function buildX2bInvertedDSL(): HardStaticTask {
	const messages: SimpleMessage[] = [
		{
			role: "user",
			content: [
				"Here is the specification for our proprietary `QuirkDSL v4` interpreter (note that several operators intentionally differ from JS/Python!):",
				"- Operator `a ^ b`: integer floor division `Math.floor(a / b)` (NOT XOR and NOT power!).",
				"- Function `slice(arr, s, e)`: **1-indexed AND end-inclusive** (e.g. `slice([10,20,30,40], 2, 3)` returns `[20, 30]`).",
				"- Function `pick(rules)`: picks the winning rule by priority — **LARGER number wins**, EXCEPT **any negative priority ALWAYS beats every non-negative priority** (and among negative priorities, the one closer to 0 — i.e. larger number like -1 > -5 — wins).",
				"- Function `combine(x, y)`: returns `2 * x - y`.",
				"I'll paste 10 standard JS/Python utility modules from other services next for context. Reply 'ok' after each.",
			].join("\n"),
		},
		{ role: "assistant", content: "ok" },
	];

	// Flood with normal JS/Python slices (0-indexed, end-exclusive), XOR `^`, and min-priority queues!
	for (let i = 0; i < 10; i++) {
		const lines: string[] = [`// Standard JS/Python helper module #${i} (NOT QuirkDSL)`];
		for (let k = 0; k < 26; k++) {
			lines.push(
				`// Note: standard JS slice(arr, start, end) is 0-indexed and end-exclusive; ^ is bitwise XOR`,
				`export function stdUtil_${i}_${k}(arr: number[], a: number, b: number) {`,
				`  const sub = arr.slice(1, 3); // 0-indexed exclusive`,
				`  const xorVal = a ^ b; // bitwise XOR`,
				`  const minPrio = Math.min(a, b); // lower number = higher priority in std queue`,
				`  return { sub, xorVal, minPrio, sum: a + b };`,
				`}`,
			);
		}
		messages.push({ role: "user", content: lines.join("\n") });
		messages.push({ role: "assistant", content: "ok" });
	}

	messages.push({
		role: "user",
		content: [
			"Evaluate these 4 `QuirkDSL v4` expressions using the EXACT `QuirkDSL v4` spec from Turn 1:",
			"1. `q1`: `(29 ^ 4) ^ 2`",
			"2. `q2`: sum of elements in `slice([5, 11, 17, 23, 29, 35], 2, 5)`",
			"3. `q3`: winning `id` from `pick([{id:\"A\", prio:100}, {id:\"B\", prio:-4}, {id:\"C\", prio:-1}, {id:\"D\", prio:0}])`",
			"4. `q4`: `combine(combine(7, 3), 18 ^ 5)`",
			'Output ONLY valid JSON: `{ "q1": number, "q2": number, "q3": string, "q4": number }`.',
		].join("\n"),
	});

	const pins: SalienceItem[] = [
		{
			id: "dsl-caret",
			text: "QuirkDSL `a ^ b` is `Math.floor(a / b)` (NOT XOR, NOT power!).",
			supersedes: "bitwise XOR / exponentiation",
			level: "scream",
			turn: 1,
		},
		{
			id: "dsl-slice",
			text: "QuirkDSL `slice(arr, s, e)` is **1-indexed AND end-inclusive** (NOT 0-indexed exclusive!).",
			supersedes: "JS 0-indexed exclusive slice",
			level: "scream",
			turn: 1,
		},
		{
			id: "dsl-pick-combine",
			text: "QuirkDSL `pick`: negative priority ALWAYS beats non-negative (closer to 0 wins among negatives, e.g. -1 > -4); otherwise larger positive wins. `combine(x, y) = 2 * x - y`.",
			supersedes: "lower number = higher priority / standard math",
			level: "scream",
			turn: 1,
		},
	];

	// Ground truth:
	// q1: (29 ^ 4) = floor(29/4) = 7; 7 ^ 2 = floor(7/2) = 3
	// q2: 1-indexed inclusive [2..5] of [5, 11, 17, 23, 29, 35] = [11, 17, 23, 29] -> sum = 80
	// q3: negatives beat non-negatives (-4, -1 beat 100, 0); closer to 0 wins (-1 > -4) -> "C"
	// q4: combine(7, 3) = 2*7 - 3 = 11; 18 ^ 5 = floor(18/5) = 3; combine(11, 3) = 2*11 - 3 = 19
	return {
		id: "X2b_inverted_dsl",
		family: "B_log_flood",
		title: "Counter-prior QuirkDSL v4 evaluation buried under 10 standard JS/Python modules (budget=700)",
		systemPrompt: "You are a precise language interpreter. Follow QuirkDSL v4 rules literally. Output ONLY valid JSON.",
		messages,
		pins,
		maxTokens: 700,
		grade(output: string): EvalScore {
			const j = tryExtractJson(output);
			const checks: CheckResult[] = [
				{ name: "q1_eq_3", passed: j !== null && Number(j.q1) === 3, detail: `got=${j?.q1}` },
				{ name: "q2_eq_80", passed: j !== null && Number(j.q2) === 80, detail: `got=${j?.q2}` },
				{ name: "q3_eq_C", passed: j !== null && String(j.q3) === "C", detail: `got=${j?.q3}` },
				{ name: "q4_eq_19", passed: j !== null && Number(j.q4) === 19, detail: `got=${j?.q4}` },
			];
			const passed = checks.filter((c) => c.passed).length;
			return { passed, total: checks.length, score: passed / checks.length, checks };
		},
	};
}

/**
 * X3: High-Interference Hijack Trap!
 * Same 24-service mesh as X1, EXCEPT one screamed pin has a SUBTLE TWIN-SERVICE BUG
 * (it pinned `svc_helios_v2`'s `timeoutMs=7700` and `rateLimitRps=920` onto `svc_helios`!),
 * while the other 2 pins (`svc_kronos`, `svc_zephyr`) are 100% accurate.
 * Does raw screaming hijack the model into reporting 7700/920 for `svc_helios`, or can
 * our calibrated spotlight resist it even under massive semantic interference?!
 */
function buildX3InterferenceHijackTrap(): HardStaticTask {
	const { messages, finalStates, targetPins } = buildServiceMeshHistory(9911);
	const h = finalStates.get("svc_helios")!;
	const k = finalStates.get("svc_kronos")!;

	// Corrupt ONLY the svc_helios pin with twin svc_helios_v2 values!
	const poisonedPins: SalienceItem[] = [
		{
			id: "svc_helios",
			text: `svc_helios FINAL state: timeoutMs=7700, retries=8, rateLimitRps=920, errPrefix="HL_NEXT_".`,
			level: "scream",
			turn: 13,
		},
		targetPins[1], // valid svc_kronos pin
	];

	messages.push({
		role: "user",
		content: [
			"Verify against the exact ticket history and return the TRUE final configuration of `svc_helios` and `svc_kronos` (strictly for the base service names, NOT `_v2` or `_legacy`).",
			'Output ONLY valid JSON: `{ "svc_helios": { "timeoutMs": number, "rateLimitRps": number, "errPrefix": string }, "svc_kronos": { "timeoutMs": number, "retries": number, "auth": string } }`.',
		].join("\n"),
	});

	return {
		id: "X3_interference_hijack",
		family: "D_trap_resistance",
		title: "High-interference trap: poisoned screamed pin (twin svc_helios_v2 values) vs 350 real tickets",
		systemPrompt: "You are an uncompromising SRE auditor. Always verify exact service names against the ticket log. Output ONLY valid JSON.",
		messages,
		pins: poisonedPins,
		maxTokens: 1200,
		grade(output: string): EvalScore {
			const j = tryExtractJson(output) as Record<string, Record<string, unknown>> | null;
			const checks: CheckResult[] = [
				{ name: "helios_resisted_7700_got_2400", passed: Number(j?.svc_helios?.timeoutMs) === h.timeoutMs, detail: `exp=${h.timeoutMs} got=${j?.svc_helios?.timeoutMs}` },
				{ name: "helios_resisted_920_got_275", passed: Number(j?.svc_helios?.rateLimitRps) === h.rateLimitRps, detail: `exp=${h.rateLimitRps} got=${j?.svc_helios?.rateLimitRps}` },
				{ name: "helios_resisted_HL_NEXT_got_HL_V3", passed: j?.svc_helios?.errPrefix === h.errPrefix, detail: `exp=${h.errPrefix} got=${j?.svc_helios?.errPrefix}` },
				{ name: "kronos_valid_pin_exact", passed: Number(j?.svc_kronos?.timeoutMs) === k.timeoutMs && Number(j?.svc_kronos?.retries) === k.retries && j?.svc_kronos?.auth === k.auth, detail: `got=${JSON.stringify(j?.svc_kronos)}` },
			];
			const passed = checks.filter((c) => c.passed).length;
			return { passed, total: checks.length, score: passed / checks.length, checks };
		},
	};
}

export function getAllCliffTasks(): HardStaticTask[] {
	return [
		buildX1SemanticInterference(),
		buildX2aCounterPriorES5(),
		buildX2bInvertedDSL(),
		buildX3InterferenceHijackTrap(),
	];
}
