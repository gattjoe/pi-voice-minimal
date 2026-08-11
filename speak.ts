import { execFile, type ChildProcess } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export interface VoiceConfig {
	enabled: boolean;
	voice?: string;
	rate?: number;
	/** Append speech to this file instead of playing it — for VMs/containers with no sound card. */
	spool?: string;
}

export const DEFAULT_CONFIG: VoiceConfig = { enabled: true };

// Speech longer than this is almost never wanted; the cap also bounds argv size.
export const MAX_SPEAK_CHARS = 4000;
export const AUTO_SPEAK_CHARS = 600;
const SPEAK_TIMEOUT_MS = 5 * 60 * 1000;

// espeak-ng/say default around 175 wpm; spd-say wants a -100..100 offset instead.
const DEFAULT_WPM = 175;

/**
 * Absolute path from user input. A shell would expand `~` and a relative path;
 * we spawn without one, so an unexpanded `~/x` would silently create a directory
 * literally named `~` next to wherever pi was launched.
 */
export function expandPath(path: string): string {
	const expanded = path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path;
	return resolve(expanded);
}

export function getVoiceConfigDir(): string {
	if (process.env.PI_CODING_AGENT_DIR) return process.env.PI_CODING_AGENT_DIR;
	if (process.env.XDG_CONFIG_HOME) return join(process.env.XDG_CONFIG_HOME, "pi");
	return join(homedir(), ".pi");
}

export function getVoiceConfigPath(): string {
	return join(getVoiceConfigDir(), "voice.json");
}

// A broken config must never break a pi session — warn and fall back to defaults.
export function loadConfig(): VoiceConfig {
	const path = getVoiceConfigPath();
	if (!existsSync(path)) return { ...DEFAULT_CONFIG };
	try {
		const raw = JSON.parse(readFileSync(path, "utf-8")) as Partial<VoiceConfig>;
		return {
			enabled: typeof raw.enabled === "boolean" ? raw.enabled : DEFAULT_CONFIG.enabled,
			voice: typeof raw.voice === "string" && raw.voice.trim() ? raw.voice.trim() : undefined,
			rate: typeof raw.rate === "number" && Number.isFinite(raw.rate) ? raw.rate : undefined,
			spool:
				typeof raw.spool === "string" && raw.spool.trim()
					? expandPath(raw.spool.trim())
					: undefined,
		};
	} catch (err) {
		console.warn(`[pi-voice-minimal] Ignoring ${path}: ${err instanceof Error ? err.message : err}`);
		return { ...DEFAULT_CONFIG };
	}
}

export function saveConfig(config: VoiceConfig): void {
	const path = getVoiceConfigPath();
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`, "utf-8");
}

// ── Text ──────────────────────────────────────────────────────────

/**
 * Strip markdown so the synthesizer speaks words, not symbols.
 * Adapted from S1M0N38/pi-voice (MIT).
 */
export function cleanTextForSpeech(text: string): string {
	return text
		.replace(/```[\s\S]*?```/g, " ") // fenced code blocks (dropped)
		.replace(/`([^`]+)`/g, "$1") // inline code keeps its text
		.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1") // images keep alt text
		.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // links keep their label
		.replace(/^\s{0,3}#{1,6}\s+/gm, "") // heading markers
		.replace(/^\s*>\s?/gm, "") // blockquote markers
		.replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, "") // list bullets / numbering
		.replace(/(^|[\s([{])\*\*\*([^*\n]+?)\*\*\*(?=$|[\s.,!?;:)}\]])/g, "$1$2")
		.replace(/(^|[\s([{])\*\*([^*\n]+?)\*\*(?=$|[\s.,!?;:)}\]])/g, "$1$2")
		.replace(/(^|[\s([{])\*([^*\n]+?)\*(?=$|[\s.,!?;:)}\]])/g, "$1$2")
		.replace(/(^|[\s([{])___([^_\n]+?)___(?=$|[\s.,!?;:)}\]])/g, "$1$2")
		.replace(/(^|[\s([{])__([^_\n]+?)__(?=$|[\s.,!?;:)}\]])/g, "$1$2")
		.replace(/(^|[\s([{])_([^_\n]+?)_(?=$|[\s.,!?;:)}\]])/g, "$1$2")
		.replace(/~~([^~]+)~~/g, "$1") // strikethrough
		.replace(/^\s*(?:[-*_]\s*){3,}$/gm, "") // horizontal rules
		.replace(/[ \t]{2,}/g, " ") // collapse leftover spacing
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

/** First paragraph, truncated on a word boundary. */
export function firstParagraph(text: string, cap: number): string {
	const para = text.split(/\n\s*\n/)[0]?.trim() ?? "";
	if (para.length <= cap) return para;
	const cut = para.slice(0, cap);
	const space = cut.lastIndexOf(" ");
	return `${(space > cap / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Text of the last assistant message in an agent_end / turn_end / message_end event. */
// biome-ignore lint/suspicious/noExplicitAny: event shape varies by event type
export function extractLastMessage(event: any): string {
	const messages = event?.messages;
	if (Array.isArray(messages) && messages.length > 0) {
		return extractTextContent(messages[messages.length - 1]?.content);
	}
	return extractTextContent(event?.message?.content);
}

// biome-ignore lint/suspicious/noExplicitAny: content items have varying shapes
export function extractTextContent(content: any[] | undefined): string {
	if (!Array.isArray(content)) return "";
	return content
		.filter((c) => c?.type === "text" && typeof c.text === "string")
		.map((c) => c.text)
		.join("\n");
}

// ── Speech backend ────────────────────────────────────────────────

export interface Speaker {
	cmd: string;
	args(text: string, voice?: string, rate?: number): string[];
}

const LINUX_ESPEAK = ["/usr/bin/espeak-ng", "/usr/local/bin/espeak-ng", "/opt/homebrew/bin/espeak-ng"];
const LINUX_SPD = ["/usr/bin/spd-say", "/usr/local/bin/spd-say"];

function clampSpdRate(wpm: number): number {
	return Math.max(-100, Math.min(100, Math.round(((wpm - DEFAULT_WPM) / DEFAULT_WPM) * 100)));
}

// Injectable for tests — real wiring passes no arguments.
export function getSpeaker(
	platform: NodeJS.Platform = process.platform,
	exists: (path: string) => boolean = existsSync,
): Speaker {
	if (platform === "darwin") {
		return {
			cmd: exists("/usr/bin/say") ? "/usr/bin/say" : "say",
			args: (text, voice, rate) => [
				...(rate ? ["-r", String(rate)] : []),
				...(voice ? ["-v", voice] : []),
				text,
			],
		};
	}

	// No sound card — espeak-ng still exits 0 after failing to open ALSA, so without
	// this check the extension reports success and plays nothing. Common in VMs and
	// containers (Apple `container`, Docker, WSL without WSLg).
	if (!exists("/dev/snd")) {
		throw new Error(
			"No audio device (/dev/snd is missing). Running in a container or VM? Set \"spool\" in voice.json and play it on the host — see the README.",
		);
	}

	const espeak = LINUX_ESPEAK.find(exists);
	if (espeak) {
		// espeak-ng -s takes words per minute directly.
		return {
			cmd: espeak,
			args: (text, voice, rate) => [
				...(rate ? ["-s", String(rate)] : []),
				...(voice ? ["-v", voice] : []),
				text,
			],
		};
	}

	const spd = LINUX_SPD.find(exists);
	if (spd) {
		// spd-say -r is a -100..100 offset, not wpm; -w waits for playback to finish.
		return {
			cmd: spd,
			args: (text, voice, rate) => [
				"-w",
				...(rate ? ["-r", String(clampSpdRate(rate))] : []),
				...(voice ? ["-y", voice] : []),
				text,
			],
		};
	}

	throw new Error(
		"No speech backend found. Install espeak-ng (apt install espeak-ng / dnf install espeak-ng) or speech-dispatcher.",
	);
}

// ── Playback ──────────────────────────────────────────────────────

// ponytail: latest-wins — a new utterance kills the previous one.
// Add a queue if speech ordering ever matters.
let current: ChildProcess | null = null;

export function stopSpeaking(): void {
	current?.kill();
	current = null;
}

/**
 * One line of text per utterance, appended to the spool file. A listener on the
 * other side of the mount speaks it. Newlines become sentence breaks so a line
 * is always one utterance.
 * ponytail: append-only, no barge-in across the boundary. Delete the file anytime.
 */
export function spoolSpeech(spoolPath: string, text: string): void {
	const spool = expandPath(spoolPath);
	mkdirSync(dirname(spool), { recursive: true });
	// Don't double up punctuation on lines that already end a sentence.
	const line = text.replace(/([.!?:;,])?\s*\n+\s*/g, (_m, punct) => (punct ? `${punct} ` : ". "));
	appendFileSync(spool, `${line}\n`, "utf-8");
}

/**
 * Hand `text` to the speech backend.
 *
 * Resolves once speech has *started* (spooled, or the player process spawned) —
 * not when it finishes, so a caller never blocks on playback. Rejects if there is
 * no usable backend or the player fails to launch. A failure that only shows up
 * after launch goes to `onError`, because silence with no explanation is the one
 * outcome this extension must never produce.
 */
export function startSpeaking(
	text: string,
	config: VoiceConfig,
	onError?: (err: unknown) => void,
): Promise<void> {
	const speech = text.trim().slice(0, MAX_SPEAK_CHARS);
	if (!speech) return Promise.resolve();

	if (config.spool) {
		spoolSpeech(config.spool, speech);
		return Promise.resolve();
	}

	const speaker = getSpeaker();
	stopSpeaking();

	return new Promise((resolve, reject) => {
		// execFile with an argv array — no shell, so no quoting or injection surface.
		const child = execFile(
			speaker.cmd,
			speaker.args(speech, config.voice, config.rate),
			{ timeout: SPEAK_TIMEOUT_MS },
			(err) => {
				if (current === child) current = null;
				// A kill from stopSpeaking() is a normal barge-in, not a failure.
				if (err && !child.killed) onError?.(err);
			},
		);
		current = child;
		child.once("spawn", resolve);
		child.once("error", reject);
	});
}
