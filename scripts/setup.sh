#!/usr/bin/env bash
# One-time setup on your machine: installs deps, links the Instagram skills
# globally so /ig-reel works in any Claude Code session, and seeds voice.md.
set -euo pipefail
cd "$(dirname "$0")/.."
npm install
# Python side: voice studio (Whisper), iPhone HEIC photos, speaker cut-outs
python3 -m venv .venv
.venv/bin/pip install -q openai-whisper pillow pillow-heif "rembg[cpu]" onnxruntime
command -v ffmpeg >/dev/null || echo "Install ffmpeg (brew install ffmpeg) for the voice studio."
mkdir -p ~/.claude/skills ~/.claude/instagram
for d in .claude/skills/ig-* .claude/skills/reel-lab; do
  name=$(basename "$d")
  [ -e ~/.claude/skills/"$name" ] || cp -r "$d" ~/.claude/skills/"$name"
done
[ -f ~/.claude/instagram/voice.md ] || cp voice/voice.template.md ~/.claude/instagram/voice.md
[ -f .env ] || cp .env.example .env
grep -q '^REEL_PYTHON=.' .env || echo "REEL_PYTHON=$PWD/.venv/bin/python" >> .env
echo "Done. Next: fill .env (README → Connect Instagram), drop media in media/inbox, then: npm run dashboard"
