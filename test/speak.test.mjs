import assert from "node:assert/strict";
import { test } from "node:test";
import {
	cleanTextForSpeech,
	extractLastMessage,
	firstParagraph,
	getSpeaker,
} from "../speak.ts";

const has = (...paths) => (p) => paths.includes(p);
const none = () => false;

test("cleanTextForSpeech drops code fences and keeps link labels", () => {
	const out = cleanTextForSpeech("# Title\n\nSee [the docs](https://x.dev).\n\n```js\nconst a = 1;\n```");
	assert.equal(out.includes("const a"), false);
	assert.equal(out.includes("https://x.dev"), false);
	assert.match(out, /^Title\n\nSee the docs\./);
});

test("firstParagraph truncates on a word boundary", () => {
	assert.equal(firstParagraph("one two\n\nsecond para", 100), "one two");
	assert.equal(firstParagraph("aaaa bbbb cccc dddd", 12), "aaaa bbbb…");
	// No space to break on: hard cut rather than overrun.
	assert.equal(firstParagraph("aaaaaaaaaaaaaaaa", 8), "aaaaaaaa…");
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

	assert.throws(() => getSpeaker("linux", none), /No speech backend/);
});

test("spd-say rate maps wpm to its -100..100 scale and clamps", () => {
	const spd = getSpeaker("linux", has("/usr/bin/spd-say"));
	const rateOf = (wpm) => spd.args("hi", undefined, wpm)[2];
	assert.equal(rateOf(175), "0");
	assert.equal(rateOf(350), "100");
	assert.equal(rateOf(1000), "100");
	assert.equal(rateOf(50), "-71");
});
