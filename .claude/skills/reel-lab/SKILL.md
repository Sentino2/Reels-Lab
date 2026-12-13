---
name: reel-lab
description: >-
  Turn one idea into a batch of Trial Reel variants with the Reel Lab engine:
  write the brief with /ig-reel in the user's voice, save it as briefs/<id>.json,
  then run the engine (ingest, cycle, publish on approval, sync, analyze). Use
  when the user says "make trial reels", "test this idea", "run a generation",
  "what's winning", "why did this trial flop", or wants the engine's next batch.
---

# reel-lab

The engine renders and tests. You write. Never the other way round.

## 1. Write the brief

1. Read `~/.claude/instagram/voice.md` (falls back to `voice/voice.md` in this repo).
   If its "What I sound like" section is still PENDING, stop and ask for three
   of the user's own reel scripts first. Do not guess a voice.
2. Run the `/ig-reel` loop on the idea: three hooks off three different formulas
   in `hooks.json`, scored with `hookscore.py`, script timed with `beats.py`,
   humanized with `/ig-human`. Same rules: never fabricate numbers, leave
   `{{your number}}` and ask.
3. Save it as `briefs/<short-id>.json` in the shape of `briefs/example.json`:
   - `hooks`: the three, each `{formula, spoken, onScreen}`; `onScreen` six words max
   - `stake`: one line, why the viewer should care
   - `beats`: body, one idea each, `onScreen` six words max
   - `list` (3 items), `before`, `after`: so the list and before/after structures have real content
   - `payoff`, `cta` (one ask), `caption` (run `/ig-caption` on it)
   - `mediaTags`: folder names in `media/inbox/` whose clips fit this idea
4. `npm run engine -- brief briefs/<id>.json`

## 2. Run a generation

```bash
npm run engine -- ingest            # Scout: new photos/videos in media/inbox
npm run engine -- cycle --n 5       # write → plan → edit → render; waits for approval
npm run dashboard                   # http://localhost:4321, watch the agents
```

Show the user the rendered files in `out/` and the Strategist's rationale for
each. **Posting is the user's call.** Only run `publish --approve` after they say
yes to this specific batch. Trial Reels go to non-followers only.

## 3. Read the results (24-72h later)

```bash
npm run engine -- sync      # insights from Instagram
npm run engine -- analyze   # weak spots, winning points, gene scores
```

Report per variant: score vs median, where the average viewer left and which
segment that is, the top win, the top weak spot. Then say which genes are
leading and what the next generation will test. Say "estimated" for the
retention curve: the API gives average watch time, not the per-second graph.
The sibling comparisons (one gene changed) are measured; lead with those.

Winners: tell the user which trial to graduate to followers in the Instagram
app (MANUAL graduation), then log it to `~/.claude/instagram/log.md` so
`/ig-audit` has history.

## 4. Next idea

`npm run engine -- cycle --brief <id>` reuses what the optimizer learned across
all briefs: structure, pacing, opening, text style and length carry over; hooks
are per-brief.
