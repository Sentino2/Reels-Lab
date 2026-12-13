// Turns (brief, genome, media) into a timed list of segments.
// Each structure is a different storyboard over the same idea, so trial
// variants differ in shape rather than just in color.

import { Brief, FPS, Genome, MediaItem, ReelProps, Segment, SegmentRole } from './types';

const CUT: Record<Genome['pace'], number> = { slow: 2.6, medium: 1.6, fast: 0.8 };

/** ~165 wpm speaking rate, same constant beats.py uses; min time to read a card. */
const readSec = (text: string) => Math.max(1.1, (text.split(/\s+/).filter(Boolean).length / 165) * 60 * 0.85);

type Draft = { role: SegmentRole; label: string; text: string; weight: number; minSec: number; index?: number };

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
  if (g.open === 'mid-action') out.push({ ...d('open', 'Cold open', brief.payoff, 0.4), minSec: 0.8 });

  switch (g.structure) {
    case 'hook-stake-payoff':
      out.push(d('hook', 'Hook', hook.onScreen, 1));
      if (brief.stake) out.push(d('stake', 'Stake', brief.stake));
      out.push(...body);
      out.push(d('payoff', 'Payoff', brief.payoff, 1.2), d('cta', 'CTA', brief.cta, 0.8));
      break;
    case 'fast-cut':
      out.push(d('hook', 'Hook', hook.onScreen, 0.8));
      out.push(...body.map((b) => ({ ...b, weight: 0.7 })));
      out.push(d('payoff', 'Payoff', brief.payoff, 1), d('cta', 'CTA', brief.cta, 0.6));
      break;
    case 'list-3':
      out.push(d('hook', 'Hook', hook.onScreen, 1));
      list.forEach((item, i) => out.push(d('list', `#${i + 1}`, item, 1.1, i + 1)));
      out.push(d('cta', 'CTA', brief.cta, 0.8));
      break;
    case 'before-after':
      out.push(d('hook', 'Hook', hook.onScreen, 1));
      out.push(d('before', 'Before', brief.before ?? brief.stake ?? brief.beats[0]?.text ?? '', 1.2));
      out.push(d('after', 'After', brief.after ?? brief.payoff, 1.4));
      out.push(d('cta', 'CTA', brief.cta, 0.8));
      break;
    case 'loop-story':
      out.push(d('hook', 'Hook', hook.onScreen, 1));
      out.push(...body);
      // last line echoes the hook so the replay lands clean
      out.push(d('payoff', 'Loop payoff', `${brief.payoff}`, 1.2));
      break;
  }
  return out;
}

/** Pick media for the segments: motion-heavy clips first for the hook, tagged media preferred. */
function rankMedia(media: MediaItem[], brief: Brief): MediaItem[] {
  const tags = new Set(brief.mediaTags ?? []);
  return [...media].sort((a, b) => {
    const ta = (a.tags ?? []).some((t) => tags.has(t)) ? 1 : 0;
    const tb = (b.tags ?? []).some((t) => tags.has(t)) ? 1 : 0;
    return tb - ta || (b.motion ?? 0.3) - (a.motion ?? 0.3);
  });
}

/** deterministic shuffle so a variant always renders the same */
function seeded(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507)), ((h >>> 0) % 10000) / 10000);
}

export function buildTimeline(variantId: string, brief: Brief, g: Genome, media: MediaItem[]): ReelProps {
  if (!media.length) throw new Error('No media ingested. Run `npm run engine -- ingest` first.');
  const drafts = storyboard(brief, g);
  const target = g.length;
  const minTotal = drafts.reduce((s, x) => s + x.minSec, 0);
  const total = Math.max(target, minTotal);
  const spare = total - minTotal;
  const wsum = drafts.reduce((s, x) => s + x.weight, 0);

  const ranked = rankMedia(media, brief);
  const rand = seeded(variantId);
  const pool = [...ranked.slice(1)].sort(() => rand() - 0.5);
  const hero = ranked[0];
  let cursor = 0;
  const take = () => pool.length ? pool[cursor++ % pool.length] : hero;

  const cutEvery = Math.round(CUT[g.pace] * FPS);
  let from = 0;
  const segments: Segment[] = drafts.map((x) => {
    const sec = x.minSec + (spare * x.weight) / wsum;
    const duration = Math.round(sec * FPS);
    const cuts = Math.max(1, Math.ceil(duration / cutEvery));
    const ids = x.role === 'hook' || x.role === 'open' ? [hero.id, ...Array.from({ length: cuts - 1 }, () => take().id)] : Array.from({ length: cuts }, () => take().id);
    const seg: Segment = { role: x.role, label: x.label, text: x.text, from, duration, media: ids, cutEvery, index: x.index };
    from += duration;
    return seg;
  });

  return {
    variantId,
    genome: g,
    segments,
    media,
    durationInFrames: from,
    loopToStart: g.structure === 'loop-story',
  };
}
