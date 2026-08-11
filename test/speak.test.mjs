import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { homedir } from "node:os";
import {
	cleanTextForSpeech,
	expandPath,
	extractLastMessage,
	getSpeaker,
	startSpeaking,
} from "../speak.ts";

// Linux backends are only reachable when a sound card exists, so /dev/snd is
// part of every "present" set below.
const has = (...paths) => (p) => [...paths, "/dev/snd"].includes(p);
const none = () => false;

test("cleanTextForSpeech drops code fences and keeps link labels", () => {
	const out = cleanTextForSpeech("# Title\n\nSee [the docs](https://x.dev).\n\n```js\nconst a = 1;\n```");
	assert.equal(out.includes("const a"), false);
	assert.equal(out.includes("https://x.dev"), false);
	assert.match(out, /^Title\n\nSee the docs\./);
});

test("every paragraph of a reply survives to be spoken", () => {
	// Regression: auto-speak used to keep only the first paragraph, silently
	// dropping the rest of the answer.
	const reply = "First para.\n\nSecond para.\n\n- a bullet\n- another\n\nClosing question?";
	const spoken = cleanTextForSpeech(reply);
	for (const fragment of ["First para.", "Second para.", "a bullet", "another", "Closing question?"]) {
		assert.ok(spoken.includes(fragment), `dropped: ${fragment}`);
	}
});

test("extractLastMessage reads both event shapes", () => {
	const multi = { messages: [{ content: [{ type: "text", text: "first" }] }, { content: [{ type: "text", text: "last" }] }] };
	assert.equal(extractLastMessage(multi), "last");
	assert.equal(extractLastMessage({ message: { content: [{ type: "text", text: "solo" }] } }), "solo");
	assert.equal(extractLastMessage({}), "");
});

test("macOS uses say with voice and rate flags", () => {
	const s = getSpeaker("darwin", has("/usr/bin/say"));
	assert.equal(s.cmd, "/usr/bin/say");
	assert.deepEqual(s.args("hi", "Samantha", 200), ["-r", "200", "-v", "Samantha", "hi"]);
	assert.deepEqual(s.args("hi"), ["hi"]);
});

test("Linux prefers espeak-ng, falls back to spd-say, else throws", () => {
	const espeak = getSpeaker("linux", has("/usr/bin/espeak-ng", "/usr/bin/spd-say"));
	assert.equal(espeak.cmd, "/usr/bin/espeak-ng");
	assert.deepEqual(espeak.args("hi", undefined, 200), ["-s", "200", "hi"]);

	const spd = getSpeaker("linux", has("/usr/bin/spd-say"));
	assert.equal(spd.cmd, "/usr/bin/spd-say");
	assert.equal(spd.args("hi")[0], "-w", "spd-say must wait for playback");

	// Sound card present, but nothing installed to drive it.
	assert.throws(() => getSpeaker("linux", (p) => p === "/dev/snd"), /No speech backend/);
	assert.throws(() => getSpeaker("linux", none), /No audio device/);
});

test("a Linux box with no sound card fails loudly instead of playing silence", () => {
	// espeak-ng exits 0 after failing to open ALSA, so a missing /dev/snd is the
	// only reliable signal. Regression guard: containers used to report success.
	const noSoundCard = (p) => p === "/usr/bin/espeak-ng";
	assert.throws(() => getSpeaker("linux", noSoundCard), /No audio device/);
});

test("spool paths are expanded, never taken literally", () => {
	// Regression: an unexpanded "~" created a directory named `~` in pi's cwd, so
	// speech was written where no listener would ever look.
	assert.equal(expandPath("~/.pi/voice.spool"), join(homedir(), ".pi", "voice.spool"));
	assert.equal(expandPath("~"), homedir());
	assert.equal(expandPath("/Users/x/.pi/voice.spool"), "/Users/x/.pi/voice.spool");
	assert.equal(expandPath("~notatilde/x"), join(process.cwd(), "~notatilde/x"));
});

test("spool mode writes one line per utterance and needs no backend", async () => {
	const dir = await mkdtemp(join(tmpdir(), "pi-voice-spool-"));
	const spool = join(dir, "nested", "voice.spool");

	await startSpeaking("first line\n\nsecond line", { enabled: true, spool });
	await startSpeaking("Already punctuated.\nNext bit", { enabled: true, spool });

	const lines = (await readFile(spool, "utf-8")).split("\n").filter(Boolean);
	assert.deepEqual(lines, ["first line. second line", "Already punctuated. Next bit"]);
});

test("spd-say rate maps wpm to its -100..100 scale and clamps", () => {
	const spd = getSpeaker("linux", has("/usr/bin/spd-say"));
	const rateOf = (wpm) => spd.args("hi", undefined, wpm)[2];
	assert.equal(rateOf(175), "0");
	assert.equal(rateOf(350), "100");
	assert.equal(rateOf(1000), "100");
	assert.equal(rateOf(50), "-71");
});
