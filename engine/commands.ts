import fs from 'node:fs';
import path from 'node:path';
import { Brief, DB } from '../shared/types';
import { load, save, ROOT } from './store';
import { agent, dbChanged } from './bus';
import { analyzeAll, markPosted, optimize, publish, recordMetrics, render, scout, strategize, sync, writer } from './agents';
import { makeDemoMedia, simulate } from './demo';
import { measure, writeMeasured } from './voice';
import * as ig from './ig/graph';
import { importShare } from './icloud';
import { cutout, processTake } from './studio';

export type Opts = { take?: string; media?: string; captions?: 'word-pop' | 'standard' | 'test'; links?: string[]; folder?: string; mode?: DB['mode']; brief?: string; n?: number; approve?: boolean; dir?: string; file?: string; rounds?: number; render?: boolean; ids?: string[]; id?: string; link?: string; metrics?: Parameters<typeof recordMetrics>[2] };

const pickBrief = (db: DB, idArg?: string): Brief => {
  const b = idArg ? db.briefs.find((x) => x.id === idArg) : db.briefs.at(-1);
  if (!b) throw new Error(idArg ? `No brief "${idArg}". Add one with: brief briefs/<file>.json` : 'No briefs yet. Write one with /ig-reel, then: brief briefs/<file>.json');
  return b;
};

export function addBrief(db: DB, file: string) {
  const b = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')) as Brief;
  if (!b.id || !b.hooks?.length || !b.beats?.length || !b.payoff || !b.cta) throw new Error('Brief needs id, hooks[], beats[], payoff, cta (see briefs/example.json)');
  b.createdAt ??= new Date().toISOString();
  db.briefs = [...db.briefs.filter((x) => x.id !== b.id), b];
  save(db);
  dbChanged();
  return b;
}

export async function run(cmd: string, o: Opts = {}) {
  const db = load(o.mode ?? 'live');
  switch (cmd) {
    case 'ingest':
      return scout(db, o.dir);
    case 'icloud': {
      if (!o.links?.length) throw new Error('Usage: icloud <share.icloud.com/photos/… link> [more links] [--folder name]');
      for (const l of o.links) await importShare(l, o.links.length === 1 ? o.folder : undefined);
      return scout(load(db.mode));
    }
    case 'brief':
      return addBrief(db, o.file!);
    case 'generate': {
      const b = pickBrief(db, o.brief);
      writer(db, b);
      return strategize(db, b, o.n ?? 5);
    }
    case 'render':
      return render(db, db.variants.filter((v) => (o.ids?.length ? o.ids.includes(v.id) : v.status === 'planned')));
    case 'publish':
      return publish(db, db.variants.filter((v) => (o.ids?.length ? o.ids.includes(v.id) : v.status === 'rendered')), Boolean(o.approve));
    case 'sync':
      return sync(db);
    case 'analyze':
      analyzeAll(db);
      return optimize(db);
    case 'cycle': {
      // one full generation: write → plan → edit → render → (wait for approval)
      const b = pickBrief(db, o.brief);
      if (Object.keys(db.analyses).length) optimize(db);
      writer(db, b);
      const vs = strategize(db, b, o.n ?? 5);
      await render(db, vs);
      return publish(db, vs, Boolean(o.approve));
    }
    case 'voice': {
      const a = agent('analyst');
      a.start('Reading your captions');
      const media = ig.configured() ? await ig.recentMedia(50) : db.account.media;
      if (!media.length) throw new Error('No captions available. Connect Instagram first (README).');
      const m = measure(media);
      writeMeasured(m);
      a.log(`voice.md updated from ${m.n} captions: ${m.language}, ${m.avgSentenceWords.toFixed(1)} words/sentence`);
      a.done('voice measured');
      return m;
    }
    case 'demo':
      return demo(o);
    case 'voice-process': {
      const b = pickBrief(db, o.brief);
      if (!o.take) throw new Error('Usage: voice-process --brief <id> --take <take file name>');
      return processTake(db, b.id, o.take);
    }
    case 'cutout':
      if (!o.media) throw new Error('Usage: cutout --media <media id> (a talking-to-camera clip)');
      return cutout(db, o.media);
    case 'posted':
      if (!o.id) throw new Error('Usage: posted <variant id> [--link https://www.instagram.com/reel/…]');
      return markPosted(db, o.id, o.link);
    case 'record':
      if (!o.id || !o.metrics) throw new Error('Usage: record <variant id> --views 812 --reach 790 --likes 40 --comments 3 --shares 6 --saves 9 --avg-watch 7.4 --skip 38');
      recordMetrics(db, o.id, o.metrics);
      return optimize(load(db.mode));
    case 'captions': {
      if (!o.captions || !['word-pop', 'standard', 'test'].includes(o.captions)) throw new Error('Usage: captions word-pop | standard | test');
      db.settings = { ...db.settings, captions: o.captions };
      save(db);
      dbChanged();
      return db.settings;
    }
    default:
      throw new Error(`unknown command ${cmd}`);
  }
}

/** Full simulated loop: several generations, so the optimizer has something to learn from. */
async function demo(o: Opts) {
  const db = load('demo');
  if (!db.media.length) await scout(db, makeDemoMedia());
  if (!db.briefs.length) addBrief(db, path.join(ROOT, 'briefs', 'example.json'));
  const b = db.briefs[0];
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const rounds = o.rounds ?? 4;
  for (let r = 0; r < rounds; r++) {
    writer(db, b);
    const vs = strategize(db, b, o.n ?? 5);
    if (o.render) await render(db, vs);
    else for (const v of vs) v.status = 'rendered';
    const p = agent('publisher');
    p.start('DEMO: simulating trial posts');
    for (const v of vs) {
      Object.assign(v, { status: 'live', igMediaId: `demo-${v.id}`, postedAt: new Date().toISOString() });
      await pause(150);
    }
    p.done(`${vs.length} simulated`);
    const a = agent('analyst');
    a.start('DEMO: simulating 48h of insights');
    for (const v of vs) db.metrics[v.id] = [simulate(v)];
    save(db);
    a.done('simulated');
    analyzeAll(db);
    optimize(db);
    await pause(400);
  }
  return db;
}
