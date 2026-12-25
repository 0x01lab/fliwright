#!/bin/bash
# Read-only local experiment. Screenshots include the whole simulated display.
set -eu
umask 077
if [[ ${1:-} == --help ]]; then
  echo "Usage: bash $0 [booted|UDID] [seconds: 1-300] [samples/sec: 1-30]"
  echo "Defaults: one booted simulator, 15 seconds, 30 samples/sec. JSON Lines on stdout."
  echo "Change rectangles are in framebuffer pixels. Candidate JPEGs stay in the printed temporary directory."
  exit 0
fi
if [[ $# -gt 3 ]]; then
  echo "Too many arguments. See --help." >&2
  exit 2
fi
build=$(mktemp -d "${TMPDIR:-/tmp}/fliwright-frames-build.XXXXXX")
trap 'rm -rf "$build"' EXIT
xcrun --sdk macosx clang -O2 -fobjc-arc -Wall -Wextra -Werror \
  -framework Foundation -framework IOSurface -framework CoreGraphics -framework ImageIO \
  "$(dirname "$0")/main.m" -o "$build/frames"
"$build/frames" "$(xcode-select -p)" "${1:-booted}" "${2:-15}" "${3:-30}"
