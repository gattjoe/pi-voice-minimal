#!/usr/bin/env bash
# Host-side listener for spool mode: speaks each line pi appends to the spool file.
# Run this on the machine with speakers when pi itself runs in a VM or container.
#
#   ./listen.sh [spool-file] [say-args...]
#   ./listen.sh ~/.pi/voice.spool -r 200 -v Samantha
set -euo pipefail

SPOOL="${1:-$HOME/.pi/voice.spool}"
shift || true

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
echo "Listening on $SPOOL (${SPEAKER[*]}). Ctrl-C to stop."

# -n0: only speak new lines, never replay the backlog.
tail -n0 -F "$SPOOL" | while IFS= read -r line; do
	[ -n "$line" ] || continue
	"${SPEAKER[@]}" "$line" || echo "playback failed: $line" >&2
done
