import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { Brief, DB, MediaItem, MetricSnapshot, Variant } from '../shared/types';
import { buildTimeline } from '../shared/timeline';
import { agent, dbChanged } from './bus';
import { OUT_DIR, PUBLIC_DIR, ROOT, id, save } from './store';
import { describe, geneStats, planBatch } from './bandit';
import { analyze } from './analysis';
import * as ig from './ig/graph';

// ───────────────────────────── Scout ─────────────────────────────
const IMAGE = /\.(jpe?g|png|webp|heic|heif)$/i;
const VIDEO = /\.(mp4|mov|m4v|webm)$/i;

function probe(file: string) {
  const out = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:stream_tags=rotate:format=duration:format_tags=creation_time', '-of', 'json', file]).toString();
  const j = JSON.parse(out);
  const s = j.streams?.[0] ?? {};
  const rot = Math.abs(Number(s.tags?.rotate ?? 0));
  const [w, h] = rot === 90 || rot === 270 ? [s.height, s.width] : [s.width, s.height];
  return { width: w, height: h, duration: Number(j.format?.duration) || undefined, takenAt: j.format?.tags?.creation_time };
}

/** share of sampled frames that differ visibly from the previous one */
function motion(file: string) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-t', '15', '-i', file, '-vf', "scale=160:-2,fps=6,select='gt(scene,0.03)',metadata=print", '-an', '-f', 'null', '-'], { encoding: 'utf8' });
  const hits = (r.stderr.match(/lavfi\.scene_score/g) ?? []).length;
  const d = Math.min(15, probe(file).duration ?? 15);
  return Math.min(1, hits / Math.max(1, d * 6) * 2.5);
}

/** upright jpg, max 1440x2560: ImageMagick, then macOS sips, then pillow-heif (newer iPhone HEIC) */
function toJpg(src: string, out: string) {
  const tries: [string, string[]][] = [
    ['convert', [src, '-auto-orient', '-resize', '1440x2560>', '-quality', '90', out]],
    ['sips', ['-s', 'format', 'jpeg', '-Z', '2560', src, '--out', out]],
    [process.env.REEL_PYTHON ?? 'python3', [path.join(ROOT, 'scripts', 'heic2jpg.py'), src, out]],
  ];
  const errors: string[] = [];
  for (const [cmd, args] of tries) {
    try {
      execFileSync(cmd, args, { stdio: 'pipe' });
      if (fs.existsSync(out) && fs.statSync(out).size > 0) return;
    } catch (e) {
      errors.push(`${cmd}: ${(e as Error).message.split('\n')[0]}`);
    }
  }
  throw new Error(`could not convert (${errors.join(' | ')}). For HEIC: pip install pillow-heif`);
}

export async function scout(db: DB, dir = path.join(ROOT, 'media', 'inbox')) {
  const a = agent('scout');
  a.start(`Scanning ${path.relative(ROOT, dir) || dir}`);
  const dest = path.join(PUBLIC_DIR, 'media');
  fs.mkdirSync(dest, { recursive: true });
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const files = fs.existsSync(dir) ? walk(dir).filter((f) => IMAGE.test(f) || VIDEO.test(f)) : [];
  const known = new Set(db.media.map((m) => m.tags?.find((t) => t.startsWith('file:'))));
  const todo = files.filter((f) => !known.has(`file:${path.relative(dir, f)}`));
  a.log(`${files.length} files found, ${todo.length} new`);

  for (const [i, f] of todo.entries()) {
    a.progress(i / Math.max(1, todo.length), `Probing ${path.basename(f)}`);
    const mid = id('m');
    const rel = path.relative(dir, f);
    const folderTags = path.dirname(rel).split(path.sep).filter((x) => x && x !== '.').map((x) => x.toLowerCase());
    try {
      let item: MediaItem;
      if (IMAGE.test(f)) {
        const out = path.join(dest, `${mid}.jpg`);
        // normalise everything (incl. iPhone HEIC) to an upright jpg, max 2160px tall
        toJpg(f, out);
        const p = probe(out);
        item = { id: mid, src: `media/${mid}.jpg`, kind: 'image', width: p.width, height: p.height, tags: [] };
      } else {
        const out = path.join(dest, `${mid}.mp4`);
        // H.264 proxy, portrait-friendly, no audio (music is added in-app so trending audio stays available)
        execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', f, '-t', '60', '-vf', "scale='if(gt(iw,ih),-2,1080)':'if(gt(iw,ih),1080,-2)'", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-an', out]);
        const p = probe(out);
        item = { id: mid, src: `media/${mid}.mp4`, kind: 'video', width: p.width, height: p.height, duration: p.duration, motion: motion(out), takenAt: probe(f).takenAt, tags: [] };
      }
      item.tags = [`file:${rel}`, item.width > item.height ? 'landscape' : 'portrait', item.kind, ...folderTags];
      if ((item.motion ?? 0) > 0.5) item.tags.push('high-motion');
      db.media.push(item);
      a.log(`${item.kind} ${path.basename(f)} ${item.width}x${item.height}${item.duration ? ` ${item.duration.toFixed(1)}s motion ${(item.motion ?? 0).toFixed(2)}` : ''}`);
    } catch (e) {
      a.log(`skipped ${path.basename(f)}: ${(e as Error).message.split('\n')[0]}`, 'warn');
    }
  }
  save(db);
  dbChanged();
  a.handoff('strategist', `${db.media.length} media ready`);
  a.done(`${db.media.length} media in library`);
}

// ───────────────────────────── Writer ─────────────────────────────
export function skillDir(name: string) {
  const local = path.join(ROOT, '.claude', 'skills', name);
  return fs.existsSync(local) ? local : path.join(os.homedir(), '.claude', 'skills', name);
}

function py(script: string, args: string[], input: string) {
  const tmp = path.join(os.tmpdir(), `reel-${process.pid}-${Math.random().toString(36).slice(2)}.txt`);
  fs.writeFileSync(tmp, input);
  try {
    return JSON.parse(execFileSync('python3', ['-I', script, ...args, '--json', tmp]).toString());
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** Scores every hook with ig-reel's hookscore.py and times the body with beats.py. */
export function writer(db: DB, brief: Brief) {
  const a = agent('writer');
  a.start(`Scoring hooks for “${brief.idea.slice(0, 40)}”`);
  const dir = skillDir('ig-reel');
  try {
    const res = py(path.join(dir, 'hookscore.py'), [], brief.hooks.map((h) => h.spoken).join('\n')) as { hook: string; score: number; verdict: string; flags: string[] }[];
    for (const h of brief.hooks) {
      const r = res.find((x) => x.hook === h.spoken);
      if (r) {
        h.score = r.score;
        a.log(`hook ${r.score.toFixed(0)} ${r.verdict}: “${h.spoken}”${r.flags.length ? ` ⚠ ${r.flags[0]}` : ''}`, r.score < 50 ? 'warn' : 'info');
      }
    }
    const script = [brief.hooks[0].spoken, brief.stake, ...brief.beats.map((b) => b.text), brief.payoff, brief.cta].filter(Boolean).join('\n');
    const beats = py(path.join(dir, 'beats.py'), ['--target', '15'], script) as { total_seconds: number; beats: { flags: string[] }[] };
    a.log(`spoken script ≈ ${beats.total_seconds.toFixed(1)}s, ${beats.beats.filter((b) => b.flags.length).length} beat flag(s)`);
  } catch (e) {
    a.log(`ig-reel tools unavailable (${(e as Error).message.split('\n')[0]}); hooks left unscored`, 'warn');
  }
  if (brief.hooks.every((h) => (h.score ?? 0) < 50) && brief.hooks.some((h) => h.score)) a.log('No hook scores over 50. Rewrite with /ig-reel before spending a trial on it.', 'warn');
  save(db);
  a.handoff('strategist', 'hooks scored');
  a.done(`${brief.hooks.length} hooks scored`);
}

// ─────────────────────────── Strategist + Editor ───────────────────────────
export function strategize(db: DB, brief: Brief, n: number): Variant[] {
  const s = agent('strategist');
  s.start(`Planning ${n} variants`);
  const plans = planBatch(db, brief, n);
  const gen = db.generation + (db.variants.some((v) => v.generation === db.generation) ? 1 : 0);
  for (const p of plans) s.log(`${describe(p)}: ${p.rationale}`);
  s.handoff('editor', `${plans.length} genomes`);
  s.done(`Generation ${gen}: ${plans.length} variants`);

  const e = agent('editor');
  e.start('Building storyboards');
  const made: Variant[] = [];
  plans.forEach((p, i) => {
    const vid = id('v');
    const props = buildTimeline(vid, brief, p.genome, db.media);
    const v: Variant = { id: vid, briefId: brief.id, generation: gen, genome: p.genome, parentIds: p.parents, props, status: 'planned', createdAt: new Date().toISOString(), rationale: p.rationale };
    db.variants.push(v);
    made.push(v);
    e.progress((i + 1) / plans.length, `${vid}: ${props.segments.length} segments, ${(props.durationInFrames / 30).toFixed(1)}s`);
    e.log(`${vid} → ${props.segments.map((x) => x.label).join(' › ')}`);
  });
  db.generation = gen;
  save(db);
  dbChanged();
  e.handoff('renderer', `${made.length} storyboards`);
  e.done(`${made.length} storyboards`);
  return made;
}

// ───────────────────────────── Renderer ─────────────────────────────
export async function render(db: DB, variants: Variant[]) {
  const a = agent('renderer');
  if (!variants.length) return a.done('nothing to render');
  a.start('Bundling Remotion project');
  const { bundle } = await import('@remotion/bundler');
  const { renderMedia, selectComposition } = await import('@remotion/renderer');
  const serveUrl = await bundle({ entryPoint: path.join(ROOT, 'remotion', 'index.ts'), publicDir: PUBLIC_DIR });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  // REMOTION_CHROME lets you use an installed Chrome when Remotion can't download its own
  const browserExecutable = process.env.REMOTION_CHROME ?? (fs.existsSync('/opt/pw-browsers/chromium_headless_shell') ? '/opt/pw-browsers/chromium_headless_shell' : undefined);
  for (const [i, v] of variants.entries()) {
    v.status = 'rendering';
    dbChanged();
    const out = path.join(OUT_DIR, `${v.id}.mp4`);
    try {
      const inputProps = v.props as unknown as Record<string, unknown>;
      const composition = await selectComposition({ serveUrl, id: 'Reel', inputProps, browserExecutable });
      await renderMedia({
        composition,
        serveUrl,
        codec: 'h264',
        outputLocation: out,
        inputProps,
        browserExecutable,
        crf: 20,
        onProgress: ({ progress }) => a.progress((i + progress) / variants.length, `${v.id} ${Math.round(progress * 100)}%`),
      });
      v.file = path.relative(ROOT, out);
      v.status = 'rendered';
      a.log(`${v.id} rendered → ${v.file}`);
    } catch (e) {
      v.status = 'failed';
      v.error = (e as Error).message;
      a.log(`${v.id} failed: ${v.error}`, 'error');
    }
    save(db);
    dbChanged();
  }
  a.handoff('publisher', `${variants.filter((v) => v.status === 'rendered').length} files`);
  a.done(`${variants.length} rendered`);
}

// ───────────────────────────── Publisher ─────────────────────────────
export async function publish(db: DB, variants: Variant[], approved: boolean) {
  const a = agent('publisher');
  const ready = variants.filter((v) => v.status === 'rendered' && v.file);
  if (!ready.length) return a.done('nothing to publish');
  if (!ig.configured()) {
    // manual mode: you post from the Instagram app, the engine keeps score
    a.waiting(`${ready.length} reels ready to post by hand`);
    a.log('Manual mode: download each reel, post it from the Instagram app with the Trial toggle on, then press "Mark as posted" on it.', 'warn');
    return;
  }
  if (!approved) {
    a.waiting(`${ready.length} reels waiting for your approval`);
    a.log('Nothing is posted without approval. Run `publish --approve` or press Approve in the dashboard.', 'warn');
    return;
  }
  a.start(`Posting ${ready.length} trial reels`);
  for (const [i, v] of ready.entries()) {
    const brief = db.briefs.find((b) => b.id === v.briefId)!;
    v.status = 'publishing';
    dbChanged();
    try {
      const r = await ig.publishTrialReel(path.join(ROOT, v.file!), brief.caption, (m) => a.log(`${v.id}: ${m}`));
      Object.assign(v, { status: 'live', igContainerId: r.containerId, igMediaId: r.mediaId, permalink: r.permalink, postedAt: new Date().toISOString() });
      a.log(`${v.id} live as trial → ${r.permalink ?? r.mediaId}`);
    } catch (e) {
      v.status = 'failed';
      v.error = (e as Error).message;
      a.log(`${v.id}: ${v.error}`, 'error');
    }
    a.progress((i + 1) / ready.length);
    save(db);
    dbChanged();
  }
  a.handoff('analyst', 'trial reels live');
  a.done(`${ready.filter((v) => v.status === 'live').length} live`);
}

// ───────────────────────────── Analyst ─────────────────────────────
export async function sync(db: DB) {
  const a = agent('analyst');
  if (!ig.configured()) {
    a.log('Manual mode: open each trial reel in the Instagram app → View insights, and enter the numbers on the reel in the dashboard.', 'warn');
    analyzeAll(db);
    return;
  }
  a.start('Pulling insights');
  const acct = await ig.me();
  db.account.username = acct.username;
  db.account.followers = acct.followers_count;
  const live = db.variants.filter((v) => v.igMediaId);
  for (const [i, v] of live.entries()) {
    a.progress(i / Math.max(1, live.length), `insights ${v.id}`);
    const snap = await ig.reelInsights(v.igMediaId!);
    (db.metrics[v.id] ??= []).push(snap);
    a.log(`${v.id}: ${snap.views ?? 0} views, ${snap.reach ?? 0} reach, avg watch ${((snap.ig_reels_avg_watch_time ?? 0) / 1000).toFixed(1)}s`);
  }
  // your past reels: the baseline every trial is compared with
  const recent = await ig.recentMedia(30);
  for (const m of recent.filter((x) => x.media_product_type === 'REELS').slice(0, 15)) {
    try {
      m.insights = await ig.reelInsights(m.id);
    } catch {
      /* old media may refuse insights */
    }
  }
  db.account.media = recent;
  db.account.syncedAt = new Date().toISOString();
  save(db);
  dbChanged();
  analyzeAll(db);
}

// ───────────────────────────── Manual mode ─────────────────────────────
/** You posted this variant yourself from the Instagram app. */
export function markPosted(db: DB, id: string, link?: string) {
  const v = db.variants.find((x) => x.id === id);
  if (!v) throw new Error(`no variant ${id}`);
  if (!v.file) throw new Error(`${id} has no rendered file yet`);
  if (link && !/^https:\/\/(www\.)?instagram\.com\//.test(link)) throw new Error('link must be an instagram.com URL');
  Object.assign(v, { status: 'live', manual: true, postedAt: v.postedAt ?? new Date().toISOString(), permalink: link || v.permalink });
  agent('publisher').log(`${id} posted by hand${link ? ` → ${link}` : ''}`);
  save(db);
  dbChanged();
  return v;
}

const NUM = ['views', 'reach', 'likes', 'comments', 'shares', 'saved'] as const;
/** Numbers typed in from the app's insights screen. avgWatchSec in seconds, skipRate in % (0–100). */
export function recordMetrics(db: DB, id: string, input: Partial<Record<(typeof NUM)[number], number>> & { avgWatchSec?: number; skipRate?: number }) {
  const v = db.variants.find((x) => x.id === id);
  if (!v) throw new Error(`no variant ${id}`);
  const snap: MetricSnapshot = { at: new Date().toISOString(), source: 'manual' };
  for (const k of NUM) {
    const x = input[k];
    if (x === undefined || x === null || (x as unknown) === '') continue;
    if (!Number.isFinite(+x) || +x < 0) throw new Error(`${k} must be a number ≥ 0`);
    snap[k] = Math.round(+x);
  }
  if (input.avgWatchSec !== undefined && (input.avgWatchSec as unknown) !== '') {
    if (!Number.isFinite(+input.avgWatchSec) || +input.avgWatchSec < 0) throw new Error('avg watch time must be seconds ≥ 0');
    snap.ig_reels_avg_watch_time = Math.round(+input.avgWatchSec * 1000);
  }
  if (input.skipRate !== undefined && (input.skipRate as unknown) !== '') {
    const s = +input.skipRate;
    if (!Number.isFinite(s) || s < 0 || s > 100) throw new Error('skip rate is a % between 0 and 100');
    snap.skip_rate = s / 100;
  }
  if (!snap.views && !snap.reach) throw new Error('enter at least views (or reach)');
  snap.total_interactions = (snap.likes ?? 0) + (snap.comments ?? 0) + (snap.shares ?? 0) + (snap.saved ?? 0);
  if (v.status !== 'live') Object.assign(v, { status: 'live', manual: true, postedAt: v.postedAt ?? snap.at });
  (db.metrics[id] ??= []).push(snap);
  agent('analyst').log(`${id}: ${snap.views ?? 0} views, avg watch ${((snap.ig_reels_avg_watch_time ?? 0) / 1000).toFixed(1)}s${snap.skip_rate !== undefined ? `, skip ${Math.round(snap.skip_rate * 100)}%` : ''} (entered by hand)`);
  save(db);
  analyzeAll(db);
  return snap;
}

export function analyzeAll(db: DB) {
  const a = agent('analyst');
  a.start('Reading performance');
  let n = 0;
  for (const v of db.variants) {
    const r = analyze(db, v);
    if (!r) continue;
    db.analyses[v.id] = r;
    n++;
    const top = r.findings[0];
    a.log(`${v.id} score ${r.score >= 0 ? '+' : ''}${r.score.toFixed(2)}${top ? ` · ${top.kind === 'win' ? '▲' : '▼'} ${top.title}` : ''}`);
  }
  save(db);
  dbChanged();
  a.handoff('optimizer', `${n} analyses`);
  a.done(`${n} reels analysed`);
}

// ───────────────────────────── Optimizer ─────────────────────────────
export function optimize(db: DB) {
  const a = agent('optimizer');
  a.start('Updating gene scores');
  const stats = geneStats(db).filter((s) => s.n > 0).sort((x, y) => y.mean - x.mean);
  for (const s of stats.slice(0, 4)) a.log(`▲ ${s.gene}=${s.value}: ${s.mean >= 0 ? '+' : ''}${s.mean.toFixed(2)} over ${s.n} reels`);
  for (const s of stats.slice(-3).reverse()) a.log(`▼ ${s.gene}=${s.value}: ${s.mean.toFixed(2)} over ${s.n} reels`);
  a.handoff('strategist', 'posteriors updated');
  a.done(stats.length ? `Best gene: ${stats[0].gene}=${stats[0].value}` : 'no data yet');
}
