// Voice Studio: takes recorded in the browser → studio/process.py → a clean,
// word-timed voiceover attached to the brief. Also the cut-out for
// words-behind-the-head captions.

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DB } from '../shared/types';
import { scriptLines } from '../shared/script';
import { agent, dbChanged } from './bus';
import { PUBLIC_DIR, ROOT, save } from './store';

export const TAKES_DIR = path.join(ROOT, 'studio', 'takes');
const PY = () => process.env.REEL_PYTHON ?? 'python3';
const safe = (s: string) => s.replace(/[^\w.-]/g, '');

export function takesFor(briefId: string) {
  const dir = path.join(TAKES_DIR, safe(briefId));
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => /^take-.*\.(webm|wav|ogg|m4a|mp4)$/.test(f))
    .sort()
    .reverse()
    .map((f) => ({ name: f, bytes: fs.statSync(path.join(dir, f)).size, at: fs.statSync(path.join(dir, f)).mtime.toISOString() }));
}

export function saveTake(briefId: string, body: Buffer, mime: string) {
  const dir = path.join(TAKES_DIR, safe(briefId));
  fs.mkdirSync(dir, { recursive: true });
  const ext = mime.includes('wav') ? 'wav' : mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
  let name = `take-${stamp}.${ext}`;
  for (let i = 2; fs.existsSync(path.join(dir, name)); i++) name = `take-${stamp}-${i}.${ext}`; // never overwrite a take
  fs.writeFileSync(path.join(dir, name), body);
  return name;
}

function run(cmd: string, args: string[], onErr: (line: string) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: ROOT });
    let out = '';
    let errTail = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => {
      for (const line of String(d).split('\n').filter(Boolean)) {
        errTail = line;
        if (!/Warning|warn\(|^\s*\d+%\|/.test(line)) onErr(line.slice(0, 160));
      }
    });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`${path.basename(args[0] ?? cmd)} exited ${code}: ${errTail}`))));
  });
}

export type StudioReport = {
  ok: boolean;
  error?: string;
  raw_seconds: number;
  cut_seconds: number;
  removed_seconds: number;
  starts_snapped: number;
  lines: { key: string; missing: boolean; takes: number; match: number }[];
  fixed_words: { w: string; heard: string | null; line: string }[];
};

export async function processTake(db: DB, briefId: string, take: string) {
  const a = agent('writer');
  const brief = db.briefs.find((b) => b.id === briefId);
  if (!brief) throw new Error(`no brief ${briefId}`);
  const src = path.join(TAKES_DIR, safe(briefId), safe(take));
  if (!fs.existsSync(src)) throw new Error(`no take ${take}`);
  a.start(`Voice: cutting ${take}`);
  const outRel = path.join('voice', safe(briefId), safe(take).replace(/\.\w+$/, ''));
  const outDir = path.join(PUBLIC_DIR, outRel);
  fs.mkdirSync(outDir, { recursive: true });
  const script = path.join(outDir, 'script.json');
  fs.writeFileSync(script, JSON.stringify({ language: 'en', lines: scriptLines(brief).map(({ key, text }) => ({ key, text })) }, null, 1));
  const stdout = await run(PY(), ['-I', path.join(ROOT, 'studio', 'process.py'), '--take', src, '--script', script, '--out', outDir], (l) => a.log(`voice: ${l}`));
  const report = JSON.parse(stdout.trim().split('\n').at(-1)!) as StudioReport;
  if (!report.ok) {
    a.fail(report.error ?? 'processing failed');
    return report;
  }
  const voice = JSON.parse(fs.readFileSync(path.join(outDir, 'voice.json'), 'utf8'));
  brief.voice = { ...voice, file: `${outRel}/vo.wav`.split(path.sep).join('/'), take, createdAt: new Date().toISOString() };
  save(db);
  dbChanged();
  const missing = report.lines.filter((l) => l.missing).map((l) => l.key);
  a.log(`voice: ${report.raw_seconds}s → ${report.cut_seconds}s (${report.removed_seconds}s of silence and retakes cut), ${report.starts_snapped} word starts snapped to the waveform`);
  if (missing.length) a.log(`voice: not found in this take: ${missing.join(', ')}. Those lines will be skipped.`, 'warn');
  if (report.fixed_words.length) a.log(`voice: heard differently, script spelling kept: ${report.fixed_words.slice(0, 6).map((w) => `${w.heard ?? '∅'}→${w.w}`).join(', ')}`);
  a.handoff('editor', 'voice timings');
  a.done(`Voice ready: ${report.cut_seconds}s, ${report.lines.length - missing.length}/${report.lines.length} lines`);
  return report;
}

/** cut the person out of a talking clip, so the hero word can sit behind the head */
export async function cutout(db: DB, mediaId: string) {
  const a = agent('scout');
  const m = db.media.find((x) => x.id === mediaId);
  if (!m || m.kind !== 'video') throw new Error(`${mediaId} is not a video in the library`);
  a.start(`Cut-out of ${mediaId} (a few seconds a frame)`);
  const out = path.join(PUBLIC_DIR, 'media', `${m.id}-matte.webm`);
  const stdout = await run(PY(), ['-I', path.join(ROOT, 'studio', 'cutout.py'), '--in', path.join(PUBLIC_DIR, m.src), '--out', out], (l) => a.log(`cut-out: ${l}`));
  const r = JSON.parse(stdout.trim().split('\n').at(-1)!);
  m.matte = `media/${m.id}-matte.webm`;
  m.headTop = r.headTop ?? undefined;
  m.tags = [...new Set([...(m.tags ?? []), 'talking'])];
  save(db);
  dbChanged();
  a.done(`Cut-out ready (head top at ${Math.round((m.headTop ?? 0) * 100)}% of the frame)`);
  return m;
}
