import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { AutocompleteItem } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import {
	AUTO_SPEAK_CHARS,
	cleanTextForSpeech,
	expandPath,
	extractLastMessage,
	firstParagraph,
	getVoiceConfigPath,
	loadConfig,
	saveConfig,
	startSpeaking,
	stopSpeaking,
	type VoiceConfig,
} from "./speak.ts";

const SUBCOMMANDS = ["on", "off", "rate", "voice", "spool"];

function describe(config: VoiceConfig): string {
	const bits = [config.enabled ? "on" : "off"];
	if (config.voice) bits.push(`voice ${config.voice}`);
	bits.push(config.rate ? `${config.rate} wpm` : "default rate");
	if (config.spool) bits.push(`spooling to ${config.spool}`);
	return bits.join(" · ");
}

export default function (pi: ExtensionAPI) {
	let config = loadConfig();
	let currentCtx: ExtensionContext | undefined;

	function updateStatus() {
		if (!currentCtx) return;
		const theme = currentCtx.ui.theme;
		currentCtx.ui.setStatus("voice", theme.fg(config.enabled ? "success" : "dim", "♪"));
	}

	// Speech failures are reported once per session — a missing sound card would
	// otherwise repeat on every single turn.
	let reportedError: string | undefined;
	function reportSpeechError(err: unknown) {
		const message = err instanceof Error ? err.message : String(err);
		if (message === reportedError) return;
		reportedError = message;
		if (currentCtx) currentCtx.ui.notify(`Speech failed: ${message}`, "error");
		else console.warn("[pi-voice-minimal]", message);
	}

	function persist(ctx: ExtensionContext) {
		try {
			saveConfig(config);
		} catch (err) {
			ctx.ui.notify(
				`Could not write ${getVoiceConfigPath()}: ${err instanceof Error ? err.message : err}`,
				"error",
			);
		}
		updateStatus();
	}

	// ── tts tool ──────────────────────────────────────────────────

	pi.registerTool({
		name: "tts",
		label: "Text to Speech",
		description:
			"Speak text aloud through the operating system's speech synthesizer. Returns immediately; audio plays in the background.",
		promptSnippet: "Speak text aloud on the user's machine",
		promptGuidelines: [
			"Use tts when the user asks to hear something spoken aloud, or asks for an audible notification.",
		],
		parameters: Type.Object({
			text: Type.String({ description: "Text to speak" }),
			voice: Type.Optional(Type.String({ description: "Voice name (defaults to configured voice)" })),
			rate: Type.Optional(
				Type.Number({ description: "Words per minute (defaults to configured rate)" }),
			),
		}),
		async execute(_toolCallId, params) {
			if (!config.enabled) {
				return {
					content: [{ type: "text" as const, text: "Speech is off. Run /voice on to enable it." }],
					details: { spoken: false },
				};
			}

			const text = cleanTextForSpeech(params.text);
			const settings = {
				...config,
				voice: params.voice ?? config.voice,
				rate: params.rate ?? config.rate,
			};

			// Awaited only far enough to catch a broken backend — the agent must be told
			// the truth about whether audio happened, not just that we tried.
			try {
				await startSpeaking(text, settings, reportSpeechError);
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				reportSpeechError(err);
				return {
					content: [{ type: "text" as const, text: `Could not speak: ${message}` }],
					details: { spoken: false },
				};
			}

			const preview = text.length > 80 ? `${text.slice(0, 80)}…` : text;
			return {
				content: [{ type: "text" as const, text: `Speaking: "${preview}"` }],
				details: { spoken: true },
			};
		},
	});

	// ── /voice ────────────────────────────────────────────────────

	pi.registerCommand("voice", {
		description: "Show or change speech settings (on, off, rate <wpm>, voice <name>, spool <path|off>)",
		getArgumentCompletions: (prefix: string): AutocompleteItem[] | null => {
			const items = SUBCOMMANDS.filter((s) => s.startsWith(prefix)).map((s) => ({
				value: s,
				label: s,
			}));
			return items.length > 0 ? items : null;
		},
		handler: async (args, ctx) => {
			const [sub, ...rest] = (args ?? "").trim().split(/\s+/).filter(Boolean);
			const value = rest.join(" ");

			switch (sub) {
				case undefined:
					ctx.ui.notify(`Speech: ${describe(config)}`, "info");
					return;
				case "on":
				case "off":
					config.enabled = sub === "on";
					if (!config.enabled) stopSpeaking();
					persist(ctx);
					ctx.ui.notify(`Speech ${sub}`, "info");
					return;
				case "rate": {
					const wpm = Number.parseInt(value, 10);
					if (!Number.isFinite(wpm) || wpm < 50 || wpm > 500) {
						ctx.ui.notify("Rate must be a number between 50 and 500 words per minute.", "error");
						return;
					}
					config.rate = wpm;
					persist(ctx);
					ctx.ui.notify(`Rate set to ${wpm} wpm`, "info");
					return;
				}
				case "voice":
					config.voice = value || undefined;
					persist(ctx);
					ctx.ui.notify(value ? `Voice set to ${value}` : "Voice reset to system default", "info");
					return;
				case "spool":
					// Store it resolved: the notify below is the user's only chance to
					// notice the path is not the shared one the listener is watching.
					config.spool = value && value !== "off" ? expandPath(value) : undefined;
					reportedError = undefined;
					persist(ctx);
					ctx.ui.notify(
						config.spool
							? `Spooling speech to ${config.spool} — run listen.sh there to hear it`
							: "Spooling off; speaking locally",
						"info",
					);
					return;
				default:
					ctx.ui.notify(`Unknown option "${sub}". Try: ${SUBCOMMANDS.join(", ")}`, "error");
			}
		},
	});

	pi.registerShortcut("alt+v", {
		description: "Toggle speech on/off",
		handler: async (ctx) => {
			config.enabled = !config.enabled;
			if (!config.enabled) stopSpeaking();
			persist(ctx);
			ctx.ui.notify(`Speech ${config.enabled ? "on" : "off"}`, "info");
		},
	});

	// ── Lifecycle ─────────────────────────────────────────────────

	pi.on("session_start", async (_event, ctx) => {
		currentCtx = ctx;
		config = loadConfig();
		updateStatus();
	});

	pi.on("session_tree", async (_event, ctx) => {
		currentCtx = ctx;
		updateStatus();
	});

	pi.on("session_shutdown", async () => {
		stopSpeaking();
	});

	// Typing is barge-in: stop talking and listen.
	pi.on("input", async () => {
		stopSpeaking();
	});

	// ── Auto-speak ────────────────────────────────────────────────

	pi.on("agent_end", async (event) => {
		if (!config.enabled) return;
		const text = firstParagraph(cleanTextForSpeech(extractLastMessage(event)), AUTO_SPEAK_CHARS);
		if (!text) return;
		try {
			await startSpeaking(text, config, reportSpeechError);
		} catch (err) {
			reportSpeechError(err);
		}
	});
}
