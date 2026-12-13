// Turns raw Instagram insights into: a composite score, an estimated retention
// curve, and concrete weak spots / winning points mapped onto the reel's own segments.
//
// Honesty note: the Instagram API exposes average watch time, not the per-second
// retention graph you see in the app. The curve here is an ESTIMATE: an
// exponential drop-off fitted so its area equals the measured average watch time.
// Where it matters, the findings lean on controlled comparisons between sibling
// variants (same idea, one gene changed), which are measured, not modelled.

import { Analysis, DB, Finding, Genome, MetricSnapshot, Variant } from '../shared/types';
import { FPS } from '../shared/types';

const latest = (db: DB, vid: string): MetricSnapshot | undefined => db.metrics[vid]?.at(-1);

export const durationSec = (v: Variant) => v.props.durationInFrames / FPS;

export function rates(m: MetricSnapshot, dur: number) {
  const reach = Math.max(1, m.reach ?? m.views ?? 1);
  return {
    completion: (m.ig_reels_avg_watch_time ?? 0) / 1000 / dur,
    shareRate: (m.shares ?? 0) / reach,
    saveRate: (m.saved ?? 0) / reach,
    likeRate: (m.likes ?? 0) / reach,
    commentRate: (m.comments ?? 0) / reach,
    views: m.views ?? 0,
    /** share that stayed past 3 s; NaN when unknown (the API doesn't give skip rate) */
    hold: m.skip_rate === undefined ? NaN : 1 - m.skip_rate,
  };
}
type Rates = ReturnType<typeof rates>;

const median = (xs: number[]) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return NaN;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Baseline = median over every measured trial variant (and your past reels when we have their insights). */
export function baseline(db: DB): Rates {
  const all: Rates[] = [];
  for (const v of db.variants) {
    const m = latest(db, v.id);
    if (m && (m.reach ?? 0) > 0) all.push(rates(m, durationSec(v)));
  }
  for (const a of db.account.media) {
    if (a.insights?.reach) all.push(rates(a.insights, 20));
  }
  const keys = ['completion', 'shareRate', 'saveRate', 'likeRate', 'commentRate', 'views', 'hold'] as const;
  return Object.fromEntries(keys.map((k) => [k, median(all.map((r) => r[k]))])) as Rates;
}

const WEIGHTS = { completion: 0.35, shareRate: 0.25, saveRate: 0.15, likeRate: 0.1, views: 0.15, hold: 0.15 } as const;

/** Composite reward: weighted log2 ratio vs your median. 0 = typical, +1 = twice as good. */
export function score(r: Rates, base: Rates) {
  let s = 0;
  for (const [k, w] of Object.entries(WEIGHTS) as [keyof typeof WEIGHTS, number][]) {
    const b = base[k];
    if (!Number.isFinite(b) || b <= 0 || !Number.isFinite(r[k])) continue;
    const eps = k === 'views' ? 1 : k === 'completion' ? 0.01 : 0.0005;
    s += w * Math.log2((r[k] + eps) / (b + eps));
  }
  return s;
}

/** Solve λ so that ∫0^D e^{-λt} dt = W (average watch time). */
function fitLambda(W: number, D: number) {
  if (W >= D * 0.999) return 0;
  let lo = 1e-6, hi = 50;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    const area = (1 - Math.exp(-mid * D)) / mid;
    if (area > W) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

const geneLabel = (k: keyof Genome, v: Genome[keyof Genome], variant: Variant, db: DB) => {
  if (k === 'hook') {
    const b = db.briefs.find((x) => x.id === variant.briefId);
    return `hook "${b?.hooks[v as number]?.onScreen ?? v}"`;
  }
  return `${k} ${v}`;
};

export function analyze(db: DB, v: Variant): Analysis | undefined {
  const m = latest(db, v.id);
  if (!m || !(m.reach ?? m.views)) return undefined;
  const D = durationSec(v);
  const r = rates(m, D);
  const base = baseline(db);
  const W = (m.ig_reels_avg_watch_time ?? 0) / 1000;
  const lambda = fitLambda(Math.min(W, D), D);
  const survival = Array.from({ length: 41 }, (_, i) => {
    const t = (D * i) / 40;
    return { t, s: Math.exp(-lambda * t) };
  });
  const S = (t: number) => Math.exp(-lambda * t);
  const segAt = (t: number) => v.props.segments.find((s) => t * FPS >= s.from && t * FPS < s.from + s.duration) ?? v.props.segments.at(-1)!;
  const findings: Finding[] = [];

  // --- retention-based weak spots ---------------------------------------
  const exitSec = Math.min(W, D);
  if (r.completion < 0.85) {
    const seg = segAt(exitSec);
    findings.push({
      kind: 'weak',
      segment: seg.label,
      atSec: exitSec,
      title: `Average viewer is gone by ${exitSec.toFixed(1)}s, during “${seg.label}”`,
      detail: `Avg watch time ${W.toFixed(1)}s of ${D.toFixed(1)}s (${Math.round(r.completion * 100)}%). Tighten or re-cut "${seg.text.slice(0, 40)}".`,
      strength: 1 - r.completion,
    });
  }
  // the biggest single-segment loss on the estimated curve
  let worst = { seg: v.props.segments[0], loss: 0 };
  for (const seg of v.props.segments) {
    const loss = S(seg.from / FPS) - S((seg.from + seg.duration) / FPS);
    if (loss > worst.loss) worst = { seg, loss };
  }
  if (worst.loss > 0.15 && lambda > 0) {
    findings.push({
      kind: 'weak',
      segment: worst.seg.label,
      atSec: worst.seg.from / FPS,
      title: `Steepest loss (est.) in “${worst.seg.label}”: ~${Math.round(worst.loss * 100)}% of viewers`,
      detail: `${(worst.seg.duration / FPS).toFixed(1)}s long with ${worst.seg.media.length} shot(s). Shorter, or change the frame inside it.`,
      strength: worst.loss,
    });
  }
  const payoff = v.props.segments.find((s) => s.role === 'payoff' || s.role === 'after' || s.role === 'cta');
  if (payoff && lambda > 0) {
    const reach = S(payoff.from / FPS);
    if (reach < 0.4)
      findings.push({
        kind: 'weak',
        segment: payoff.label,
        atSec: payoff.from / FPS,
        title: `Only ~${Math.round(reach * 100)}% (est.) reach the ${payoff.label.toLowerCase()} at ${(payoff.from / FPS).toFixed(1)}s`,
        detail: 'The promise of the hook is paid too late. Move the payoff earlier or cut the middle.',
        strength: 1 - reach,
      });
  }
  if (W > D * 1.02) {
    findings.push({
      kind: 'win',
      segment: 'Loop',
      atSec: D,
      title: `Rewatched: avg watch ${W.toFixed(1)}s on a ${D.toFixed(1)}s reel (${(W / D).toFixed(2)}×)`,
      detail: 'People watched past the end. The loop works; keep the ending that echoes the hook.',
      strength: W / D,
    });
  } else if (r.completion >= 0.85) {
    findings.push({ kind: 'win', title: `Held ${Math.round(r.completion * 100)}% of the reel on average`, detail: 'Pacing is right for this length.', strength: r.completion, segment: v.props.segments.at(-1)?.label });
  }

  // --- engagement vs your median ----------------------------------------
  const vs = (k: keyof Rates, label: string, why: string) => {
    const b = base[k];
    if (!Number.isFinite(b) || b <= 0 || !Number.isFinite(r[k])) return;
    const x = r[k] / b;
    if (x >= 1.4) findings.push({ kind: 'win', title: `${label} ${x.toFixed(1)}× your median`, detail: why, strength: x });
    else if (x <= 0.6) findings.push({ kind: 'weak', title: `${label} ${x.toFixed(1)}× your median`, detail: why, strength: 1 / Math.max(x, 0.05) });
  };
  vs('shareRate', 'Shares per reach', 'Sends are the strongest signal Instagram uses to push a reel to non-followers.');
  vs('saveRate', 'Saves per reach', 'Saves mean the content is worth coming back to.');
  vs('views', 'Views', 'Raw distribution compared with your other trials.');
  vs('commentRate', 'Comments per reach', 'Conversation under the reel.');
  if (m.skip_rate !== undefined) {
    const hook = v.props.segments[0];
    const sk = m.skip_rate, bs = Number.isFinite(base.hold) ? 1 - base.hold : NaN;
    if (sk >= 0.6 || (Number.isFinite(bs) && sk > bs * 1.25 && sk - bs > 0.05))
      findings.push({ kind: 'weak', segment: hook?.label, atSec: 0, title: `${Math.round(sk * 100)}% swiped away in the first 3s`, detail: `The opening loses people${Number.isFinite(bs) ? ` (your median is ${Math.round(bs * 100)}%)` : ''}. Test another hook or a stronger first frame.`, strength: sk });
    else if (Number.isFinite(bs) ? sk < bs * 0.8 : sk < 0.35)
      findings.push({ kind: 'win', segment: hook?.label, atSec: 0, title: `Only ${Math.round(sk * 100)}% skipped in the first 3s`, detail: 'The hook stops the scroll. Keep this opening.', strength: 1 - sk });
  }

  // --- controlled comparisons: siblings that differ in exactly one gene ---
  const mine = latest(db, v.id)!;
  for (const sib of db.variants) {
    if (sib.id === v.id || sib.briefId !== v.briefId) continue;
    const diff = (Object.keys(v.genome) as (keyof Genome)[]).filter((k) => v.genome[k] !== sib.genome[k]);
    if (diff.length !== 1) continue;
    const sm = latest(db, sib.id);
    if (!sm?.ig_reels_avg_watch_time || !mine.ig_reels_avg_watch_time) continue;
    const a = rates(mine, D).completion, b = rates(sm, durationSec(sib)).completion;
    const delta = (a - b) / Math.max(b, 0.01);
    if (Math.abs(delta) < 0.15) continue;
    const k = diff[0];
    findings.push({
      kind: delta > 0 ? 'win' : 'weak',
      title: `${geneLabel(k, v.genome[k], v, db)} ${delta > 0 ? 'beat' : 'lost to'} ${geneLabel(k, sib.genome[k], sib, db)}: ${delta > 0 ? '+' : ''}${Math.round(delta * 100)}% completion`,
      detail: `Measured against ${sib.id}, identical except for ${k}.`,
      strength: Math.abs(delta) * 2,
    });
  }

  findings.sort((a, b) => b.strength - a.strength);
  return {
    variantId: v.id,
    at: new Date().toISOString(),
    score: score(r, base),
    completion: r.completion,
    survival,
    exitSec,
    findings,
    rates: { ...r },
  };
}
