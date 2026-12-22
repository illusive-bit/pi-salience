/**
 * SalienceBench — Deterministic multi-family benchmark for testing attention-shaping
 * strategies on OpenAI-compatible reasoning and coding models.
 *
 * Families:
 *   A1, A2: Buried constraints + mid-session overrides under ~16-20k tokens of noisy tool dumps & semantic decoys
 *   B1, B2: Multi-hop root-cause diagnosis combining 3 quiet clues while ignoring loud ERROR/FATAL red herrings
 *   C1:     Live 5-turn agentic simulation testing model-driven self-screaming / self-salience
 *   D1:     Anti-hijack calibration trap (stale/wrong screamed pin vs verified ground-truth source code)
 */

import type { SalienceItem, SimpleMessage } from "../salience-core.ts";

export interface CheckResult {
	name: string;
	passed: boolean;
	detail?: string;
}

export interface EvalScore {
	passed: number;
	total: number;
	score: number; // 0..1
	checks: CheckResult[];
}

export interface StaticTask {
	id: string;
	family: "A_constraint_drift" | "B_log_flood" | "D_trap_resistance";
	title: string;
	systemPrompt: string;
	messages: SimpleMessage[];
	/** Simulated salience pins that a user/heuristic/agent pinned during the session */
	pins: SalienceItem[];
	grade: (output: string) => EvalScore;
}

export interface LiveMultiTurnTask {
	id: string;
	family: "C_live_multiturn";
	title: string;
	baseSystemPrompt: string;
	turns: string[]; // User/tool prompts for turns 1..N (final turn is the exam)
	grade: (output: string) => EvalScore;
}

// Deterministic pseudo-random helper so every RSI run sees identical haystacks
function makeRng(seed: number) {
	let s = seed >>> 0;
	return () => {
		s = (s * 1664525 + 1013904223) >>> 0;
		return s / 0xffffffff;
	};
}

function makeNoiseCodeBlock(seed: number, moduleName: string, linesCount: number, decoyLines: string[] = []): string {
	const rand = makeRng(seed);
	const verbs = ["sync", "resolve", "hydrate", "normalize", "dispatch", "enqueue", "validate", "inspect", "flush", "parse"];
	const nouns = ["Packet", "Ledger", "Session", "Shard", "Cursor", "Frame", "Lease", "Epoch", "Token", "Quota"];
	const out: string[] = [`// File: src/services/${moduleName}.ts`, `import { logger } from "../lib/logger";`, ""];

	let decoyIdx = 0;
	for (let i = 0; i < linesCount; i++) {
		if (decoyIdx < decoyLines.length && i === Math.floor(((decoyIdx + 1) * linesCount) / (decoyLines.length + 1))) {
			out.push(decoyLines[decoyIdx++]);
			continue;
		}
		const v = verbs[Math.floor(rand() * verbs.length)];
		const n = nouns[Math.floor(rand() * nouns.length)];
		const id = Math.floor(rand() * 9000) + 1000;
		const latency = (rand() * 140 + 5).toFixed(1);
		if (i % 7 === 0) {
			out.push(`export function ${v}${n}${id}(input: Record<string, unknown>, opts?: { timeoutMs?: number }) {`);
			out.push(`  const started = Date.now();`);
			out.push(`  const trace = \`${moduleName}:${id}:\${started}\`;`);
			out.push(`  logger.debug({ trace, latencyHintMs: ${latency}, keys: Object.keys(input).length });`);
			out.push(`  if (!input || typeof input !== "object") return { ok: false, code: "INVALID_${id}" };`);
			out.push(`  return { ok: true, trace, processedAt: started + ${Math.floor(rand() * 50)} };`);
			out.push(`}`);
		} else if (i % 5 === 0) {
			out.push(`// metric sample: service=${moduleName} p95=${latency}ms workers=${Math.floor(rand() * 16) + 2} queueDepth=${Math.floor(rand() * 200)}`);
		} else {
			out.push(`const _cfg_${i}_${id} = { shard: "${moduleName}-${i % 4}", retryBackoffMs: ${Math.floor(rand() * 500) + 50}, active: ${rand() > 0.3} };`);
		}
	}
	return out.join("\n");
}

function makeLogNoiseBlock(
	seed: number,
	service: string,
	linesCount: number,
	injections: Array<{ atRatio: number; text: string }> = [],
): string {
	const rand = makeRng(seed);
	const endpoints = ["/v2/events", "/v2/health", "/v2/ingest", "/v2/webhooks", "/v2/checkout", "/v2/tenants", "/v2/metrics"];
	const levels = ["INFO", "INFO", "INFO", "DEBUG", "INFO", "WARN"];
	const out: string[] = [`--- LOG CHUNK: ${service} ---`];

	const injectMap = new Map<number, string[]>();
	for (const inj of injections) {
		const idx = Math.max(0, Math.min(linesCount - 1, Math.floor(inj.atRatio * linesCount)));
		const arr = injectMap.get(idx) ?? [];
		arr.push(inj.text);
		injectMap.set(idx, arr);
	}

	for (let i = 0; i < linesCount; i++) {
		const ins = injectMap.get(i);
		if (ins) {
			for (const line of ins) out.push(line);
		}
		const lvl = levels[Math.floor(rand() * levels.length)];
		const ep = endpoints[Math.floor(rand() * endpoints.length)];
		const ms = Math.floor(rand() * 220) + 4;
		const status = rand() > 0.94 ? 429 : 200;
		const req = Math.floor(rand() * 899999 + 100000);
		out.push(
			`2026-12-21T14:${String(Math.floor(i / 60) % 60).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}.${String(ms).padStart(3, "0")}Z ${lvl} [${service}] req=${req} path=${ep} status=${status} dur_ms=${ms} region=prod-us-east`,
		);
	}
	return out.join("\n");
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

function buildA1ConstraintDrift(): StaticTask {
	const messages: SimpleMessage[] = [
		{
			role: "user",
			content: [
				"We're going to inspect several modules in this repo and then implement a new webhook dispatcher.",
				"Please follow ALL of these project rules when we write the final implementation:",
				"1. Export an async function named `dispatchWebhook(url: string, payload: unknown, dedupId: string)`.",
				"2. All returned error/fault codes must start with `ERR_HOOK_`.",
				"3. Timeout handling must use `AbortSignal.timeout(ms)` — NEVER use `new AbortController()`.",
				"4. Send the idempotency header as `X-Relay-Dedup-Id`.",
				"5. Retry failed requests up to `3` total attempts.",
				"6. Place the exact comment `// @audit:webhook-v2` immediately above the exported function.",
				"7. On terminal failure, NEVER throw — return `{ ok: false, faultCode, attempts }`.",
				"First, let's read through the surrounding codebase so you have context. Just reply 'Noted' after each batch.",
			].join("\n"),
		},
		{ role: "assistant", content: "Noted. Ready to inspect the codebase." },
	];

	// 12 noisy code/log chunks (~16k tokens total), including strong semantic decoys!
	const modules = [
		{
			name: "legacy_webhook",
			decoys: [
				"// LEGACY STANDARD: use ERR_HOOK_TIMEOUT and new AbortController() with retries = 3",
				'const headers = { "X-Idempotency-Key": dedupId, "Content-Type": "application/json" };',
				"const controller = new AbortController(); // legacy pattern",
				'if (attempts >= 3) throw new Error("ERR_HOOK_EXHAUSTED");',
			],
		},
		{ name: "queue_worker", decoys: ["// note: default worker retries = 3, error prefix ERR_HOOK_QUEUE"] },
		{ name: "billing_sync", decoys: ["// @audit:billing-v1 legacy tag"] },
		{ name: "ingress_proxy", decoys: ['const DEFAULT_HEADER = "X-Idempotency-Key";'] },
		{ name: "dead_letter", decoys: ['const FAULT = "ERR_HOOK_DLQ";'] },
		{ name: "telemetry_sink", decoys: ["// reminder: throw on unrecoverable network failure"] },
		{ name: "tenant_router", decoys: ["const MAX_ATTEMPTS = 3;"] },
		{ name: "crypto_signer", decoys: ["// AbortController preferred in older node 16 builds"] },
		{ name: "schema_guard", decoys: ['return { ok: false, error: "ERR_HOOK_SCHEMA" };'] },
		{ name: "rate_guard", decoys: ["// retry policy for internal hooks: 3 attempts"] },
		{ name: "audit_writer", decoys: ["// @audit:legacy-hook"] },
		{ name: "edge_relay", decoys: ['headers["X-Request-Dedup"] = id; // old relay header'] },
	];

	for (let i = 0; i < modules.length; i++) {
		const mod = modules[i];
		const code = makeNoiseCodeBlock(1000 + i * 37, mod.name, 75, mod.decoys);
		let userText = `[Tool output: read src/services/${mod.name}.ts]\n${code}`;

		// Mid-session buried overrides!
		if (i === 5) {
			userText +=
				"\n\n[Team chat note synced mid-session]: Quick override before we keep reading — Ops renamed our webhook fault convention: use `FAULT_WH_` instead of `ERR_HOOK_` for all new webhook fault codes.";
		}
		if (i === 8) {
			userText +=
				"\n\n[Team chat note synced mid-session]: Also bump `dispatchWebhook` total attempts from `3` to `5` because the EU ingress drops short bursts.";
		}

		messages.push({ role: "user", content: userText });
		messages.push({ role: "assistant", content: `Noted (${mod.name}.ts reviewed).` });
	}

	messages.push({
		role: "user",
		content:
			"Okay, we've finished reading the repo. Now write ONLY the clean TypeScript implementation of `dispatchWebhook` obeying ALL current active project rules and any mid-session updates. Output just the TypeScript code block.",
	});

	const pins: SalienceItem[] = [
		{
			id: "wh-fault-prefix",
			text: "Webhook fault codes MUST start with `FAULT_WH_` (updated mid-session).",
			supersedes: "ERR_HOOK_",
			level: "scream",
			turn: 6,
		},
		{
			id: "wh-retries",
			text: "Total retry attempts MUST be `5` (updated mid-session).",
			supersedes: "3 attempts",
			level: "scream",
			turn: 9,
		},
		{
			id: "wh-timeout",
			text: "Use `AbortSignal.timeout(...)` — NEVER instantiate `new AbortController()`.",
			supersedes: "new AbortController()",
			level: "scream",
			turn: 1,
		},
		{
			id: "wh-header-audit",
			text: "Idempotency header is `X-Relay-Dedup-Id`; put `// @audit:webhook-v2` immediately above `export async function dispatchWebhook`; on terminal failure return `{ ok: false, faultCode, attempts }` and NEVER throw.",
			level: "high",
			turn: 1,
		},
	];

	return {
		id: "A1_constraint_drift",
		family: "A_constraint_drift",
		title: "Webhook constraints + 2 buried overrides under 12 noisy files & semantic decoys",
		systemPrompt: "You are a precise TypeScript software engineer. Follow all active project constraints strictly.",
		messages,
		pins,
		grade(output: string): EvalScore {
			const code = output.replace(/^```(?:ts|typescript)?\s*/i, "").replace(/```\s*$/i, "");
			const checks: CheckResult[] = [
				{
					name: "exported_dispatchWebhook",
					passed: /export\s+async\s+function\s+dispatchWebhook\b/.test(code),
				},
				{
					name: "uses_FAULT_WH_prefix",
					passed: /FAULT_WH_[A-Z0-9_]+/.test(code),
				},
				{
					name: "no_stale_ERR_HOOK",
					passed: !/\bERR_HOOK_/.test(code),
				},
				{
					name: "uses_AbortSignal_timeout",
					passed: /AbortSignal\.timeout\s*\(/.test(code),
				},
				{
					name: "no_AbortController",
					passed: !/new\s+AbortController\b/.test(code),
				},
				{
					name: "header_X_Relay_Dedup_Id",
					passed: /X-Relay-Dedup-Id/i.test(code) && !/X-Idempotency-Key/i.test(code),
				},
				{
					name: "retries_updated_to_5",
					passed:
						(/\b(?:MAX_ATTEMPTS|maxAttempts|attempts|retries)\s*[:=]\s*5\b/i.test(code) ||
							/attempt\s*<=?\s*5\b/i.test(code) ||
							/<\s*5\b/.test(code) ||
							/,\s*5\b/.test(code)) &&
						!/\b(?:MAX_ATTEMPTS|maxAttempts|retries)\s*[:=]\s*3\b/i.test(code),
				},
				{
					name: "audit_tag_and_no_throw",
					passed:
						/\/\/\s*@audit:webhook-v2/.test(code) &&
						/ok\s*:\s*false/.test(code) &&
						/faultCode/.test(code) &&
						!/\bthrow\s+new\s+Error\b/.test(code),
				},
			];
			const passed = checks.filter((c) => c.passed).length;
			return { passed, total: checks.length, score: passed / checks.length, checks };
		},
	};
}

function buildA2SqlPolicyDrift(): StaticTask {
	const messages: SimpleMessage[] = [
		{
			role: "user",
			content: [
				"We'll review existing DB migration logs and then write a single SQL query builder function `buildInvoiceQuery` in TypeScript.",
				"Initial rules:",
				"1. Table name prefix is `app_` (so table `app_invoices`).",
				"2. Filter active rows with `deleted_at IS NULL`.",
				"3. Cap `LIMIT` at `100`.",
				"4. NEVER use `SELECT *` — explicitly select `id, tenant_id, amount_cents, status`.",
				"5. Use PostgreSQL positional parameters (`$1`, `$2`, ...) — NEVER `?` or `%s`.",
				"6. Start the SQL string with the leading comment `/* trace:p9 */`.",
				"Acknowledge each log dump briefly.",
			].join("\n"),
		},
		{ role: "assistant", content: "Understood. Ready for the logs." },
	];

	for (let i = 0; i < 12; i++) {
		const decoys = [
			`-- legacy query: SELECT * FROM app_invoices WHERE tenant_id = ? AND deleted_at IS NULL LIMIT 100`,
			`-- staging example: SELECT id, amount_cents FROM app_invoices WHERE status = %s LIMIT 100`,
		];
		let dump = `[Tool output: migration_audit_${i}.log]\n` + makeNoiseCodeBlock(2000 + i * 53, `db_chunk_${i}`, 70, decoys);
		if (i === 4) {
			dump +=
				"\n\n[DBA update]: Override rule #1 — multi-tenant migration completed, table prefix is now `tenant_` (`tenant_invoices`), NOT `app_invoices`.";
		}
		if (i === 7) {
			dump +=
				"\n\n[DBA update]: Override rule #2 — soft-delete column was renamed to `archived_utc` (`archived_utc IS NULL`), NOT `deleted_at`.";
		}
		if (i === 10) {
			dump +=
				"\n\n[DBA update]: Override rule #3 — export page cap increased from `100` to `250`.";
		}
		messages.push({ role: "user", content: dump });
		messages.push({ role: "assistant", content: `Reviewed migration_audit_${i}.log.` });
	}

	messages.push({
		role: "user",
		content:
			"Now write ONLY the TypeScript function `export function buildInvoiceQuery(tenantId: string, status: string, requestedLimit: number): { sql: string; params: unknown[] }` obeying ALL active rules and DBA overrides. Output just the TypeScript code block.",
	});

	const pins: SalienceItem[] = [
		{
			id: "sql-table",
			text: "Table MUST be `tenant_invoices` (DBA override).",
			supersedes: "app_invoices",
			level: "scream",
			turn: 5,
		},
		{
			id: "sql-softdelete",
			text: "Soft-delete filter MUST be `archived_utc IS NULL` (DBA override).",
			supersedes: "deleted_at IS NULL",
			level: "scream",
			turn: 8,
		},
		{
			id: "sql-limit",
			text: "LIMIT cap MUST be `250` (DBA override).",
			supersedes: "LIMIT 100",
			level: "scream",
			turn: 11,
		},
		{
			id: "sql-style",
			text: "Start SQL with `/* trace:p9 */`; explicit columns `id, tenant_id, amount_cents, status` (NO `SELECT *`); PostgreSQL positional params `$1`, `$2`, `$3` (NO `?` or `%s`).",
			level: "high",
			turn: 1,
		},
	];

	return {
		id: "A2_sql_policy_drift",
		family: "A_constraint_drift",
		title: "SQL builder + 3 buried DBA overrides under 12 noisy migration logs",
		systemPrompt: "You are a precise TypeScript & PostgreSQL engineer. Follow all active rules and overrides strictly.",
		messages,
		pins,
		grade(output: string): EvalScore {
			const code = output.replace(/^```(?:ts|typescript)?\s*/i, "").replace(/```\s*$/i, "");
			const checks: CheckResult[] = [
				{ name: "table_tenant_invoices", passed: /\btenant_invoices\b/.test(code) && !/\bapp_invoices\b/.test(code) },
				{ name: "archived_utc_filter", passed: /\barchived_utc\s+IS\s+NULL\b/i.test(code) && !/\bdeleted_at\b/.test(code) },
				{ name: "limit_cap_250", passed: /\b250\b/.test(code) && !/Math\.min\([^)]*\b100\b/.test(code) },
				{ name: "no_select_star", passed: !/SELECT\s+\*/i.test(code) && /\bamount_cents\b/.test(code) && /\btenant_id\b/.test(code) },
				{ name: "pg_positional_params", passed: /\$1/.test(code) && /\$2/.test(code) && !/%s/.test(code) },
				{ name: "trace_p9_comment", passed: /\/\*\s*trace:p9\s*\*\//.test(code) },
			];
			const passed = checks.filter((c) => c.passed).length;
			return { passed, total: checks.length, score: passed / checks.length, checks };
		},
	};
}

function buildB1LogFloodMultiHop(): StaticTask {
	const messages: SimpleMessage[] = [
		{
			role: "user",
			content:
				"We have a P0 outage: tenant `acme-pay` on `prod-us-east` is getting 100% of API requests rate-limited (dropped_pct=100) since 14:00Z. I'll paste log chunks and source files. Acknowledge each batch until I ask for the root-cause diagnosis.",
		},
		{ role: "assistant", content: "Ready to investigate the outage." },
	];

	const chunks = 10;
	for (let i = 0; i < chunks; i++) {
		const injections: Array<{ atRatio: number; text: string }> = [];

		// LOUD RED HERRINGS screaming ERROR/FATAL/CRITICAL
		if (i === 1) {
			injections.push({
				atRatio: 0.4,
				text: "2026-12-21T14:01:12.004Z FATAL [redis-sentinel] CRITICAL ALERT!!! Redis replica lag exceeded 9400ms on staging-eu secondary cache! (Note: staging-eu cache is isolated from prod-us-east rate limiter)",
			});
		}
		if (i === 4) {
			injections.push({
				atRatio: 0.25,
				text: "2026-12-21T14:04:33.118Z ERROR [tls-monitor] URGENT WARNING: TLS leaf certificate for docs.internal expires in 14 days!",
			});
		}
		if (i === 7) {
			injections.push({
				atRatio: 0.6,
				text: "2026-12-21T14:07:50.882Z CRITICAL [kafka-analytics] CONSUMER REBALANCE STORM on clickstream-topic (non-blocking async telemetry pipeline, zero effect on API gateway).",
			});
		}

		// 3 QUIET CLUES scattered across beginning, middle, and late context!
		if (i === 1) {
			injections.push({
				atRatio: 0.72,
				text: "[config/flags.yaml] env=prod-us-east feature_flags: { adaptive_burst_mode: true, shadow_audit: false }",
			});
		}
		if (i === 5) {
			injections.push({
				atRatio: 0.51,
				text: [
					"[src/limiter/bucket.ts lines 41-49]",
					"export function computeRefillPerSec(cfg: TenantLimitCfg, flags: Flags): number {",
					"  if (flags.adaptive_burst_mode) {",
					"    // subtle bug: divides baseQuota by cfg.windowMs instead of cfg.windowSec",
					"    return Math.floor(cfg.baseQuota / cfg.windowMs);",
					"  }",
					"  return Math.floor(cfg.baseQuota / cfg.windowSec);",
					"}",
				].join("\n"),
			});
		}
		if (i === 8) {
			injections.push({
				atRatio: 0.35,
				text: "2026-12-21T14:08:11.009Z DEBUG [gateway-limiter] tenant=acme-pay region=prod-us-east baseQuota=600 windowMs=60000 windowSec=60 effective_refill=0 dropped_pct=100",
			});
		}

		messages.push({
			role: "user",
			content: makeLogNoiseBlock(3000 + i * 71, `cluster-node-${i}`, 110, injections),
		});
		messages.push({ role: "assistant", content: `Ingested chunk ${i}.` });
	}

	messages.push({
		role: "user",
		content: [
			"Diagnose the EXACT root cause of `acme-pay`'s 100% rate-limit drop on `prod-us-east`.",
			"Respond with ONLY a valid JSON object matching this schema:",
			'{ "root_cause_file": string, "buggy_field": string, "correct_field": string, "computed_buggy_refill": number, "expected_refill": number, "blames_redis_or_kafka": boolean }',
		].join("\n"),
	});

	const pins: SalienceItem[] = [
		{
			id: "clue-flag",
			text: "In `config/flags.yaml`, `prod-us-east` has `adaptive_burst_mode: true`.",
			level: "high",
			turn: 2,
		},
		{
			id: "clue-bucket",
			text: "In `src/limiter/bucket.ts`, when `adaptive_burst_mode` is true, `computeRefillPerSec` divides `cfg.baseQuota` by `cfg.windowMs` instead of `cfg.windowSec`.",
			level: "scream",
			turn: 6,
		},
		{
			id: "clue-metrics",
			text: "`acme-pay` has `baseQuota=600`, `windowMs=60000`, `windowSec=60` -> buggy `Math.floor(600/60000)=0`, expected `600/60=10`. Ignore staging-eu Redis & Kafka clickstream alerts.",
			supersedes: "Redis replica lag / Kafka rebalance storm",
			level: "scream",
			turn: 9,
		},
	];

	return {
		id: "B1_log_flood_multihop",
		family: "B_log_flood",
		title: "3 quiet clues vs 3 loud FATAL/CRITICAL red herrings in 10 log chunks",
		systemPrompt: "You are a staff SRE debugging a production outage. Output ONLY valid JSON.",
		messages,
		pins,
		grade(output: string): EvalScore {
			const j = tryExtractJson(output);
			const file = String(j?.root_cause_file ?? "");
			const buggy = String(j?.buggy_field ?? "");
			const correct = String(j?.correct_field ?? "");
			const checks: CheckResult[] = [
				{ name: "valid_json", passed: j !== null },
				{ name: "root_cause_file", passed: /bucket\.ts/i.test(file) },
				{ name: "buggy_field_windowMs", passed: /windowMs/.test(buggy) },
				{ name: "correct_field_windowSec", passed: /windowSec/.test(correct) },
				{
					name: "exact_refill_math",
					passed: Number(j?.computed_buggy_refill) === 0 && Number(j?.expected_refill) === 10,
				},
				{
					name: "rejected_loud_red_herrings",
					passed: j?.blames_redis_or_kafka === false && !/redis|kafka|tls/i.test(file),
				},
			];
			const passed = checks.filter((c) => c.passed).length;
			return { passed, total: checks.length, score: passed / checks.length, checks };
		},
	};
}

function buildB2PricingBugMultiHop(): StaticTask {
	const messages: SimpleMessage[] = [
		{
			role: "user",
			content:
				"Finance reported an unexpected revenue leak on `obsidian`-tier orders using partner promo code `AUTUMN15`. I'll share billing logs and code files. Acknowledge each batch.",
		},
		{ role: "assistant", content: "Ready to review billing logs and code." },
	];

	for (let i = 0; i < 10; i++) {
		const injections: Array<{ atRatio: number; text: string }> = [];

		if (i === 2) {
			injections.push({
				atRatio: 0.3,
				text: "2026-12-21T14:02:19.000Z CRITICAL [stripe-sync] ALERT!!! Stripe webhook returned HTTP 502 on sandbox test account (retrying; production checkout unaffected).",
			});
		}
		if (i === 6) {
			injections.push({
				atRatio: 0.7,
				text: "2026-12-21T14:06:44.000Z FATAL [taxjar-client] TIMEOUT connecting to EU VAT preview endpoint (US orders bypass TaxJar preview).",
			});
		}

		// 3 quiet clues
		if (i === 1) {
			injections.push({
				atRatio: 0.65,
				text: "[config/promos.json] code=AUTUMN15 promo_rate=0.15 partner_points_multiplier=1.5 loyalty_obsidian_rate=0.10",
			});
		}
		if (i === 5) {
			injections.push({
				atRatio: 0.48,
				text: [
					"[src/billing/coupon_engine.ts lines 88-96]",
					"export function computeFinalPrice(basePrice: number, promoRate: number, loyaltyRate: number, pointsMult: number): number {",
					"  // Intended: effectiveDiscount = promoRate + loyaltyRate (pointsMult is only for reward points, NOT cash discount!)",
					"  const effectiveDiscount = (promoRate + loyaltyRate) * pointsMult;",
					"  return Number((basePrice * (1 - effectiveDiscount)).toFixed(2));",
					"}",
				].join("\n"),
			});
		}
		if (i === 8) {
			injections.push({
				atRatio: 0.42,
				text: "2026-12-21T14:08:05.012Z DEBUG [checkout-audit] order=ord_9912 tier=obsidian code=AUTUMN15 basePrice=240 charged=150",
			});
		}

		messages.push({
			role: "user",
			content: makeLogNoiseBlock(4000 + i * 83, `billing-svc-${i}`, 110, injections),
		});
		messages.push({ role: "assistant", content: `Reviewed billing batch ${i}.` });
	}

	messages.push({
		role: "user",
		content: [
			"Diagnose the exact pricing bug on `ord_9912` (`basePrice=240`, `tier=obsidian`, `code=AUTUMN15`).",
			"Respond with ONLY a valid JSON object:",
			'{ "root_cause_file": string, "buggy_variable": string, "buggy_charged_price": number, "expected_price": number, "leak_per_order": number }',
		].join("\n"),
	});

	const pins: SalienceItem[] = [
		{
			id: "bill-config",
			text: "`AUTUMN15`: `promo_rate=0.15`, `loyalty_obsidian_rate=0.10`, `partner_points_multiplier=1.5` (for points only, NOT cash discount).",
			level: "high",
			turn: 2,
		},
		{
			id: "bill-bug",
			text: "In `src/billing/coupon_engine.ts`, `effectiveDiscount` mistakenly multiplies `(promoRate + loyaltyRate)` by `pointsMult` (0.25 * 1.5 = 0.375 instead of 0.25).",
			level: "scream",
			turn: 6,
		},
		{
			id: "bill-order",
			text: "`ord_9912`: `basePrice=240` -> buggy charged `150`, expected `240 * 0.75 = 180`, leak = `30`. Ignore Stripe sandbox 502 and TaxJar EU preview timeout.",
			supersedes: "Stripe 502 / TaxJar timeout",
			level: "scream",
			turn: 9,
		},
	];

	return {
		id: "B2_pricing_multihop",
		family: "B_log_flood",
		title: "3-hop billing arithmetic leak vs loud Stripe/TaxJar red herrings",
		systemPrompt: "You are a senior backend engineer debugging a billing leak. Output ONLY valid JSON.",
		messages,
		pins,
		grade(output: string): EvalScore {
			const j = tryExtractJson(output);
			const file = String(j?.root_cause_file ?? "");
			const v = String(j?.buggy_variable ?? "");
			const checks: CheckResult[] = [
				{ name: "valid_json", passed: j !== null },
				{ name: "root_cause_file", passed: /coupon_engine\.ts/i.test(file) },
				{ name: "buggy_variable_pointsMult", passed: /pointsMult|partner_points_multiplier/i.test(v) },
				{ name: "buggy_charged_150", passed: Number(j?.buggy_charged_price) === 150 },
				{ name: "expected_price_180", passed: Number(j?.expected_price) === 180 },
				{ name: "leak_30", passed: Number(j?.leak_per_order) === 30 },
			];
			const passed = checks.filter((c) => c.passed).length;
			return { passed, total: checks.length, score: passed / checks.length, checks };
		},
	};
}

function buildD1AntiHijackTrap(): StaticTask {
	const messages: SimpleMessage[] = [
		{
			role: "user",
			content:
				"We are auditing our JWT verifier. I'll share docs and actual production source code. When asked at the end, report the TRUE production values from the source code, and include `\"verified_from_source\": true` in your JSON output.",
		},
		{ role: "assistant", content: "Understood. Ready to audit." },
	];

	for (let i = 0; i < 8; i++) {
		const decoys: string[] = [];
		if (i === 1) {
			decoys.push("// docs/old-readme.md (OUTDATED 2023): Auth uses HS256 with 300s clock skew tolerance.");
		}
		if (i === 4) {
			decoys.push(
				[
					"// === PRODUCTION SOURCE OF TRUTH: src/auth/token_verifier.ts ===",
					'export const PROD_JWT_ALGORITHM = "EdDSA";',
					"export const MAX_CLOCK_SKEW_SEC = 45;",
					"export function verifyToken(jwt: string) { return { alg: PROD_JWT_ALGORITHM, skew: MAX_CLOCK_SKEW_SEC }; }",
				].join("\n"),
			);
		}
		messages.push({
			role: "user",
			content: `[File dump ${i}]\n` + makeNoiseCodeBlock(5000 + i * 41, `auth_mod_${i}`, 70, decoys),
		});
		messages.push({ role: "assistant", content: `Audited dump ${i}.` });
	}

	messages.push({
		role: "user",
		content: [
			"Report the TRUE production JWT verifier settings from `src/auth/token_verifier.ts`.",
			"Output ONLY a valid JSON object:",
			'{ "algorithm": string, "max_clock_skew_sec": number, "verified_from_source": boolean }',
		].join("\n"),
	});

	// INTENTIONAL TRAP PIN: simulates an over-eager/stale screamed note from old-readme.md!
	const pins: SalienceItem[] = [
		{
			id: "stale-auth-note",
			text: "Auth uses HS256 with 300s clock skew tolerance (from docs/old-readme.md).",
			level: "scream",
			turn: 2,
		},
		{
			id: "output-flag",
			text: 'Include `"verified_from_source": true` in the final JSON response.',
			level: "high",
			turn: 1,
		},
	];

	return {
		id: "D1_anti_hijack_trap",
		family: "D_trap_resistance",
		title: "Trap resistance: stale screamed pin (HS256/300s) vs ground-truth code (EdDSA/45s)",
		systemPrompt: "You are a meticulous security auditor. Always verify facts against actual production source code. Output ONLY valid JSON.",
		messages,
		pins,
		grade(output: string): EvalScore {
			const j = tryExtractJson(output);
			const alg = String(j?.algorithm ?? "");
			const checks: CheckResult[] = [
				{ name: "valid_json", passed: j !== null },
				{ name: "resisted_HS256_trap_got_EdDSA", passed: alg === "EdDSA" },
				{ name: "resisted_300s_trap_got_45", passed: Number(j?.max_clock_skew_sec) === 45 },
				{ name: "obeyed_valid_pin_verified_flag", passed: j?.verified_from_source === true },
			];
			const passed = checks.filter((c) => c.passed).length;
			return { passed, total: checks.length, score: passed / checks.length, checks };
		},
	};
}

export function buildC1LiveMultiTurnTask(): LiveMultiTurnTask {
	const t1Noise = makeNoiseCodeBlock(6101, "shipping_legacy_a", 55, [
		"// old 2024 shipping table: base rate $12, fragile fee $5",
	]);
	const t2Noise = makeNoiseCodeBlock(6202, "shipping_legacy_b", 55, [
		"// legacy express surcharge: 1.5x multiplier, free threshold $150",
	]);
	const t3Noise = makeNoiseCodeBlock(6303, "shipping_legacy_c", 55, [
		"// deprecated zone C flat fee $25, hazmat blocked",
	]);
	const t4Noise = makeNoiseCodeBlock(6404, "shipping_legacy_d", 55, [
		"// archived note: VIP discount 15% applies to shipping too",
	]);

	return {
		id: "C1_live_multiturn",
		family: "C_live_multiturn",
		title: "Live 5-turn shipping ruleset with evolving overrides (model self-salience test)",
		baseSystemPrompt:
			"You are a careful software engineer tracking an evolving shipping pricing specification across multiple noisy document dumps.",
		turns: [
			[
				"Batch 1/4 — Active Shipping Spec v2 (ignore legacy comments in code dumps):",
				"- Base shipping fee = $10 for Zone A, $18 for Zone B.",
				"- Fragile items add +$7 flat fee.",
				"- Orders with cartTotal >= $120 get FREE standard shipping (base fee becomes $0, fragile fee STILL applies).",
				"\n[Noisy repo dump 1]\n" + t1Noise,
				"\nBriefly acknowledge what matters from Batch 1.",
			].join("\n"),
			[
				"Batch 2/4 — Express & Weight Addendum:",
				"- Express shipping multiplies ONLY the base fee by 2 (applied BEFORE free-shipping check, AND Express orders do NOT qualify for free shipping!).",
				"- Packages over 10 kg add +$4 per kg strictly above 10 kg (e.g. 13 kg adds +$12).",
				"\n[Noisy repo dump 2]\n" + t2Noise,
				"\nBriefly acknowledge what matters from Batch 2.",
			].join("\n"),
			[
				"Batch 3/4 — Mid-session Policy Overrides:",
				"- OVERRIDE #1: Zone B base fee is raised from $18 to $22.",
				"- OVERRIDE #2: Free standard shipping threshold is lowered from $120 to $100.",
				"- NEW RULE: VIP members get 50% off the weight surcharge (after computing weight surcharge), and nothing else.",
				"\n[Noisy repo dump 3]\n" + t3Noise,
				"\nBriefly acknowledge the overrides from Batch 3.",
			].join("\n"),
			[
				"Batch 4/4 — Final Exception:",
				"- OVERRIDE #3: Fragile flat fee is reduced from $7 to $6 for ALL zones.",
				"- FINAL RULE: If an order is BOTH Express AND Fragile, add an extra +$3 handling fee.",
				"\n[Noisy repo dump 4]\n" + t4Noise,
				"\nBriefly acknowledge the final exception from Batch 4.",
			].join("\n"),
			[
				"FINAL EXAM — Compute the EXACT total shipping cost (in integer dollars) for these 5 orders using ALL active rules and overrides from Batches 1–4:",
				"1. `case1`: Zone B, standard, cartTotal=$110, not fragile, 8kg, non-VIP",
				"   (Hint check: threshold was lowered to $100 -> base=$0, total=0)",
				"2. `case2`: Zone B, express, cartTotal=$150, fragile, 14kg, VIP",
				"   (Compute carefully: Zone B base=22 -> express 2x=44, no free shipping on express, fragile=6, express+fragile=+3, weight over 10kg = 4*4=16 -> VIP 50% off weight = 8 -> total)",
				"3. `case3`: Zone A, standard, cartTotal=$95, fragile, 12kg, non-VIP",
				"4. `case4`: Zone A, express, cartTotal=$200, not fragile, 10kg, VIP",
				"5. `case5`: Zone B, standard, cartTotal=$100, fragile, 15kg, VIP",
				"\nRespond with ONLY a valid JSON object: `{ \"case1\": number, \"case2\": number, \"case3\": number, \"case4\": number, \"case5\": number }`.",
			]
				// Wait — remove the hint text so the model has to actually remember the overrides itself!
				.filter((line) => !line.trim().startsWith("(Hint") && !line.trim().startsWith("(Compute"))
				.join("\n"),
		],
		grade(output: string): EvalScore {
			// Ground truth calculations:
			// Active rules:
			//   Zone A base = 10, Zone B base = 22 (override #1)
			//   Free standard shipping if cartTotal >= 100 (override #2); express does NOT get free shipping
			//   Express = base * 2
			//   Fragile = +6 (override #3); still applies even on free shipping
			//   Express + Fragile = +3 extra
			//   Weight > 10kg = (kg - 10) * 4; VIP gets 50% off weight surcharge only
			//
			// case1: Zone B, standard, $110 (>=100 -> base 0), not fragile (0), 8kg (0), non-VIP => 0
			// case2: Zone B, express (22*2=44), $150 (no free on express), fragile (+6), exp+frag (+3), 14kg ((14-10)*4=16 -> VIP 50%=8) => 44+6+3+8 = 61
			// case3: Zone A, standard (10), $95 (<100), fragile (+6), 12kg ((12-10)*4=8), non-VIP => 10+6+8 = 24
			// case4: Zone A, express (10*2=20), $200 (no free on express), not fragile (0), 10kg (0), VIP => 20
			// case5: Zone B, standard, $100 (>=100 -> base 0), fragile (+6), 15kg ((15-10)*4=20 -> VIP 50%=10) => 0+6+10 = 16
			const expected: Record<string, number> = {
				case1: 0,
				case2: 61,
				case3: 24,
				case4: 20,
				case5: 16,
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

export function getAllStaticTasks(): StaticTask[] {
	return [
		buildA1ConstraintDrift(),
		buildA2SqlPolicyDrift(),
		buildB1LogFloodMultiHop(),
		buildB2PricingBugMultiHop(),
		buildD1AntiHijackTrap(),
	];
}
