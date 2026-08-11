#!/usr/bin/env bash
# Host-side listener for spool mode: speaks each line pi appends to the spool file.
# Run this on the machine with speakers when pi itself runs in a VM or container.
#
#   ./listen.sh [spool-file] [say-args...]
#   ./listen.sh ~/.pi/voice.spool -r 200 -v Samantha
#
# $VOICE_PREFIX is prepended to every line. macOS `say` reads inline commands
# from the text itself, not from flags, so this is the only way to reach them:
#   VOICE_PREFIX='[[pbas 30]]' ./listen.sh ~/.pi/voice.spool -v Daniel -r 155
set -euo pipefail

SPOOL="${1:-$HOME/.pi/voice.spool}"
shift || true
PREFIX="${VOICE_PREFIX:-}"

if command -v say >/dev/null 2>&1; then
	SPEAKER=(say "$@")
elif command -v espeak-ng >/dev/null 2>&1; then
	SPEAKER=(espeak-ng "$@")
else
	echo "No 'say' or 'espeak-ng' on this machine — nothing to play audio with." >&2
	exit 1
fi

mkdir -p "$(dirname "$SPOOL")"
touch "$SPOOL"

# Every listener on a spool speaks every line, so a second one turns each
# utterance into an overlapping duplicate that sounds like an echo. Match on the
# tail process, which pins the exact file no matter how listen.sh was invoked.
# -x: match the whole command line, not a substring — otherwise any shell whose
# command line merely mentions the spool (a pkill, a grep) counts as a listener.
RUNNING="$(pgrep -x -f "tail -n0 -F $SPOOL" | tr '\n' ' ' || true)"
if [ -n "${RUNNING// /}" ]; then
	echo "Already listening on $SPOOL (pid ${RUNNING%% }); a second listener would speak every line twice." >&2
	echo "Stop the other one first:  pkill -x -f 'tail -n0 -F $SPOOL'" >&2
	exit 1
fi

echo "Listening on $SPOOL (${SPEAKER[*]}). Ctrl-C to stop."

# -n0: only speak new lines, never replay the backlog.
tail -n0 -F "$SPOOL" | while IFS= read -r line; do
	[ -n "$line" ] || continue
	"${SPEAKER[@]}" "${PREFIX}${line}" || echo "playback failed: $line" >&2
done
