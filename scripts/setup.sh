#!/usr/bin/env bash
# One-time setup on your machine: installs deps, links the Instagram skills
# globally so /ig-reel works in any Claude Code session, and seeds voice.md.
set -euo pipefail
cd "$(dirname "$0")/.."
npm install
mkdir -p ~/.claude/skills ~/.claude/instagram
for d in .claude/skills/ig-* .claude/skills/reel-lab; do
  name=$(basename "$d")
  [ -e ~/.claude/skills/"$name" ] || cp -r "$d" ~/.claude/skills/"$name"
done
[ -f ~/.claude/instagram/voice.md ] || cp voice/voice.template.md ~/.claude/instagram/voice.md
[ -f .env ] || cp .env.example .env
echo "Done. Next: fill .env (README → Connect Instagram), drop media in media/inbox, then: npm run dashboard"
