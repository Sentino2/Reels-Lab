// Learns measurable traits of your voice from your own captions (pulled via the
// Graph API) and writes them into the "Measured from your captions" block of
// voice.md. Judgement calls (positions, off-limits, who you talk to) stay yours.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AccountMedia } from '../shared/types';
import { ROOT } from './store';

export const VOICE_PATHS = [path.join(os.homedir(), '.claude', 'instagram', 'voice.md'), path.join(ROOT, 'voice', 'voice.md')];

const STOP = new Set('the a an and or but to of in on for with is are was were be been it this that i you my your me we our at as so if not no do just from by about what all can its it’s im i’m de la el en y que los las un una por con para es lo se del al mi tu su'.split(' '));

export function measure(media: AccountMedia[]) {
  const caps = media.map((m) => m.caption ?? '').filter((c) => c.trim());
  const text = caps.join('\n');
  const firstLines = caps.map((c) => c.split('\n')[0].trim()).filter(Boolean);
  const sentences = text.split(/[.!?\n]+/).map((s) => s.trim()).filter((s) => s.split(/\s+/).length > 2);
  const words = text.toLowerCase().replace(/https?:\S+|[#@]\S+/g, ' ').match(/[\p{L}’']+/gu) ?? [];
  const freq = new Map<string, number>();
  for (const w of words) if (!STOP.has(w) && w.length > 2) freq.set(w, (freq.get(w) ?? 0) + 1);
  const top = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([w]) => w);
  const emoji = text.match(/\p{Extended_Pictographic}/gu) ?? [];
  const hashtags = text.match(/#[\p{L}\d_]+/gu) ?? [];
  const es = words.filter((w) => ['que', 'de', 'la', 'el', 'y', 'en', 'los', 'para', 'con', 'por'].includes(w)).length;
  const en = words.filter((w) => ['the', 'and', 'you', 'to', 'of', 'is', 'that', 'for', 'with', 'this'].includes(w)).length;
  return {
    n: caps.length,
    language: es > en * 1.3 ? 'mostly Spanish' : en > es * 1.3 ? 'mostly English' : 'mixed Spanish/English',
    avgSentenceWords: sentences.length ? sentences.reduce((s, x) => s + x.split(/\s+/).length, 0) / sentences.length : 0,
    emojiPerCaption: caps.length ? emoji.length / caps.length : 0,
    topEmoji: [...new Set(emoji)].slice(0, 8),
    hashtagsPerCaption: caps.length ? hashtags.length / caps.length : 0,
    questionRate: caps.length ? caps.filter((c) => c.includes('?')).length / caps.length : 0,
    topWords: top,
    firstLines: firstLines.slice(0, 8),
  };
}

const START = '<!-- measured:start -->';
const END = '<!-- measured:end -->';

export function writeMeasured(m: ReturnType<typeof measure>) {
  const block = `${START}
## Measured from your captions (auto, ${new Date().toISOString().slice(0, 10)}, ${m.n} posts)

- **Language:** ${m.language}
- **Average sentence:** ${m.avgSentenceWords.toFixed(1)} words
- **Emoji per caption:** ${m.emojiPerCaption.toFixed(1)}${m.topEmoji.length ? ` (${m.topEmoji.join(' ')})` : ''}
- **Hashtags per caption:** ${m.hashtagsPerCaption.toFixed(1)}
- **Captions that ask a question:** ${Math.round(m.questionRate * 100)}%
- **Words you use most:** ${m.topWords.join(', ')}
- **How you open (first lines):**
${m.firstLines.map((l) => `  - ${l}`).join('\n')}
${END}`;
  for (const p of VOICE_PATHS) {
    if (!fs.existsSync(p)) continue;
    const cur = fs.readFileSync(p, 'utf8');
    const next = cur.includes(START) ? cur.replace(new RegExp(`${START}[\\s\\S]*?${END}`), block) : `${cur.trimEnd()}\n\n${block}\n`;
    fs.writeFileSync(p, next);
  }
}
