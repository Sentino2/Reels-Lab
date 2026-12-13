import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { AGENTS, bus } from './bus';
import { load, ROOT, PUBLIC_DIR } from './store';
import { geneStats } from './bandit';
import { run } from './commands';
import * as ig from './ig/graph';
import { DB } from '../shared/types';

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.mp4': 'video/mp4', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };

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
    if (url.pathname === '/api/run' && req.method === 'POST') {
      let raw = '';
      for await (const c of req) raw += c;
      const { cmd, ...opts } = JSON.parse(raw || '{}');
      const allowed = ['icloud', 'ingest', 'generate', 'render', 'publish', 'sync', 'analyze', 'cycle', 'demo', 'voice'];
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
  server.listen(port, () => console.log(`Reel Lab dashboard → http://localhost:${port}   (demo data: http://localhost:${port}/?mode=demo)`));
  return server;
}
