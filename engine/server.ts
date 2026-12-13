import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { AGENTS, bus } from './bus';
import { load, ROOT, PUBLIC_DIR } from './store';
import { geneStats } from './bandit';
import { run } from './commands';
import { markPosted, optimize, recordMetrics } from './agents';
import * as ig from './ig/graph';
import { DB } from '../shared/types';
import { heroWord, scriptLines } from '../shared/script';
import { processTake, saveTake, takesFor, TAKES_DIR, StudioReport } from './studio';
import { save } from './store';

const reports = new Map<string, StudioReport>();
const within = (base: string, rel: string) => {
  const p = path.normalize(path.join(base, rel));
  return p.startsWith(base + path.sep) ? p : null;
};
async function readBody(req: http.IncomingMessage, limit = 200e6) {
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req) {
    n += (c as Buffer).length;
    if (n > limit) throw new Error('too large');
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.mp4': 'video/mp4', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.wav': 'audio/wav', '.webm': 'audio/webm', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.json': 'application/json', '.woff2': 'font/woff2' };

function sendFile(req: http.IncomingMessage, res: http.ServerResponse, file: string) {
  if (!fs.existsSync(file)) return res.writeHead(404).end();
  const stat = fs.statSync(file);
  const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
  const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
  if (range) {
    const start = Number(range[1] || 0), end = range[2] ? Number(range[2]) : stat.size - 1;
    res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1 });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size, 'Accept-Ranges': 'bytes' });
  fs.createReadStream(file).pipe(res);
}

let busy: string | null = null;

export function serve(port = Number(process.env.PORT ?? 4321)) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const mode = (url.searchParams.get('mode') === 'demo' ? 'demo' : 'live') as DB['mode'];

    if (url.pathname === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      const send = (e: unknown) => res.write(`data: ${JSON.stringify(e)}\n\n`);
      for (const s of bus.states.values()) send(s);
      for (const e of bus.history.filter((x) => x.type === 'log').slice(-80)) send(e);
      bus.on('event', send);
      const ping = setInterval(() => res.write(': ping\n\n'), 15000);
      req.on('close', () => (bus.off('event', send), clearInterval(ping)));
      return;
    }
    if (url.pathname === '/api/state') {
      const db = load(mode);
      const body = JSON.stringify({ db, genes: geneStats(db), agents: AGENTS, busy, igConnected: ig.configured() });
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(body);
    }
    // ── Voice Studio ──────────────────────────────
    if (url.pathname === '/studio') return sendFile(req, res, path.join(ROOT, 'dashboard', 'studio.html'));
    if (url.pathname === '/api/studio') {
      const db = load(mode);
      const brief = db.briefs.find((b) => b.id === url.searchParams.get('brief')) ?? db.briefs.at(-1);
      const body = {
        briefs: db.briefs.map((b) => ({ id: b.id, idea: b.idea, hasVoice: Boolean(b.voice) })),
        brief: brief ? { id: brief.id, idea: brief.idea, voice: brief.voice ?? null } : null,
        lines: brief ? scriptLines(brief).map((l) => ({ ...l, hero: heroWord(l.text, l.onScreen) })) : [],
        takes: brief ? takesFor(brief.id) : [],
        report: brief ? (reports.get(brief.id) ?? null) : null,
        settings: db.settings ?? {},
        busy,
      };
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    }
    if (url.pathname === '/api/studio/take' && req.method === 'POST') {
      const brief = url.searchParams.get('brief') ?? '';
      if (!load(mode).briefs.some((b) => b.id === brief)) return res.writeHead(404).end('no such brief');
      const name = saveTake(brief, await readBody(req), String(req.headers['content-type'] ?? 'audio/webm'));
      return res.writeHead(201, { 'Content-Type': 'application/json' }).end(JSON.stringify({ take: name }));
    }
    if (url.pathname === '/api/studio/process' && req.method === 'POST') {
      const { brief, take } = JSON.parse(String(await readBody(req, 1e5)) || '{}');
      if (busy) return res.writeHead(409, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: `busy: ${busy}` }));
      busy = 'voice';
      res.writeHead(202, { 'Content-Type': 'application/json' }).end(JSON.stringify({ started: take }));
      processTake(load(mode), brief, take)
        .then((r) => reports.set(brief, r))
        .catch((e) => bus.emitEvent({ type: 'log', agent: 'writer', level: 'error', msg: `voice: ${(e as Error).message}`, at: Date.now() }))
        .finally(() => ((busy = null), bus.emitEvent({ type: 'db', at: Date.now() })));
      return;
    }
    // manual mode: you post from the app, then tell the engine
    if ((url.pathname === '/api/variant/posted' || url.pathname === '/api/variant/metrics') && req.method === 'POST') {
      if (busy) return res.writeHead(409).end(`busy: ${busy}`);
      try {
        const body = JSON.parse(String(await readBody(req, 1e4)) || '{}');
        const db = load(mode);
        if (url.pathname.endsWith('/posted')) markPosted(db, String(body.id), body.link ? String(body.link) : undefined);
        else {
          recordMetrics(db, String(body.id), body.metrics ?? {});
          optimize(load(mode));
        }
        bus.emitEvent({ type: 'db', at: Date.now() });
        return res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true}');
      } catch (e) {
        return res.writeHead(400, { 'Content-Type': 'text/plain' }).end((e as Error).message);
      }
    }
    if (url.pathname === '/api/settings' && req.method === 'POST') {
      const { captions } = JSON.parse(String(await readBody(req, 1e4)) || '{}');
      if (!['word-pop', 'standard', 'test'].includes(captions)) return res.writeHead(400).end('captions must be word-pop | standard | test');
      const db = load(mode);
      db.settings = { ...db.settings, captions };
      save(db);
      bus.emitEvent({ type: 'db', at: Date.now() });
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(db.settings));
    }
    if (url.pathname.startsWith('/fonts/')) return sendFile(req, res, path.join(PUBLIC_DIR, 'fonts', path.basename(url.pathname)));
    if (url.pathname.startsWith('/takes/')) {
      const f = within(TAKES_DIR, decodeURIComponent(url.pathname.slice('/takes/'.length)));
      return f ? sendFile(req, res, f) : res.writeHead(404).end();
    }
    if (url.pathname.startsWith('/voice/')) {
      const f = within(path.join(PUBLIC_DIR, 'voice'), decodeURIComponent(url.pathname.slice('/voice/'.length)));
      return f ? sendFile(req, res, f) : res.writeHead(404).end();
    }

    if (url.pathname === '/api/run' && req.method === 'POST') {
      let raw = '';
      for await (const c of req) raw += c;
      const { cmd, ...opts } = JSON.parse(raw || '{}');
      const allowed = ['cutout', 'captions', 'icloud', 'ingest', 'generate', 'render', 'publish', 'sync', 'analyze', 'cycle', 'demo', 'voice'];
      if (!allowed.includes(cmd)) return res.writeHead(400).end('unknown command');
      if (busy) return res.writeHead(409, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: `busy: ${busy}` }));
      busy = cmd;
      res.writeHead(202, { 'Content-Type': 'application/json' }).end(JSON.stringify({ started: cmd }));
      run(cmd, { ...opts, mode })
        .catch((e) => bus.emitEvent({ type: 'log', agent: 'strategist', level: 'error', msg: (e as Error).message, at: Date.now() }))
        .finally(() => ((busy = null), bus.emitEvent({ type: 'db', at: Date.now() })));
      return;
    }
    if (url.pathname.startsWith('/out/')) return sendFile(req, res, path.join(ROOT, 'out', path.basename(url.pathname)));
    if (url.pathname.startsWith('/media/')) return sendFile(req, res, path.join(PUBLIC_DIR, 'media', path.basename(url.pathname)));
    const file = path.join(ROOT, 'dashboard', url.pathname === '/' ? 'index.html' : path.basename(url.pathname));
    return sendFile(req, res, file);
  });
  server.listen(port, '127.0.0.1', () => console.log(`Reel Lab dashboard → http://localhost:${port}   (demo data: http://localhost:${port}/?mode=demo)`));
  return server;
}
