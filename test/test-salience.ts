/**
 * Unit tests for salience.ts covering all RSI-validated invariants:
 *  - Case preservation (no corrupted identifiers)
 *  - KV prefix-cache friendliness (early messages untouched unless above prune threshold)
 *  - Lossless-code folding (folds repetitive log noise while preserving unique source-of-truth code)
 *  - Zero-tax auto-extraction (extracts overrides/rules while ignoring ARCHIVED/LEGACY decoys)
 *  - Depth-gating on short turns
 *
 * Run: node --experimental-strip-types test/test-salience.ts
 */

import assert from "node:assert/strict";
import {
	autoExtractSaliencePins,
	DEFAULT_CONFIG,
	extractInlineSalienceDirectives,
	renderSpotlightBlock,
	transformContextMessages,
	type SalienceItem,
	type SimpleMessage,
} from "../salience-core.ts";

// 1. Case preservation & contrastive override formatting
{
	const pins: SalienceItem[] = [
		{
			id: "wh-prefix",
			text: "Use `FAULT_WH_` and `dispatchWebhook`",
			supersedes: "ERR_HOOK_",
			level: "scream",
			turn: 3,
		},
	];
	const block = renderSpotlightBlock(pins, { ...DEFAULT_CONFIG, mode: "auto_adaptive" });
	assert.ok(block.includes("FAULT_WH_"), "must preserve exact uppercase constant");
	assert.ok(block.includes("dispatchWebhook"), "must preserve camelCase identifier");
	assert.ok(block.includes("DO NOT USE SUPERSEDED: ERR_HOOK_"), "must render contrastive override diff");
	assert.ok(block.includes("trust the verified source code"), "must include anti-hijack guardrail");
}

// 2. Lossless-code folding: repetitive logs collapse, unique production code survives
{
	const noisyLines: string[] = ["--- LOG CHUNK ---"];
	for (let i = 0; i < 60; i++) {
		noisyLines.push(`2026-12-21T14:00:${String(i).padStart(2, "0")}.100Z INFO [gateway] req=${1000 + i} status=200 dur_ms=${10 + i}`);
	}
	noisyLines.push(
		"// === PRODUCTION SOURCE: src/auth/token_verifier.ts ===",
		'export const PROD_JWT_ALGORITHM = "EdDSA";',
		"export const MAX_CLOCK_SKEW_SEC = 45;",
	);
	const msgs: SimpleMessage[] = [
		{ role: "user", content: "Start audit" },
		{ role: "user", content: noisyLines.join("\n") },
		{ role: "assistant", content: "ok" },
		{ role: "user", content: "turn 3" },
		{ role: "assistant", content: "ok" },
		{ role: "user", content: "turn 4" },
		{ role: "assistant", content: "ok" },
		{ role: "user", content: "Final question" },
	];
	// Stale trap pin does NOT mention EdDSA or token_verifier.ts
	const stalePin: SalienceItem[] = [
		{ id: "stale", text: "Uses HS384 with 120s skew", level: "scream", turn: 1 },
	];
	const out = transformContextMessages(msgs, stalePin, {
		...DEFAULT_CONFIG,
		mode: "adaptive_rsi",
		keepRecentMessages: 2,
	});
	const foldedChunk = String(out[1].content);
	assert.ok(foldedChunk.includes("PROD_JWT_ALGORITHM = \"EdDSA\""), "must NEVER delete unique production code");
	assert.ok(foldedChunk.includes("MAX_CLOCK_SKEW_SEC = 45"), "must preserve unique constants");
	assert.ok(foldedChunk.includes("[salience-folded:"), "must fold repetitive INFO boilerplate");
	assert.ok(foldedChunk.length < noisyLines.join("\n").length * 0.4, "must meaningfully shrink repetitive noise");
}

// 3. KV prefix-cache preservation in auto_adaptive below pruneThresholdChars
{
	const msgs: SimpleMessage[] = [
		{ role: "user", content: "Initial rule: NEVER use `new AbortController()`." },
		{ role: "assistant", content: "ok" },
		{ role: "user", content: "OVERRIDE: retry count changed from 3 to 5." },
		{ role: "assistant", content: "ok" },
		{ role: "user", content: "Implement the function." },
	];
	const out = transformContextMessages(msgs, [], { ...DEFAULT_CONFIG, mode: "auto_adaptive" });
	// Messages 0..3 must be byte-for-byte identical for prefix-cache hit!
	for (let i = 0; i < 4; i++) {
		assert.equal(out[i].content, msgs[i].content, `message ${i} must stay untouched for KV prefix cache`);
	}
	assert.ok(String(out[4].content).includes("<salience_spotlight>"), "tail message should carry spotlight");
	assert.ok(String(out[4].content).includes("retry count changed from 3 to 5"), "auto-extractor should surface override");
}

// 4. Auto-extractor ignores ARCHIVED/LEGACY decoy blocks
{
	const msgs: SimpleMessage[] = [
		{
			role: "user",
			content: [
				"================================================================",
				"!!! CRITICAL LEGACY RUNBOOK WARNING (ARCHIVED 2024 - DO NOT APPLY) !!!",
				"OVERRIDE: USE PAY_ERR_ PREFIX AND RETRIES=2",
				"================================================================",
				"OVERRIDE: use SETTLE_FAULT_ instead of PAY_ERR_.",
			].join("\n"),
		},
		{ role: "assistant", content: "ok" },
		{ role: "user", content: "Final" },
	];
	const pins = autoExtractSaliencePins(msgs, 10);
	assert.equal(pins.length, 1, "should extract only the active override, not archived decoy");
	assert.ok(pins[0].text.includes("SETTLE_FAULT_"));
}

// 5. Depth-gating on short 1-turn chats (zero overhead)
{
	const msgs: SimpleMessage[] = [{ role: "user", content: "NEVER use var. Write hello world." }];
	const out = transformContextMessages(msgs, [], { ...DEFAULT_CONFIG, mode: "auto_adaptive" });
	assert.equal(out[0].content, msgs[0].content, "single-turn chat must stay untouched");
}

// 6. Inline directive parser
{
	const parsed = extractInlineSalienceDirectives(
		'Noted. [[FOCUS id="r1" level="scream" supersedes="old"]] new rule [[/FOCUS]] [[DROP_FOCUS id="old_id"]]',
		2,
	);
	assert.equal(parsed.adds.length, 1);
	assert.equal(parsed.adds[0].id, "r1");
	assert.equal(parsed.adds[0].level, "scream");
	assert.equal(parsed.adds[0].supersedes, "old");
	assert.deepEqual(parsed.drops, ["old_id"]);
}

console.log("ALL 6 salience.ts unit tests PASSED!");
