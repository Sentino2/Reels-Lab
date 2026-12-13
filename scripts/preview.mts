// One-off render of a brief with a genome you pick, without touching the experiment:
//   npx tsx scripts/preview.mts <briefId> out/preview.mp4 '{"structure":"fast-cut","hook":0,"pace":"fast","textStyle":"kinetic","open":"motion-punch","length":15,"captions":"word-pop"}'
import fs from 'node:fs';
import path from 'node:path';
import { load, ROOT, PUBLIC_DIR } from '../engine/store';
import { buildTimeline } from '../shared/timeline';
import type { Genome } from '../shared/types';
const [briefId, out, genomeJson] = process.argv.slice(2);
const db = load('live');
const brief = db.briefs.find((b) => b.id === briefId)!;
const g: Genome = JSON.parse(genomeJson);
const props = buildTimeline('verify-' + Date.now(), brief, g, db.media);
console.log('segments', props.segments.map((s) => `${s.label}(${(s.duration / 30).toFixed(1)}s${s.hero ? ' hero=' + s.hero : ''})`).join(' '), 'total', (props.durationInFrames / 30).toFixed(1));
const { bundle } = await import('@remotion/bundler');
const { renderMedia, selectComposition } = await import('@remotion/renderer');
const serveUrl = await bundle({ entryPoint: path.join(ROOT, 'remotion', 'index.ts'), publicDir: PUBLIC_DIR });
const browserExecutable = process.env.REMOTION_CHROME ?? (fs.existsSync('/opt/pw-browsers/chromium_headless_shell') ? '/opt/pw-browsers/chromium_headless_shell' : undefined);
const inputProps = props as unknown as Record<string, unknown>;
const composition = await selectComposition({ serveUrl, id: 'Reel', inputProps, browserExecutable });
const range = process.env.FRAMES?.split('-').map(Number) as [number, number] | undefined; // e.g. FRAMES=300-460
await renderMedia({ composition, serveUrl, codec: 'h264', outputLocation: out, inputProps, browserExecutable, crf: 20, frameRange: range ?? null });
console.log('rendered', out);
