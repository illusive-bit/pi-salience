/**
 * salience — Dynamic attention-shaping & context-spotlight extension for pi.
 *
 * Install: ln -s "$PWD/salience.ts" ~/.pi/agent/extensions/salience.ts then /reload
 * Test:    node --experimental-strip-types test/test-salience.ts
 */

import { Type } from "typebox";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import {
	buildSalienceSystemGuidance,
	DEFAULT_CONFIG,
	extractInlineSalienceDirectives,
	extractText,
	mergePins,
	transformContextMessages,
	type SalienceItem,
	type SalienceMode,
	type SalienceState,
	type SimpleMessage,
} from "./salience-core.ts";

export * from "./salience-core.ts";

export const ENTRY_TYPE = "salience";
export const WIDGET_KEY = "salience";
export const STATUS_KEY = "salience";

const SalienceToolSchema = Type.Object({
	action: Type.Union([Type.Literal("pin"), Type.Literal("drop"), Type.Literal("clear")]),
	id: Type.Optional(Type.String({ description: "Short stable identifier, e.g. 'err-prefix' or 'bug-window-ms'." })),
	text: Type.Optional(Type.String({ description: "Concise constraint or verified clue to keep in attention spotlight." })),
	level: Type.Optional(Type.Union([Type.Literal("high"), Type.Literal("scream")])),
	supersedes: Type.Optional(Type.String({ description: "Optional old rule or misconception that this replaces." })),
});

function renderUi(ctx: ExtensionContext, state: SalienceState) {
	if (!ctx.hasUI) return;
	if (!state.enabled) {
		ctx.ui.setStatus(STATUS_KEY, "salience:off");
		ctx.ui.setWidget(WIDGET_KEY, undefined);
		return;
	}
	const screamCount = state.pins.filter((p) => p.level === "scream").length;
	ctx.ui.setStatus(
		STATUS_KEY,
		state.pins.length > 0
			? `salience:${state.config.mode} (${state.pins.length} pins, ${screamCount}!)`
			: `salience:${state.config.mode}`,
	);
	if (state.pins.length === 0) {
		ctx.ui.setWidget(WIDGET_KEY, undefined);
		return;
	}
	ctx.ui.setWidget(WIDGET_KEY, () => {
		const lines = [
			`Salience Spotlight [${state.config.mode}] (${state.pins.length}/${state.config.maxPins})`,
			...state.pins.map((p) => {
				const mark = p.level === "scream" ? "!!" : "•";
				const sup = p.supersedes ? ` (replaces: ${p.supersedes})` : "";
				return `${mark} [${p.id}] ${p.text}${sup}`;
			}),
		];
		return new Text(lines.join("\n"), 0, 0);
	});
}

export default function salienceExtension(pi: ExtensionAPI) {
	let state: SalienceState = {
		enabled: true,
		config: { ...DEFAULT_CONFIG },
		pins: [],
		turnCount: 0,
	};

	const persist = () => {
		pi.appendEntry(ENTRY_TYPE, state);
	};

	pi.registerFlag("salience-mode", {
		type: "string",
		description:
			"Salience attention-shaping mode (auto_adaptive|adaptive_rsi|adaptive_rsi_noprune|structured_spotlight|recency_scream|inplace_bracket|baseline)",
		default: DEFAULT_CONFIG.mode,
	});

	pi.on("session_start", async (event, ctx) => {
		const flagMode = pi.getFlag("salience-mode");
		if (typeof flagMode === "string" && flagMode.length > 0) {
			state.config.mode = flagMode as SalienceMode;
		}
		const reason = (event as { reason?: string }).reason;
		if (reason === "new" || reason === "reload") {
			state.pins = [];
			state.turnCount = 0;
		} else {
			const entries = ctx.sessionManager.getEntries?.() ?? [];
			for (const entry of entries as Array<{ type?: string; customType?: string; data?: SalienceState }>) {
				if (entry.type === "custom" && entry.customType === ENTRY_TYPE && entry.data) {
					state = {
						enabled: entry.data.enabled ?? true,
						config: { ...DEFAULT_CONFIG, ...(entry.data.config ?? {}) },
						pins: Array.isArray(entry.data.pins) ? entry.data.pins : [],
						turnCount: entry.data.turnCount ?? 0,
					};
				}
			}
		}
		renderUi(ctx, state);
	});

	pi.on("before_agent_start", async (event) => {
		if (!state.enabled || state.config.mode === "baseline") return;
		const guidance = buildSalienceSystemGuidance(state.config.mode);
		if (!guidance) return;
		return {
			systemPrompt: `${event.systemPrompt}\n\n${guidance}`,
		};
	});

	pi.on("turn_start", async () => {
		state.turnCount += 1;
	});

	pi.on("turn_end", async (event, ctx) => {
		if (!state.enabled) return;
		const msg = event.message as unknown as SimpleMessage | undefined;
		if (!msg) return;
		const text = extractText(msg.content);
		const { adds, drops } = extractInlineSalienceDirectives(text, state.turnCount);
		if (adds.length > 0 || drops.length > 0) {
			state.pins = mergePins(state.pins, adds, drops, state.config.maxPins);
			persist();
			renderUi(ctx, state);
		}
	});

	pi.on("context", async (event) => {
		if (!state.enabled || state.config.mode === "baseline") return;
		const transformed = transformContextMessages(
			event.messages as unknown as SimpleMessage[],
			state.pins,
			state.config,
		);
		return {
			messages: transformed as unknown as typeof event.messages,
		};
	});

	pi.registerTool({
		name: "salience_focus",
		label: "Salience Focus",
		description:
			"Pin, update, or drop high-salience constraints, overrides, or verified clues in your attention spotlight.",
		parameters: SalienceToolSchema,
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			if (params.action === "clear") {
				state.pins = [];
				persist();
				renderUi(ctx, state);
				return {
					content: [{ type: "text", text: "Cleared all salience pins." }],
					details: { count: 0 },
				};
			}
			if (params.action === "drop") {
				const id = (params.id ?? "").trim();
				state.pins = state.pins.filter((p) => p.id !== id);
				persist();
				renderUi(ctx, state);
				return {
					content: [{ type: "text", text: `Dropped salience pin '${id}'. Active pins: ${state.pins.length}.` }],
					details: { count: state.pins.length },
				};
			}
			const id = (params.id ?? `pin_${state.turnCount}_${state.pins.length + 1}`).trim();
			const text = (params.text ?? "").trim();
			if (!text) {
				return {
					content: [{ type: "text", text: "Error: 'text' is required when action is 'pin'." }],
					details: { error: true },
				};
			}
			const item: SalienceItem = {
				id,
				text,
				level: params.level === "scream" ? "scream" : "high",
				supersedes: params.supersedes?.trim() || undefined,
				turn: state.turnCount,
			};
			state.pins = mergePins(state.pins, [item], [], state.config.maxPins);
			persist();
			renderUi(ctx, state);
			return {
				content: [
					{
						type: "text",
						text: `Pinned [${item.id}] (${item.level}) to attention spotlight. Active pins: ${state.pins.length}.`,
					},
				],
				details: { item, count: state.pins.length },
			};
		},
	});

	pi.registerCommand("salience", {
		description:
			"Inspect or control the salience spotlight (status|mode <name>|pin <text>|scream <text>|drop <id>|clear|on|off)",
		handler: async (args, ctx) => {
			const parts = args.trim().split(/\s+/).filter(Boolean);
			const sub = parts[0]?.toLowerCase() ?? "status";
			const rest = args.trim().slice(sub.length).trim();

			if (sub === "off") {
				state.enabled = false;
				persist();
				renderUi(ctx, state);
				ctx.ui.notify("Salience spotlight disabled.", "info");
				return;
			}
			if (sub === "on") {
				state.enabled = true;
				persist();
				renderUi(ctx, state);
				ctx.ui.notify(`Salience spotlight enabled (${state.config.mode}).`, "info");
				return;
			}
			if (sub === "mode" && rest) {
				state.config.mode = rest as SalienceMode;
				persist();
				renderUi(ctx, state);
				ctx.ui.notify(`Salience mode set to ${state.config.mode}.`, "info");
				return;
			}
			if ((sub === "pin" || sub === "scream") && rest) {
				const id = `user_${Date.now().toString(36).slice(-4)}`;
				state.pins = mergePins(
					state.pins,
					[{ id, text: rest, level: sub === "scream" ? "scream" : "high", turn: state.turnCount }],
					[],
					state.config.maxPins,
				);
				persist();
				renderUi(ctx, state);
				ctx.ui.notify(`Pinned [${id}] (${sub}): ${rest}`, "info");
				return;
			}
			if (sub === "drop" && rest) {
				state.pins = state.pins.filter((p) => p.id !== rest);
				persist();
				renderUi(ctx, state);
				ctx.ui.notify(`Dropped pin '${rest}'.`, "info");
				return;
			}
			if (sub === "clear") {
				state.pins = [];
				persist();
				renderUi(ctx, state);
				ctx.ui.notify("Cleared all salience pins.", "info");
				return;
			}

			const summary =
				state.pins.length === 0
					? `Salience [${state.enabled ? "on" : "off"}, mode=${state.config.mode}]: no active pins.`
					: `Salience [${state.enabled ? "on" : "off"}, mode=${state.config.mode}]:\n` +
						state.pins.map((p) => `  ${p.level === "scream" ? "!!" : "•"} ${p.id}: ${p.text}`).join("\n");
			ctx.ui.notify(summary, "info");
		},
	});
}
