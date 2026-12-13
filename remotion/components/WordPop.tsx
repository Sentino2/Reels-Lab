// Word-synced captions (the "word behind your head" style):
// - small captions: white Inter Bold ~7% of frame width, soft shadow, up to 3
//   words per group split at natural breaks, each word appears on its own start
//   frame, a group stays until the next one starts, always between 15% and 65%
//   of the frame height (Instagram's UI covers the bottom third)
// - one big hero word per line in Anton capitals, ~85% of the width, popping
//   80% → 105% → 100% over 6 frames when it is said, then staying still. With a
//   cut-out of the speaker, the person is drawn over it so it sits behind the head.
// - the hero word is never captioned twice.

import React from 'react';
import { AbsoluteFill, OffthreadVideo, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { loadFont } from '@remotion/fonts';
import { HEIGHT, MediaItem, Segment, WIDTH } from '../../shared/types';

loadFont({ family: 'Anton', url: staticFile('fonts/anton-latin-400-normal.woff2'), weight: '400' });
for (const weight of ['800']) loadFont({ family: 'Inter', url: staticFile(`fonts/inter-latin-${weight}-normal.woff2`), weight });

const CAP_SIZE = Math.round(WIDTH * 0.07);
const TOP = HEIGHT * 0.15;
const BOTTOM = HEIGHT * 0.65;

const clean = (w: string) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}/]+$/gu, '').toLowerCase();

type Word = NonNullable<Segment['words']>[number];

/** up to 3 words a group, breaking after punctuation */
function groups(words: Word[]) {
  const out: Word[][] = [];
  let cur: Word[] = [];
  for (const w of words) {
    cur.push(w);
    if (cur.length === 3 || /[,.!?;:]$/.test(w.w)) {
      out.push(cur);
      cur = [];
    }
  }
  if (cur.length) out.push(cur);
  return out;
}

/** Anton is ~0.42em wide per character on average; fit the word into 85% of the frame */
const heroSize = (word: string) => Math.min(420, Math.floor((WIDTH * 0.85) / Math.max(1, word.length * 0.46)));

export const WordPop: React.FC<{ seg: Segment; shot?: MediaItem }> = ({ seg, shot }) => {
  const frame = useCurrentFrame();
  const words = seg.words ?? [];
  const heroKey = seg.hero ? clean(seg.hero) : undefined;
  const heroWord = heroKey ? words.find((w) => clean(w.w) === heroKey) : undefined;
  const capWords = words.filter((w) => w !== heroWord);
  const gs = groups(capWords);

  // hero placement: with a cut-out, the head overlaps ~60% of the word's height
  const hSize = seg.hero ? heroSize(seg.hero) : 0;
  const capH = hSize * 0.95;
  const headTop = shot?.headTop;
  const heroTop = headTop !== undefined ? Math.max(TOP, headTop * HEIGHT - capH * 0.4) : HEIGHT * 0.3;
  // captions above the hero word if there's room inside the safe band, otherwise below it
  const capAbove = heroTop - CAP_SIZE * 1.6 >= TOP;
  // above: anchor the box's bottom edge so a wrapped second line grows upward, away from the hero
  const capPos: React.CSSProperties = !seg.hero
    ? { top: HEIGHT * 0.42 }
    : capAbove
      ? { bottom: HEIGHT - (heroTop - 14) }
      : { top: Math.min(BOTTOM - CAP_SIZE * 2.4, heroTop + capH + 24) };

  const heroAt = heroWord?.at ?? 0;
  const hp = interpolate(frame - heroAt, [0, 4, 6], [0.8, 1.05, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const showHero = seg.hero && frame >= heroAt;

  const active = gs.findIndex((g, i) => frame >= g[0].at && (i === gs.length - 1 || frame < gs[i + 1][0].at));

  return (
    <AbsoluteFill>
      {showHero ? (
        <div style={{ position: 'absolute', top: heroTop, left: 0, width: WIDTH, textAlign: 'center', fontFamily: 'Anton', fontSize: hSize, lineHeight: 0.95, color: 'white', textTransform: 'uppercase', transform: `scale(${hp})`, transformOrigin: '50% 60%', letterSpacing: 1, textShadow: '0 8px 40px rgba(0,0,0,.35)' }}>
          {seg.hero}
        </div>
      ) : null}
      {/* the speaker, cut out, on top of the hero word */}
      {/* only over the segment's first shot (the clip the matte was made from), after the opening punch-in */}
      {showHero && shot?.matte && frame >= 9 && frame < seg.cutEvery ? (
        <OffthreadVideo src={staticFile(shot.matte)} transparent muted style={{ width: '100%', height: '100%', objectFit: 'cover', transform: 'scale(1.02)' }} />
      ) : null}
      {active >= 0 ? (
        <div style={{ position: 'absolute', ...capPos, left: 60, width: WIDTH - 120 - 170, marginLeft: 85, textAlign: 'center', fontFamily: 'Inter', fontWeight: 800, fontSize: CAP_SIZE, lineHeight: 1.12, color: 'white', textShadow: '0 3px 18px rgba(0,0,0,.6), 0 1px 3px rgba(0,0,0,.5)' }}>
          {gs[active].map((w, i) => {
            const p = interpolate(frame - w.at, [0, 3], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
            return (
              <span key={i} style={{ display: 'inline-block', marginRight: 18, opacity: p, transform: `translateY(${(1 - p) * 14}px) scale(${0.92 + p * 0.08})` }}>
                {w.w}
              </span>
            );
          })}
        </div>
      ) : null}
    </AbsoluteFill>
  );
};
