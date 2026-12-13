// Turns (brief, genome, media) into a timed list of segments.
// Each structure is a different storyboard over the same idea, so trial
// variants differ in shape rather than just in color.
//
// With a recorded voice (Voice Studio), everything hangs on the word timings:
// each segment is exactly one spoken line, its words carry their real start
// frames, and the structure decides what the picture and text do over it.

import { Brief, FPS, Genome, MediaItem, ReelProps, Segment, SegmentRole, VoiceLine } from './types';
import { heroWord } from './script';

/** On-screen card for a spoken line: the brief's own short card, else the line itself if short, else its shortest clause. */
export function card(brief: Brief, k: 'stake' | 'payoff' | 'cta'): string {
  const own = brief.onScreen?.[k];
  if (own) return own;
  const text = (brief[k] ?? '').trim();
  const n = (t: string) => t.split(/\s+/).filter(Boolean).length;
  if (n(text) <= 7) return text;
  const clauses = text.split(/(?<=[.,;!?])\s+/).map((c) => c.replace(/[,;]$/, '').trim()).filter((c) => n(c) >= 2);
  const short = clauses.filter((c) => n(c) <= 8).sort((a, b) => n(b) - n(a))[0];
  return short ?? text.split(/\s+/).slice(0, 7).join(' ') + '…';
}

const CUT: Record<Genome['pace'], number> = { slow: 2.6, medium: 1.6, fast: 0.8 };

/** ~165 wpm speaking rate, same constant beats.py uses; min time to read a card. */
const readSec = (text: string) => Math.max(1.1, (text.split(/\s+/).filter(Boolean).length / 165) * 60 * 0.85);

type Draft = {
  role: SegmentRole;
  label: string;
  text: string;
  weight: number;
  minSec: number;
  index?: number;
  /** voice mode: the spoken line under this segment */
  line?: VoiceLine;
  hero?: boolean;
};

function storyboard(brief: Brief, g: Genome): Draft[] {
  const hook = brief.hooks[Math.min(g.hook, brief.hooks.length - 1)];
  const d = (role: SegmentRole, label: string, text: string, weight = 1, index?: number): Draft => ({
    role,
    label,
    text,
    weight,
    minSec: role === 'hook' ? Math.min(2.2, readSec(text)) : readSec(text),
    index,
  });
  const body = brief.beats.map((b, i) => d('body', `Beat ${i + 1}`, b.onScreen ?? b.text));
  const list = (brief.list?.length ? brief.list : brief.beats.map((b) => b.onScreen ?? b.text)).slice(0, 3);
  const out: Draft[] = [];

  if (g.open === 'text-card') out.push({ ...d('open', 'Open card', hook.onScreen, 0.4), minSec: 0.7 });
  if (g.open === 'mid-action') out.push({ ...d('open', 'Cold open', card(brief, 'payoff'), 0.4), minSec: 0.8 });

  switch (g.structure) {
    case 'hook-stake-payoff':
      out.push(d('hook', 'Hook', hook.onScreen, 1));
      if (brief.stake) out.push(d('stake', 'Stake', card(brief, 'stake')));
      out.push(...body);
      out.push(d('payoff', 'Payoff', card(brief, 'payoff'), 1.2), d('cta', 'CTA', card(brief, 'cta'), 0.8));
      break;
    case 'fast-cut':
      out.push(d('hook', 'Hook', hook.onScreen, 0.8));
      out.push(...body.map((b) => ({ ...b, weight: 0.7 })));
      out.push(d('payoff', 'Payoff', card(brief, 'payoff'), 1), d('cta', 'CTA', card(brief, 'cta'), 0.6));
      break;
    case 'list-3':
      out.push(d('hook', 'Hook', hook.onScreen, 1));
      list.forEach((item, i) => out.push(d('list', `#${i + 1}`, item, 1.1, i + 1)));
      out.push(d('cta', 'CTA', card(brief, 'cta'), 0.8));
      break;
    case 'before-after':
      out.push(d('hook', 'Hook', hook.onScreen, 1));
      out.push(d('before', 'Before', brief.before ?? (brief.stake ? card(brief, 'stake') : brief.beats[0]?.onScreen ?? brief.beats[0]?.text ?? ''), 1.2));
      out.push(d('after', 'After', brief.after ?? card(brief, 'payoff'), 1.4));
      out.push(d('cta', 'CTA', card(brief, 'cta'), 0.8));
      break;
    case 'loop-story':
      out.push(d('hook', 'Hook', hook.onScreen, 1));
      out.push(...body);
      // last line echoes the hook so the replay lands clean
      out.push(d('payoff', 'Loop payoff', card(brief, 'payoff'), 1.2));
      break;
  }
  return out;
}

/**
 * Voice mode: the spoken order is fixed (hook, stake, beats, payoff, cta) and
 * the structure decides how each line is dressed. Length trims body beats.
 */
function voiceStoryboard(brief: Brief, g: Genome): Draft[] {
  const v = brief.voice!;
  const byKey = new Map(v.lines.map((l) => [l.key, l]));
  const hookKey = `hook${Math.min(g.hook, brief.hooks.length - 1)}`;
  const hook = byKey.get(hookKey) ?? v.lines.find((l) => l.key.startsWith('hook'));
  const stake = byKey.get('stake');
  const beats = brief.beats.map((b, i) => ({ b, line: byKey.get(`beat${i}`) })).filter((x) => x.line);
  const payoff = byKey.get('payoff');
  const cta = g.structure === 'loop-story' ? undefined : byKey.get('cta');
  const dur = (l?: VoiceLine) => (l ? l.end - l.start : 0);

  // fit to the length gene: hook + payoff (+ cta) always; stake and beats while they fit
  const budget = g.length * 1.25;
  let used = dur(hook) + dur(payoff) + dur(cta);
  const keepStake = stake && used + dur(stake) <= budget && g.length > 8;
  if (keepStake) used += dur(stake);
  const keptBeats: typeof beats = [];
  for (const x of beats) {
    if (g.length === 8) break;
    if (used + dur(x.line) > budget && keptBeats.length) break;
    used += dur(x.line);
    keptBeats.push(x);
  }

  const out: Draft[] = [];
  const mk = (role: SegmentRole, label: string, text: string, line?: VoiceLine, index?: number, hero = false): Draft => ({
    role,
    label,
    text,
    weight: 0,
    minSec: line ? line.end - line.start : 0.8,
    line,
    index,
    hero,
  });
  const hookText = brief.hooks[Math.min(g.hook, brief.hooks.length - 1)].onScreen;
  if (g.open === 'text-card') out.push({ ...mk('open', 'Open card', hookText), minSec: 0.6 });
  if (g.open === 'mid-action') out.push({ ...mk('open', 'Cold open', card(brief, 'payoff')), minSec: 0.8 });
  if (hook) out.push(mk('hook', 'Hook', hookText, hook, undefined, true));
  if (keepStake) out.push(mk(g.structure === 'before-after' ? 'before' : 'stake', g.structure === 'before-after' ? 'Before' : 'Stake', g.structure === 'before-after' ? (brief.before ?? card(brief, 'stake')) : card(brief, 'stake'), stake));
  keptBeats.forEach((x, i) => {
    const isList = g.structure === 'list-3' && i < 3;
    out.push(mk(isList ? 'list' : 'body', isList ? `#${i + 1}` : `Beat ${i + 1}`, isList && brief.list?.[i] ? brief.list[i] : (x.b.onScreen ?? x.b.text), x.line, isList ? i + 1 : undefined));
  });
  if (payoff) out.push(mk(g.structure === 'before-after' ? 'after' : 'payoff', g.structure === 'before-after' ? 'After' : g.structure === 'loop-story' ? 'Loop payoff' : 'Payoff', g.structure === 'before-after' ? (brief.after ?? card(brief, 'payoff')) : card(brief, 'payoff'), payoff, undefined, true));
  if (cta) out.push(mk('cta', 'CTA', card(brief, 'cta'), cta));
  return out;
}

/** Pick media for the segments: motion-heavy clips first for the hook, tagged media preferred. */
function rankMedia(media: MediaItem[], brief: Brief): MediaItem[] {
  const tags = new Set(brief.mediaTags ?? []);
  return [...media].sort((a, b) => {
    const ta = (a.tags ?? []).some((t) => tags.has(t)) ? 1 : 0;
    const tb = (b.tags ?? []).some((t) => tags.has(t)) ? 1 : 0;
    const ma = a.matte ? 1 : 0, mb = b.matte ? 1 : 0; // a cut-out talking clip makes the best hook
    return tb - ta || mb - ma || (b.motion ?? 0.3) - (a.motion ?? 0.3);
  });
}

/** deterministic shuffle so a variant always renders the same */
function seeded(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507)), ((h >>> 0) % 10000) / 10000);
}

/** without a voice: spread the on-screen words over the first 70% of the segment */
function estimatedWords(text: string, duration: number) {
  const ws = text.split(/\s+/).filter(Boolean);
  const span = duration * 0.7;
  return ws.map((w, i) => ({ w, at: Math.round((i / ws.length) * span), end: Math.round(((i + 1) / ws.length) * span) }));
}

export function buildTimeline(variantId: string, brief: Brief, g: Genome, media: MediaItem[]): ReelProps {
  if (!media.length) throw new Error('No media ingested. Run `npm run engine -- ingest` first.');
  const voiced = Boolean(brief.voice?.lines.length);
  const drafts = voiced ? voiceStoryboard(brief, g) : storyboard(brief, g);
  const minTotal = drafts.reduce((s, x) => s + x.minSec, 0);
  const total = voiced ? minTotal : Math.max(g.length, minTotal);
  const spare = total - minTotal;
  const wsum = drafts.reduce((s, x) => s + x.weight, 0) || 1;

  // media pool: only a small, varied slice of the library per variant
  const ranked = rankMedia(media, brief);
  const rand = seeded(variantId);
  const hero = ranked[0];
  const pool = ranked.slice(1, 61).sort(() => rand() - 0.5);
  let cursor = 0;
  const take = () => (pool.length ? pool[cursor++ % pool.length] : hero);

  const cutEvery = Math.round(CUT[g.pace] * FPS);
  let from = 0;
  const segments: Segment[] = drafts.map((x) => {
    const sec = x.minSec + (spare * x.weight) / wsum;
    const duration = Math.max(6, Math.round(sec * FPS));
    const cuts = Math.max(1, Math.ceil(duration / cutEvery));
    const ids = x.role === 'hook' || x.role === 'open' ? [hero.id, ...Array.from({ length: cuts - 1 }, () => take().id)] : Array.from({ length: cuts }, () => take().id);
    const seg: Segment = { role: x.role, label: x.label, text: x.text, from, duration, media: ids, cutEvery, index: x.index };
    if (x.line && brief.voice) {
      seg.voice = { from: x.line.start, to: x.line.end };
      seg.words = brief.voice.words
        .filter((w) => w.line === x.line!.key)
        .map((w) => ({ w: w.w, at: Math.max(0, Math.round((w.start - x.line!.start) * FPS)), end: Math.round((w.end - x.line!.start) * FPS) }));
      if (x.hero) seg.hero = heroWord(x.line.text, x.text);
    } else if (x.role !== 'open') {
      seg.words = estimatedWords(x.text, duration);
      if (x.role === 'hook' || x.role === 'payoff' || x.role === 'after') seg.hero = heroWord(x.text);
    }
    from += duration;
    return seg;
  });

  const used = new Set(segments.flatMap((sg) => sg.media));
  return {
    variantId,
    genome: g,
    segments,
    media: media.filter((m) => used.has(m.id)),
    durationInFrames: from,
    loopToStart: g.structure === 'loop-story',
    voiceFile: voiced ? brief.voice!.file : undefined,
  };
}
