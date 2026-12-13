import fs from 'node:fs';
import path from 'node:path';
import { DB } from '../shared/types';

export const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
export const PUBLIC_DIR = path.join(ROOT, 'remotion', 'public');
export const OUT_DIR = path.join(ROOT, 'out');

const fresh = (mode: DB['mode']): DB => ({
  mode,
  media: [],
  briefs: [],
  variants: [],
  metrics: {},
  analyses: {},
  account: { media: [] },
  generation: 0,
});

/** Live data and demo data never share a file, so simulated numbers can't leak into real decisions. */
export function dbPath(mode: DB['mode']) {
  return path.join(ROOT, 'data', mode === 'demo' ? 'demo.json' : 'db.json');
}

export function load(mode: DB['mode'] = 'live'): DB {
  const p = dbPath(mode);
  if (!fs.existsSync(p)) return fresh(mode);
  return { ...fresh(mode), ...JSON.parse(fs.readFileSync(p, 'utf8')) };
}

export function save(db: DB) {
  const p = dbPath(db.mode);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, p);
}

export const id = (prefix: string) => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
