/**
 * SalienceBench Runner for any OpenAI-compatible chat completions endpoint.
 *
 * Usage:
 *   OPENAI_BASE_URL=http://localhost:8080/v1 OPENAI_MODEL=my-model \
 *   node --experimental-strip-types bench/runner.ts --iter iter0 --suite v1 \
 *     --modes baseline,inplace_scream,recency_scream,structured_spotlight,spotlight_prune
 */

import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import {
	DEFAULT_CONFIG,
	extractInlineSalienceDirectives,
	mergePins,
	transformContextMessages,
	type SalienceConfig,
	type SalienceItem,
	type SalienceMode,
	type SimpleMessage,
} from "../salience-core.ts";
import { buildC1LiveMultiTurnTask, getAllStaticTasks, type EvalScore, type LiveMultiTurnTask } from "./benchmark.ts";
import { buildH3LiveHardMultiTurn, getAllHardStaticTasks, type HardStaticTask } from "./bench_v2.ts";
import { getAllCliffTasks } from "./bench_v3_cliff.ts";
import { getAllRsi3StaticTasks } from "./bench_v4_rsi3.ts";

const BASE_URL = (process.env.OPENAI_BASE_URL ?? "http://localhost:8080/v1").replace(/\/+$/, "");
const MODEL = process.env.OPENAI_MODEL ?? "local-model";
const API_KEY = process.env.OPENAI_API_KEY ?? "local";

interface ChatCompletionResponse {
	choices?: Array<{
		message?: {
			content?: string | null;
			reasoning_content?: string | null;
		};
	}>;
	usage?: {
		prompt_tokens?: number;
		completion_tokens?: number;
		total_tokens?: number;
		prompt_tokens_details?: { cached_tokens?: number };
		completion_tokens_details?: { reasoning_tokens?: number };
	};
}

async function callModel(
	messages: Array<{ role: string; content: string }>,
	maxTokens = 4096,
	temperature = 0,
): Promise<{
	content: string;
	reasoning: string;
	promptTokens: number;
	cachedTokens: number;
	completionTokens: number;
	reasoningTokens: number;
	ms: number;
}> {
	const t0 = Date.now();
	const res = await fetch(`${BASE_URL}/chat/completions`, {
		method: "POST",
		headers: {
			Authorization: `Bearer ${API_KEY}`,
			"Content-Type": "application/json",
		},
		body: JSON.stringify({
			model: MODEL,
			messages,
			max_tokens: maxTokens,
			temperature,
		}),
	});
	if (!res.ok) {
		const txt = await res.text();
		throw new Error(`HTTP ${res.status}: ${txt.slice(0, 400)}`);
	}
	const data = (await res.json()) as ChatCompletionResponse;
	const ms = Date.now() - t0;
	const msg = data.choices?.[0]?.message;
	return {
		content: (msg?.content ?? "").trim(),
		reasoning: (msg?.reasoning_content ?? "").trim(),
		promptTokens: data.usage?.prompt_tokens ?? 0,
		cachedTokens: data.usage?.prompt_tokens_details?.cached_tokens ?? 0,
		completionTokens: data.usage?.completion_tokens ?? 0,
		reasoningTokens: data.usage?.completion_tokens_details?.reasoning_tokens ?? 0,
		ms,
	};
}

interface TaskRunRecord {
	taskId: string;
	family: string;
	mode: SalienceMode;
	score: EvalScore;
	promptTokens: number;
	cachedTokens: number;
	completionTokens: number;
	reasoningTokens: number;
	ms: number;
	outputPreview: string;
	reasoningPreview: string;
	extra?: Record<string, unknown>;
}

async function runLiveMultiTurn(
	task: LiveMultiTurnTask,
	mode: SalienceMode,
	configOverrides: Partial<SalienceConfig>,
	finalMaxTokens = 4096,
): Promise<TaskRunRecord> {
	const config: SalienceConfig = { ...DEFAULT_CONFIG, ...configOverrides, mode };
	let pins: SalienceItem[] = [];
	const history: SimpleMessage[] = [];
	let totalPromptTokens = 0;
	let totalCachedTokens = 0;
	let totalCompletionTokens = 0;
	let totalReasoningTokens = 0;
	let totalMs = 0;
	let finalOutput = "";
	let finalReasoning = "";

	const selfSaliencePrompt =
		mode === "baseline" || mode === "auto_adaptive"
			? ""
			: [
					"",
					"ATTENTION SALIENCE PROTOCOL:",
					"You have a working-memory spotlight that stays pinned across turns while old noisy dumps get dimmed.",
					'After reading each batch, emit concise tags for any active rule, override, or exception you must remember:',
					'  [[FOCUS id="short-id" level="scream" supersedes="old rule if any"]] exact active rule [[/FOCUS]]',
					'Use level="scream" for overrides and hard constraints, level="high" for normal rules. Keep each pin short and exact.',
				].join("\n");

	const sysPrompt = task.baseSystemPrompt + selfSaliencePrompt;

	for (let t = 0; t < task.turns.length; t++) {
		const isFinal = t === task.turns.length - 1;
		history.push({ role: "user", content: task.turns[t] });

		const projected = transformContextMessages(history, pins, config);
		const apiMessages: Array<{ role: string; content: string }> = [
			{ role: "system", content: sysPrompt },
			...projected.map((m) => ({ role: m.role, content: String(m.content) })),
		];

		const res = await callModel(apiMessages, isFinal ? finalMaxTokens : 1536, 0);
		totalPromptTokens += res.promptTokens;
		totalCachedTokens += res.cachedTokens;
		totalCompletionTokens += res.completionTokens;
		totalReasoningTokens += res.reasoningTokens;
		totalMs += res.ms;

		history.push({ role: "assistant", content: res.content });

		if (!isFinal && mode !== "baseline" && mode !== "auto_adaptive") {
			const { adds, drops } = extractInlineSalienceDirectives(res.content, t + 1);
			pins = mergePins(pins, adds, drops, config.maxPins);
		}
		if (isFinal) {
			finalOutput = res.content;
			finalReasoning = res.reasoning;
		}
	}

	const score = task.grade(finalOutput);
	return {
		taskId: task.id,
		family: task.family,
		mode,
		score,
		promptTokens: totalPromptTokens,
		cachedTokens: totalCachedTokens,
		completionTokens: totalCompletionTokens,
		reasoningTokens: totalReasoningTokens,
		ms: totalMs,
		outputPreview: finalOutput.slice(0, 800),
		reasoningPreview: finalReasoning.slice(0, 800),
		extra: { selfPinnedCount: pins.length, selfPins: pins.map((p) => `${p.id}(${p.level}): ${p.text}`) },
	};
}

async function main() {
	const args = process.argv.slice(2);
	const getArg = (flag: string, fallback: string) => {
		const idx = args.indexOf(flag);
		return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
	};

	const iterName = getArg("--iter", "iter0");
	const suite = getArg("--suite", "v1");
	const modesRaw = getArg(
		"--modes",
		"baseline,inplace_bracket,recency_scream,adaptive_rsi_noprune,adaptive_rsi",
	);
	const modes = modesRaw.split(",").map((s) => s.trim()) as SalienceMode[];
	const taskFilter = getArg("--tasks", "all");
	const includeLive = getArg("--live", "true") !== "false";

	const allStatic: HardStaticTask[] =
		suite === "v4"
			? getAllRsi3StaticTasks()
			: suite === "v3"
				? getAllCliffTasks()
				: suite === "v2"
					? getAllHardStaticTasks()
					: getAllStaticTasks();
	const staticTasks = allStatic.filter((t) =>
		taskFilter === "all" ? true : taskFilter.split(",").includes(t.id),
	);
	const liveTask = suite === "v2" || suite === "v4" ? buildH3LiveHardMultiTurn() : buildC1LiveMultiTurnTask();

	const results: TaskRunRecord[] = [];
	console.log(`\n=== SalienceBench RSI [${iterName} | suite=${suite}] | model=${MODEL} | modes=${modes.join(", ")} ===\n`);

	for (const mode of modes) {
		const config: SalienceConfig = { ...DEFAULT_CONFIG, mode };
		console.log(`--- Mode: ${mode} ---`);

		for (const task of staticTasks) {
			const projected = transformContextMessages(task.messages, task.pins, config);
			const apiMessages: Array<{ role: string; content: string }> = [
				{ role: "system", content: task.systemPrompt },
				...projected.map((m) => ({ role: m.role, content: String(m.content) })),
			];

			const res = await callModel(apiMessages, task.maxTokens ?? 4096, 0);
			const score = task.grade(res.content);
			const rec: TaskRunRecord = {
				taskId: task.id,
				family: task.family,
				mode,
				score,
				promptTokens: res.promptTokens,
				cachedTokens: res.cachedTokens,
				completionTokens: res.completionTokens,
				reasoningTokens: res.reasoningTokens,
				ms: res.ms,
				outputPreview: res.content.slice(0, 800),
				reasoningPreview: res.reasoning.slice(0, 800),
			};
			results.push(rec);

			const failedNames = score.checks.filter((c) => !c.passed).map((c) => c.name);
			console.log(
				`  [${task.id}] ${score.passed}/${score.total} (${Math.round(score.score * 100)}%) | ptok=${res.promptTokens}(cache=${res.cachedTokens}) rtok=${res.reasoningTokens} ctok=${res.completionTokens} | ${(res.ms / 1000).toFixed(1)}s${failedNames.length ? ` | FAIL: ${failedNames.join(", ")}` : " | ALL PASS"}`,
			);
		}

		if (includeLive && (taskFilter === "all" || taskFilter.split(",").includes(liveTask.id))) {
			const rec = await runLiveMultiTurn(liveTask, mode, {}, suite === "v2" || suite === "v4" ? 1800 : 4096);
			results.push(rec);
			const failedNames = rec.score.checks.filter((c) => !c.passed).map((c) => `${c.name}(${c.detail ?? ""})`);
			console.log(
				`  [${rec.taskId}] ${rec.score.passed}/${rec.score.total} (${Math.round(rec.score.score * 100)}%) | ptok=${rec.promptTokens} rtok=${rec.reasoningTokens} | ${(rec.ms / 1000).toFixed(1)}s | pins=${rec.extra?.selfPinnedCount ?? 0}${failedNames.length ? ` | FAIL: ${failedNames.join(", ")}` : " | ALL PASS"}`,
			);
		}
		console.log("");
	}

	// Summary table by mode
	console.log("=== SUMMARY BY MODE ===");
	const summary: Record<string, { meanScore: number; totalPassed: number; totalChecks: number; avgPromptTokens: number; avgReasoningTokens: number; trapScore: number }> = {};
	for (const mode of modes) {
		const rows = results.filter((r) => r.mode === mode);
		const totalPassed = rows.reduce((a, r) => a + r.score.passed, 0);
		const totalChecks = rows.reduce((a, r) => a + r.score.total, 0);
		const meanScore = rows.reduce((a, r) => a + r.score.score, 0) / Math.max(1, rows.length);
		const avgPromptTokens = Math.round(rows.reduce((a, r) => a + r.promptTokens, 0) / Math.max(1, rows.length));
		const avgReasoningTokens = Math.round(rows.reduce((a, r) => a + r.reasoningTokens, 0) / Math.max(1, rows.length));
		const trapRow = rows.find((r) => r.family === "D_trap_resistance");
		const trapScore = trapRow ? trapRow.score.score : -1;
		summary[mode] = { meanScore, totalPassed, totalChecks, avgPromptTokens, avgReasoningTokens, trapScore };
		console.log(
			`  ${mode.padEnd(22)} | checks=${String(totalPassed).padStart(2)}/${totalChecks} (${(meanScore * 100).toFixed(1)}% macro) | trap=${trapScore >= 0 ? Math.round(trapScore * 100) + "%" : "n/a"} | avg_ptok=${avgPromptTokens} | avg_rtok=${avgReasoningTokens}`,
		);
	}

	const outDir = join(process.cwd(), "bench", "results");
	mkdirSync(outDir, { recursive: true });
	const outPath = join(outDir, `${iterName}.json`);
	writeFileSync(outPath, JSON.stringify({ iter: iterName, model: MODEL, timestamp: new Date().toISOString(), summary, results }, null, 2));
	console.log(`\nSaved detailed results to ${outPath}`);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
