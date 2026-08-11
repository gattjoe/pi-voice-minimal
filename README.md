# Pi Voice Minimal

Text-to-speech for the [Pi coding agent](https://github.com/earendil-works/pi), using the speech
synthesizer your OS already ships. **No models, no server, no runtime dependencies** — two source
files that shell out to `say` or `espeak-ng`.

Pi speaks the first paragraph of each reply when it finishes, and the agent can speak on demand
through a `tts` tool.

## Install

```bash
pi install git:github.com/gattjoe/pi-voice-minimal
```

Requires Node ≥ 22.18 (Pi's own requirement).

- **macOS** — nothing to install, `say` is built in.
- **Linux** — `sudo apt install espeak-ng` (or `dnf install espeak-ng`). `spd-say`
  (speech-dispatcher) is used as a fallback if espeak-ng is missing.

## Usage

| Command | Effect |
| --- | --- |
| `/voice` | Show current settings |
| `/voice on` / `/voice off` | Enable or disable all speech |
| `/voice rate 220` | Words per minute (50–500; omit to use the system default) |
| `/voice voice Samantha` | Pick a voice; `/voice voice` with no name resets to the default |
| `alt+v` | Toggle speech on/off |

A `♪` in the status bar shows whether speech is on. Typing anything stops playback immediately, so
you never have to wait out a long answer.

Voice names come from your synthesizer, not from this extension:

```bash
say -v '?'
```

```bash
espeak-ng --voices
```

### `tts` tool

The agent calls this when you ask it to say something aloud. It takes `text`, plus optional `voice`
and `rate` overrides, and returns immediately while the audio plays.

## Configuration

Settings live in `voice.json`, resolved in this order:

1. `$PI_CODING_AGENT_DIR/voice.json`
2. `$XDG_CONFIG_HOME/pi/voice.json`
3. `~/.pi/voice.json`

```json
{
  "enabled": true,
  "voice": "Samantha",
  "rate": 200
}
```

`/voice` writes this file for you. A malformed file is ignored with a warning rather than breaking
your session.

## How this differs from pi-voice

[S1M0N38/pi-voice](https://github.com/S1M0N38/pi-voice) is the fuller version: Kokoro ONNX
neural voices, a local HTTP server, a TUI settings panel, and an LLM pass that summarizes each
reply before speaking it. It sounds much better, and costs a model download, a background server,
npm dependencies, and extra tokens per turn.

This one trades voice quality for having none of that. It speaks the first paragraph verbatim —
no summarization, no LLM calls. The markdown-stripping and message-extraction helpers in
[`speak.ts`](speak.ts) are adapted from pi-voice (MIT); thanks to S1M0N38.

## Development

```bash
npm test
```

Tests cover markdown stripping, paragraph truncation, backend selection per platform, and the
`spd-say` rate mapping. They import the TypeScript directly via Node's type stripping — no build
step, no test framework.

## License

MIT
