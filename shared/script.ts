import { Brief } from './types';

/** The lines read in the Voice Studio, in order. Every hook option is recorded once, so any variant can use any hook. */
export function scriptLines(b: Brief): { key: string; text: string; note: string; onScreen: string }[] {
  const out = b.hooks.map((h, i) => ({ key: `hook${i}`, text: h.spoken, note: `Hook ${i + 1} · ${h.formula}`, onScreen: h.onScreen }));
  if (b.stake) out.push({ key: 'stake', text: b.stake, note: 'Stake', onScreen: b.stake });
  b.beats.forEach((x, i) => out.push({ key: `beat${i}`, text: x.text, note: `Beat ${i + 1}`, onScreen: x.onScreen ?? x.text }));
  out.push({ key: 'payoff', text: b.payoff, note: 'Payoff', onScreen: b.payoff });
  out.push({ key: 'cta', text: b.cta, note: 'CTA', onScreen: b.cta });
  return out;
}

const STOP = new Set('the a an and or but to of in on for with is are was were be been it this that i you my your me we our at as so if not no do just from by about what all can its im i’m i\'m then now one'.split(' '));

/**
 * The word that carries a line: a number; else a word that is also on the
 * on-screen card (the card already distils the line); else a proper noun;
 * else the longest meaningful word. Mark one yourself with *word* in the script.
 */
export function heroWord(text: string, onScreen?: string): string | undefined {
  const raw = text.split(/\s+/);
  const marked = raw.find((w) => /^\*.+\*[^\p{L}\p{N}]*$/u.test(w));
  const clean = (w: string) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}/]+$/gu, '');
  if (marked) return clean(marked);
  const words = raw.map(clean).filter(Boolean);
  const num = words.find((w) => /\d/.test(w));
  if (num) return num;
  const meaningful = (w: string) => !STOP.has(w.toLowerCase()) && w.length >= 4;
  const card = new Set((onScreen && onScreen !== text ? onScreen : '').split(/\s+/).map((w) => clean(w).toLowerCase()));
  const onCard = words.filter((w) => meaningful(w) && card.has(w.toLowerCase()));
  if (onCard.length) return onCard.sort((a, b) => b.length - a.length)[0];
  const proper = words.filter((w, i) => i > 0 && /^\p{Lu}/u.test(w) && meaningful(w) && w !== 'I');
  if (proper.length) return proper.sort((a, b) => b.length - a.length)[0];
  return words.filter(meaningful).sort((a, b) => b.length - a.length)[0];
}
