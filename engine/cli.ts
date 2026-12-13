#!/usr/bin/env -S npx tsx
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './store';

const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

import { run, Opts } from './commands';
import { serve } from './server';

const [cmd = 'help', ...rest] = process.argv.slice(2);
const flag = (name: string) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
};
const has = (name: string) => rest.includes(`--${name}`);
const positional = rest.filter((x, i) => !x.startsWith('--') && !rest[i - 1]?.startsWith('--'));

const HELP = `Reel Lab — trial reel engine

  npm run engine -- icloud <link> [link…]   download iCloud shared albums into media/inbox, then ingest
  npm run engine -- ingest [dir]            Scout: import photos/videos (default media/inbox)
  npm run engine -- brief briefs/x.json     add a brief written with /ig-reel
  npm run engine -- generate [--brief id] [--n 5]
  npm run engine -- render                  render every planned variant
  npm run engine -- publish --approve       post rendered variants as Trial Reels
  npm run engine -- sync                    pull insights from Instagram
  npm run engine -- analyze                 weak spots, winning points, gene scores
  npm run engine -- cycle [--brief id] [--n 5] [--approve]
                                            optimize → write → plan → edit → render → publish
  npm run engine -- voice                   measure your voice from your captions into voice.md
  npm run engine -- demo [--rounds 4] [--render]   simulated loop (data/demo.json only)
  npm run engine -- voice-process --brief id --take take-….webm   cut + time a studio take
  npm run engine -- cutout --media <id>     cut the speaker out of a talking clip (word behind the head)
  npm run engine -- captions word-pop|standard|test   your answer to the caption-style question
 manual mode (no Meta token): post from the Instagram app, then
  npm run engine -- posted <variant id> [--link https://www.instagram.com/reel/…]
  npm run engine -- record <variant id> --views 812 --reach 790 --likes 40 --comments 3 --shares 6 --saves 9 --avg-watch 7.4 --skip 38
  npm run dashboard                         live agent view on http://localhost:4321 (Voice Studio at /studio)
`;

async function main() {
  if (cmd === 'help' || has('help')) return console.log(HELP);
  if (cmd === 'serve') return serve(Number(flag('port') ?? 4321));
  const o: Opts = {
    mode: has('demo') || cmd === 'demo' ? 'demo' : 'live',
    brief: flag('brief'),
    n: flag('n') ? Number(flag('n')) : undefined,
    approve: has('approve'),
    rounds: flag('rounds') ? Number(flag('rounds')) : undefined,
    render: has('render'),
    dir: cmd === 'ingest' ? positional[0] : undefined,
    file: cmd === 'brief' ? positional[0] : undefined,
    ids: flag('ids')?.split(','),
    links: cmd === 'icloud' ? positional : undefined,
    folder: flag('folder'),
    take: flag('take'),
    media: flag('media'),
    captions: cmd === 'captions' ? (positional[0] as Opts['captions']) : undefined,
    id: cmd === 'posted' || cmd === 'record' ? positional[0] : undefined,
    link: flag('link'),
    metrics:
      cmd === 'record'
        ? Object.fromEntries(
            ([['views', 'views'], ['reach', 'reach'], ['likes', 'likes'], ['comments', 'comments'], ['shares', 'shares'], ['saved', 'saves'], ['avgWatchSec', 'avg-watch'], ['skipRate', 'skip']] as const)
              .filter(([, f]) => flag(f) !== undefined)
              .map(([k, f]) => [k, Number(flag(f))]),
          )
        : undefined,
  };
  await run(cmd, o);
}

main().catch((e) => {
  console.error(`x ${(e as Error).message}`);
  process.exit(1);
});
