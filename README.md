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
| `/voice spool <path>` | Send speech to another machine (see below); `/voice spool off` to stop |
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

## Running pi in a container or VM

Containers have no sound card. Apple's [`container`](https://github.com/apple/container),
Docker, and WSL without WSLg all lack `/dev/snd`, and `espeak-ng` **exits 0 after failing to open
ALSA** — so a naive implementation reports success and plays nothing. This extension checks for
the device and tells you instead.

To get audio anyway, let the container write speech to a file on a shared mount and play it on the
host.

**The spool path must be the shared one, not `~`.** Inside the container your home is
`/home/<you>`, which the host cannot see. Apple `container` mounts the host home at
`/Users/<you>` instead — a different directory. Use that absolute path in pi:

```bash
/voice spool /Users/you/.pi/voice.spool
```

`/voice` echoes back the path it resolved, so check it matches what the listener is watching.

Then on the host, from a checkout of this repo:

```bash
./listen.sh ~/.pi/voice.spool -r 200 -v Samantha
```

Here `~/.pi/voice.spool` is the host side of the very same file. Anything after the spool path is
passed straight to `say` (or `espeak-ng` on a Linux host), so voice and rate are set there — the
in-container `/voice rate` and `/voice voice` settings apply only to local playback.

### Shaping the voice

`say` takes voice and rate as flags, but pitch only as an inline command embedded in the text.
`$VOICE_PREFIX` is prepended to every line so you can reach those:

```bash
VOICE_PREFIX='[[pbas 30]]' ./listen.sh ~/.pi/voice.spool -v Daniel -r 155
```

`[[pbas N]]` sets pitch baseline — lower is deeper, 20–40 for a flat mechanical register. Pair it
with a slower rate (145–165) for a measured delivery. `[[pmod 0]]`, which would give a monotone,
is **ignored by the modern voices** (Daniel and friends); only the pitch and rate knobs land.

macOS only — `espeak-ng` would read the brackets aloud, so leave `VOICE_PREFIX` unset on a Linux
host and use its own `-p` pitch flag in the pass-through args instead.

Run **one listener per spool file**. Each listener speaks every line, so two of them turn every
utterance into an overlapping duplicate that sounds like an echo. `listen.sh` refuses to start if
another one is already watching the same file; to stop a stray:

```bash
pkill -x -f 'tail -n0 -F ~/.pi/voice.spool'
```

The spool is an append-only text file. Delete it whenever; the listener picks up from wherever it
is and never replays the backlog. Typing does not interrupt spooled speech — the barge-in kill
does not cross the VM boundary.

## Configuration

Settings live in `voice.json`, resolved in this order:

1. `$PI_CODING_AGENT_DIR/voice.json`
2. `$XDG_CONFIG_HOME/pi/voice.json`
3. `~/.pi/voice.json`

```json
{
  "enabled": true,
  "voice": "Samantha",
  "rate": 200,
  "spool": "/Users/you/.pi/voice.spool"
}
```

`spool` is optional and only for the container case above; leave it out to play locally.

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
