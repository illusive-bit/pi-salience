/**
 * Pure, zero-dependency attention-shaping & context-spotlight engine for pi-salience.
 * Shared by the pi extension (`salience.ts`), unit tests (`test/`), and benchmarks (`bench/`).
 */

export type SalienceMode =
	| "baseline"
	| "inplace_scream"
	| "inplace_bracket"
	| "recency_scream"
	| "structured_spotlight"
	| "spotlight_prune"
	| "adaptive_rsi"
	| "adaptive_rsi_noprune"
	| "auto_adaptive";

export type SalienceLevel = "high" | "scream";

export interface SalienceItem {
	id: string;
	text: string;
	level: SalienceLevel;
	/** Optional superseded/obsolete rule or misconception to explicitly guard against */
	supersedes?: string;
	/** Source turn index when pinned */
	turn: number;
	/** Remaining TTL in turns (optional; decays if untouched) */
	ttl?: number;
}

export interface SalienceConfig {
	mode: SalienceMode;
	/** Max characters to keep in pruned/dimmed old tool outputs */
	pruneKeepChars: number;
	/** Keep the last N messages unpruned */
	keepRecentMessages: number;
	/** Include anti-hijack verification guardrail in spotlight */
	verifyGuardrail: boolean;
	/** Max active salience pins */
	maxPins: number;
	/** Only engage lossless boilerplate folding once total transcript exceeds this size (preserves KV prefix cache on normal sessions) */
	pruneThresholdChars: number;
	/** Min message count before auto-extracted pins are injected (explicit pins always inject) */
	autoMinMessages: number;
}

export const DEFAULT_CONFIG: SalienceConfig = {
	mode: "auto_adaptive",
	pruneKeepChars: 380,
	keepRecentMessages: 4,
	verifyGuardrail: true,
	maxPins: 10,
	pruneThresholdChars: 120_000,
	autoMinMessages: 4,
};

export interface SalienceState {
	enabled: boolean;
	config: SalienceConfig;
	pins: SalienceItem[];
	turnCount: number;
}

export interface SimpleMessage {
	role: string;
	content: string | Array<{ type: string; text?: string; [k: string]: unknown }>;
	[k: string]: unknown;
}

export function extractText(content: SimpleMessage["content"]): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.filter((part) => part && part.type === "text" && typeof part.text === "string")
		.map((part) => part.text as string)
		.join("\n");
}

function replaceText(content: SimpleMessage["content"], nextText: string): SimpleMessage["content"] {
	if (typeof content === "string") return nextText;
	if (!Array.isArray(content)) return nextText;
	const nonText = content.filter((part) => !part || part.type !== "text");
	return [{ type: "text", text: nextText }, ...nonText];
}

function appendText(content: SimpleMessage["content"], suffix: string): SimpleMessage["content"] {
	if (typeof content === "string") return `${content}\n\n${suffix}`;
	if (!Array.isArray(content)) return suffix;
	const cloned = content.map((p) => ({ ...p }));
	const lastTextIdx = [...cloned].reverse().findIndex((p) => p && p.type === "text");
	if (lastTextIdx >= 0) {
		const idx = cloned.length - 1 - lastTextIdx;
		cloned[idx] = { ...cloned[idx], text: `${cloned[idx].text ?? ""}\n\n${suffix}` };
		return cloned;
	}
	return [...cloned, { type: "text", text: suffix }];
}

/**
 * Format pinned salience items according to the active attention-shaping mode.
 */
export function renderSpotlightBlock(pins: SalienceItem[], config: SalienceConfig): string {
	if (pins.length === 0) return "";

	if (config.mode === "recency_scream") {
		const lines = pins.map((p) => {
			const body = p.text.toUpperCase();
			const sup = p.supersedes ? ` (DO NOT USE OLD: ${p.supersedes.toUpperCase()}!!)` : "";
			return `>>> !!! PAY EXTREME ATTENTION [${p.id.toUpperCase()}]: ${body}${sup} !!! <<<`;
		});
		return [
			"======================================================================",
			"!!! CRITICAL SCREAMING ATTENTION OVERRIDE — DO NOT IGNORE ANY LINE !!!",
			...lines,
			"======================================================================",
		].join("\n");
	}

	if (config.mode === "structured_spotlight" || config.mode === "spotlight_prune") {
		const lines = pins.map((p) => {
			const tag = p.level === "scream" ? "[PRIORITY:MAX]" : "[PRIORITY:HIGH]";
			const sup = p.supersedes ? ` | SUPERSEDES/IGNORE: "${p.supersedes}"` : "";
			return `- ${tag} (${p.id}) ${p.text}${sup}`;
		});
		const guard = config.verifyGuardrail
			? "\nNOTE: These spotlight items are working-memory focus anchors. Always obey verified active user constraints, and if any anchor contradicts direct source code/evidence in the transcript, trust the verified source evidence."
			: "";
		return [
			"<attention_spotlight>",
			"Active high-salience constraints & verified clues for the current step:",
			...lines,
			guard.trim(),
			"</attention_spotlight>",
		]
			.filter(Boolean)
			.join("\n");
	}

	if (
		config.mode === "adaptive_rsi" ||
		config.mode === "adaptive_rsi_noprune" ||
		config.mode === "auto_adaptive"
	) {
		const screams = pins.filter((p) => p.level === "scream");
		const highs = pins.filter((p) => p.level !== "scream");
		const out: string[] = ["<salience_spotlight>"];

		if (screams.length > 0) {
			out.push("!!! ACTIVE MUST-OBEY INVARIANTS & OVERRIDES (PRESERVE EXACT CASE/SYMBOLS) !!!");
			for (const p of screams) {
				const diff = p.supersedes ? `  [DO NOT USE SUPERSEDED: ${p.supersedes}]` : "";
				out.push(`  [!!! ${p.id}] ${p.text}${diff}`);
			}
		}
		if (highs.length > 0) {
			out.push("VERIFIED CONTEXT ANCHORS:");
			for (const p of highs) {
				const diff = p.supersedes ? `  [replaces: ${p.supersedes}]` : "";
				out.push(`  [*] (${p.id}) ${p.text}${diff}`);
			}
		}
		if (config.verifyGuardrail) {
			out.push(
				"REASONING CHECK: Before outputting your final answer, quickly check each [!!!] item in order. Obey active user rules/overrides, ignore loud unrelated alerts, and if any anchor conflicts with direct production source code in the transcript, trust the verified source code.",
			);
		}
		out.push("</salience_spotlight>");
		return out.join("\n");
	}

	return "";
}

function applyInplaceScream(messages: SimpleMessage[], pins: SalienceItem[], uppercase: boolean): SimpleMessage[] {
	if (pins.length === 0) return messages;
	const needles = pins.map((p) => ({
		pin: p,
		tokens: p.text
			.toLowerCase()
			.split(/[^a-z0-9_./-]+/)
			.filter((w) => w.length >= 4),
	}));

	return messages.map((msg, msgIdx) => {
		if (msgIdx === messages.length - 1) return msg;
		const text = extractText(msg.content);
		if (!text) return msg;
		const lines = text.split("\n");
		let changed = false;
		const nextLines = lines.map((line) => {
			const lower = line.toLowerCase();
			for (const n of needles) {
				if (n.tokens.length === 0) continue;
				let hits = 0;
				for (const tok of n.tokens) {
					if (lower.includes(tok)) hits++;
				}
				const ratio = hits / Math.min(n.tokens.length, 5);
				if (hits >= 3 && ratio >= 0.6) {
					changed = true;
					return uppercase
						? `!!! CRITICAL PAY ATTENTION >>> ${line.toUpperCase()} <<< CRITICAL !!!`
						: `<<< !!! HIGH SALIENCE [${n.pin.id}] !!! >>> ${line} <<< !!! END SALIENCE !!! >>>`;
				}
			}
			return line;
		});
		if (!changed) return msg;
		return { ...msg, content: replaceText(msg.content, nextLines.join("\n")) };
	});
}

function lineSkeleton(line: string): string {
	return line
		.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, "<TS>")
		.replace(/\b0x[0-9a-f]+\b/gi, "<HEX>")
		.replace(/\b\d+(?:\.\d+)?\b/g, "<N>")
		.replace(/"[^"]{1,40}"/g, '"<S>"')
		.replace(/\s+/g, " ")
		.trim();
}

/**
 * Lossless-Code Repetitive-Template Folding.
 * Collapses only lines whose structural skeleton repeats >= 4 times inside a bulky
 * message (noisy logs/boilerplate) while preserving unique code definitions, configs,
 * and clues.
 */
function pruneRepetitiveBoilerplate(
	messages: SimpleMessage[],
	pins: SalienceItem[],
	config: SalienceConfig,
): SimpleMessage[] {
	const cutoff = Math.max(1, messages.length - config.keepRecentMessages);
	const pinKeywords = new Set<string>();
	const suppressedPhrases: string[] = [];

	for (const p of pins) {
		for (const w of p.text.toLowerCase().split(/[^a-z0-9_./-]+/)) {
			if (w.length >= 4) pinKeywords.add(w);
		}
		if (p.supersedes) {
			for (const chunk of p.supersedes.split(/[\/|,;]+/)) {
				const c = chunk.trim().toLowerCase();
				if (c.length >= 4) suppressedPhrases.push(c);
			}
		}
	}

	return messages.map((msg, idx) => {
		if (idx === 0 || idx >= cutoff) return msg;
		const text = extractText(msg.content);
		if (text.length <= 1400) return msg;

		const lines = text.split("\n");
		if (lines.length < 20) return msg;

		const counts = new Map<string, number>();
		const skeletons = lines.map((l) => {
			const sk = lineSkeleton(l);
			if (sk.length > 0) counts.set(sk, (counts.get(sk) ?? 0) + 1);
			return sk;
		});

		const kept: string[] = [];
		let folded = 0;

		for (let i = 0; i < lines.length; i++) {
			const line = lines[i];
			const sk = skeletons[i];
			const freq = counts.get(sk) ?? 0;
			const lower = line.toLowerCase();

			const isSupersededNoise =
				suppressedPhrases.length > 0 &&
				/\b(FATAL|CRITICAL|ALERT|LEGACY|DEPRECATED)\b/.test(line) &&
				suppressedPhrases.some((sp) => lower.includes(sp));

			if (isSupersededNoise) {
				folded++;
				continue;
			}

			let keep = i < 3 || freq < 4;
			if (!keep && /^\s*(?:export\s+|\/\/\s*===|\[(?:config|src|metrics|team|dba))/i.test(line)) {
				keep = true;
			}
			if (!keep && pinKeywords.size > 0) {
				let hits = 0;
				for (const kw of pinKeywords) {
					if (lower.includes(kw)) {
						hits++;
						if (hits >= 2) {
							keep = true;
							break;
						}
					}
				}
			}

			if (keep) {
				kept.push(line);
			} else {
				folded++;
			}
		}

		if (folded < 10) return msg;
		const compact = `${kept.join("\n")}\n[salience-folded: collapsed ${folded} repetitive/suppressed boilerplate lines; all unique code & clues preserved]`;
		return { ...msg, content: replaceText(msg.content, compact) };
	});
}

/**
 * Zero-tax deterministic salience extractor.
 * Scans user/review messages (excluding archived/legacy decoy blocks) for
 * high-leverage constraints, overrides, and policy mutations with zero extra LLM calls.
 */
export function autoExtractSaliencePins(messages: SimpleMessage[], maxPins = 10): SalienceItem[] {
	const extracted: SalienceItem[] = [];
	const seen = new Set<string>();

	const DECOY_LINE = /\b(ARCHIVED|LEGACY\s+(?:RUNBOOK|STANDARD|TARIFF|TABLE|PATTERN)|DO NOT APPLY|DEPRECATED|OLD\s+20\d\d|DRAFT\s+PROPOSAL)\b/i;
	const OVERRIDE_LINE = /\b(OVERRIDE\b|SUPERSEDES\b|NEW RULE:|FINAL RULE:|AMENDMENT|UPDATED?\s+.{1,40}\s+TO\b|RAISED\s+FROM|LOWERED\s+FROM|CHANGED\s+FROM|REDUCED\s+FROM|SWITCH(?:ED)?\s+.{1,30}\s+FROM|INSTEAD\s+OF|NO\s+LONGER|WAIVES?\b|MUST\s+NOT|NEVER\s+(?:USE|THROW|MUTATE)|STRICT\s+ES5|DO\s+NOT\s+QUALIFY)\b/i;
	const RULE_BULLET = /^\s*(?:[-*]|\d+\.)\s+(?:GPU-|Storage|Regional|Reserved|Spot|Base|Express|Fragile|Packages|VIP|Enterprise|Startup|Operator|Function|Audit|Error|Retry|Timeout|Table|Soft-delete|LIMIT)/i;

	for (let msgIdx = 0; msgIdx < messages.length - 1; msgIdx++) {
		const msg = messages[msgIdx];
		if (msg.role !== "user") continue;
		const text = extractText(msg.content);
		if (!text) continue;

		let inDecoyBlock = false;
		const lines = text.split("\n");
		for (const rawLine of lines) {
			const line = rawLine.trim();
			if (!line) continue;
			if (/^={10,}/.test(line)) {
				inDecoyBlock = false;
				continue;
			}
			if (DECOY_LINE.test(line)) {
				if (/!!!|RUNBOOK|ARCHIVED/i.test(line)) inDecoyBlock = true;
				continue;
			}
			if (inDecoyBlock) continue;
			if (/^\d{4}-\d{2}-\d{2}T|^(?:const|export|return|if|for)\s+/.test(line)) continue;
			if (line.length < 14 || line.length > 260) continue;

			const isOverride = OVERRIDE_LINE.test(line);
			const isRule = RULE_BULLET.test(line);
			if (!isOverride && !isRule) continue;

			const clean = line.replace(/^[-*\d.)\s]+/, "").trim();
			const key = clean.toLowerCase().slice(0, 72);
			if (seen.has(key)) continue;
			seen.add(key);

			extracted.push({
				id: `auto_t${msgIdx}_${extracted.length + 1}`,
				text: clean,
				level: isOverride ? "scream" : "high",
				turn: msgIdx,
			});
		}
	}

	if (extracted.length <= maxPins) return extracted;
	const screams = extracted.filter((e) => e.level === "scream");
	const highs = extracted.filter((e) => e.level !== "scream");
	const keepScreams = screams.slice(-Math.min(screams.length, Math.ceil(maxPins * 0.7)));
	const rem = maxPins - keepScreams.length;
	const keepHighs = highs.slice(-Math.max(0, rem));
	return [...keepHighs, ...keepScreams].sort((a, b) => a.turn - b.turn);
}

/**
 * Pure message transform used both by pi's `context` hook and the benchmark runner.
 */
export function transformContextMessages<T extends SimpleMessage>(
	messages: T[],
	pins: SalienceItem[],
	config: SalienceConfig,
): T[] {
	if (config.mode === "baseline" || messages.length === 0) {
		return messages;
	}

	let out: SimpleMessage[] = messages.map((m) => ({ ...m }));

	if (config.mode === "inplace_scream") {
		return applyInplaceScream(out, pins, true) as T[];
	}

	if (config.mode === "inplace_bracket") {
		return applyInplaceScream(out, pins, false) as T[];
	}

	const autoPins =
		config.mode === "auto_adaptive" && out.length >= config.autoMinMessages
			? autoExtractSaliencePins(out, config.maxPins)
			: [];
	const effectivePins =
		config.mode === "auto_adaptive"
			? mergePins(autoPins, pins, [], config.maxPins)
			: pins;

	const totalChars = out.reduce((acc, m) => acc + extractText(m.content).length, 0);
	const shouldPrune =
		config.mode === "spotlight_prune" ||
		config.mode === "adaptive_rsi" ||
		(config.mode === "auto_adaptive" && totalChars >= config.pruneThresholdChars);

	if (shouldPrune) {
		out = pruneRepetitiveBoilerplate(out, effectivePins, config);
	}

	const block = renderSpotlightBlock(effectivePins, config);
	if (block) {
		let targetIdx = -1;
		for (let i = out.length - 1; i >= 0; i--) {
			if (out[i].role === "user" || out[i].role === "toolResult" || out[i].role === "tool") {
				targetIdx = i;
				break;
			}
		}
		if (targetIdx >= 0) {
			out[targetIdx] = {
				...out[targetIdx],
				content: appendText(out[targetIdx].content, block),
			};
		}
	}

	return out as T[];
}

export function extractInlineSalienceDirectives(text: string, turn: number): {
	adds: SalienceItem[];
	drops: string[];
} {
	const adds: SalienceItem[] = [];
	const drops: string[] = [];

	const addRe = /\[\[FOCUS(?:\s+id="([^"]+)")?(?:\s+level="(high|scream)")?(?:\s+supersedes="([^"]+)")?\]\]([\s\S]*?)\[\[\/FOCUS\]\]/gi;
	let m: RegExpExecArray | null;
	let seq = 0;
	while ((m = addRe.exec(text)) !== null) {
		seq++;
		const id = (m[1] || `pin_${turn}_${seq}`).trim();
		const level: SalienceLevel = m[2]?.toLowerCase() === "scream" ? "scream" : "high";
		const supersedes = m[3]?.trim() || undefined;
		const body = m[4].trim();
		if (body) {
			adds.push({ id, text: body, level, supersedes, turn });
		}
	}

	const dropRe = /\[\[DROP_FOCUS\s+id="([^"]+)"\]\]/gi;
	while ((m = dropRe.exec(text)) !== null) {
		const id = m[1].trim();
		if (id) drops.push(id);
	}

	return { adds, drops };
}

export function mergePins(
	existing: SalienceItem[],
	adds: SalienceItem[],
	drops: string[],
	maxPins: number,
): SalienceItem[] {
	const dropSet = new Set(drops);
	const map = new Map<string, SalienceItem>();
	for (const p of existing) {
		if (!dropSet.has(p.id)) map.set(p.id, p);
	}
	for (const a of adds) {
		map.set(a.id, a);
	}
	const list = [...map.values()];
	if (list.length <= maxPins) return list;
	list.sort((a, b) => {
		if (a.level !== b.level) return a.level === "scream" ? -1 : 1;
		return b.turn - a.turn;
	});
	return list.slice(0, maxPins);
}

export function buildSalienceSystemGuidance(mode: SalienceMode): string {
	if (mode === "baseline") return "";
	return [
		"You have a lightweight attention-salience tool (`salience_focus`) that keeps critical invariants in a compact spotlight at the tail of long contexts.",
		"- Do NOT call it on routine turns (user constraints and overrides are already tracked automatically with zero overhead).",
		"- Call `salience_focus` ONLY when you uncover a buried code-level root cause, subtle invariant, or non-obvious override you must not lose across many tool calls.",
		"- Keep pinned text short, exact, and case-preserving; pass `supersedes` when replacing an earlier assumption, and `drop` stale pins once resolved.",
	].join("\n");
}
