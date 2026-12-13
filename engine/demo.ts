// DEMO MODE. Everything here is simulated, kept in data/demo.json and badged as
// such in the dashboard. It exists so you can watch the loop work before your
// Instagram account is connected. It never touches data/db.json.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DB, FPS, MetricSnapshot, Variant } from '../shared/types';
import { ROOT } from './store';

/** Hidden "truth" the simulator uses; the optimizer has to discover it. */
const TRUTH: Record<string, number> = {
  'structure:loop-story': 0.35, 'structure:list-3': 0.2, 'structure:fast-cut': 0.1, 'structure:hook-stake-payoff': 0, 'structure:before-after': -0.15,
  'pace:fast': 0.15, 'pace:medium': 0.05, 'pace:slow': -0.25,
  'open:motion-punch': 0.2, 'open:mid-action': 0.1, 'open:text-card': -0.2,
  'textStyle:kinetic': 0.1, 'textStyle:bold-center': 0.05, 'textStyle:subtitle': -0.05,
  'length:8': 0.05, 'length:15': 0.1, 'length:25': -0.2,
  'hook:0': 0, 'hook:1': 0.25, 'hook:2': -0.1,
  'captions:word-pop': 0.2, 'captions:standard': 0,
};

const randn = () => Math.sqrt(-2 * Math.log(Math.random() || 1e-9)) * Math.cos(2 * Math.PI * Math.random());

export function simulate(v: Variant): MetricSnapshot {
  const q = Object.entries(v.genome).reduce((s, [k, val]) => s + (TRUTH[`${k}:${val}`] ?? 0), 0) + randn() * 0.15;
  const dur = v.props.durationInFrames / FPS;
  const reach = Math.round(900 * Math.exp(q * 1.6 + randn() * 0.25));
  const completion = Math.max(0.15, Math.min(1.6, 0.55 + q * 0.6 + randn() * 0.05));
  const r = (base: number) => Math.max(0, Math.round(reach * base * Math.exp(q * 1.2 + randn() * 0.2)));
  return {
    at: new Date().toISOString(),
    reach,
    views: Math.round(reach * (1.1 + Math.max(0, completion - 0.8))),
    likes: r(0.045),
    comments: r(0.004),
    shares: r(0.008),
    saved: r(0.006),
    ig_reels_avg_watch_time: Math.round(completion * dur * 1000),
  };
}

/** Synthetic footage so the demo can render without your gallery. */
export function makeDemoMedia() {
  const dir = path.join(ROOT, 'media', 'demo');
  fs.mkdirSync(dir, { recursive: true });
  const srcs = [
    ['clip-a.mp4', 'mandelbrot=s=1080x1920:rate=30'],
    ['clip-b.mp4', 'life=s=540x960:mold=10:r=30:ratio=0.1:death_color=#1b64be:life_color=#84b9f3,scale=1080:1920:flags=neighbor'],
    ['clip-c.mp4', 'gradients=s=1080x1920:c0=#0e3d7e:c1=#f47230:x0=0:y0=0:x1=1080:y1=1920:speed=0.03:r=30'],
    ['clip-d.mp4', 'cellauto=s=540x960:rule=110:r=30,scale=1080:1920:flags=neighbor'],
  ];
  for (const [name, src] of srcs) {
    const out = path.join(dir, name);
    if (!fs.existsSync(out)) execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', src, '-t', '8', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', out]);
  }
  const still = path.join(dir, 'still-a.jpg');
  if (!fs.existsSync(still)) execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'gradients=s=1080x1920:c0=#6a4ce2:c1=#00b894:n=2', '-frames:v', '1', still]);
  return dir;
}

export const isDemo = (db: DB) => db.mode === 'demo';
