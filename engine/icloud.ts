// Downloads every original from an iCloud Photos share link
// (https://share.icloud.com/photos/<id>) into media/inbox/<album>/, so the
// Scout can ingest it. Uses the same public CloudKit endpoints icloud.com uses
// for anonymous viewers of a shared link; no Apple ID needed.
//
// Hosts: ckdatabasews.icloud.com (metadata), cvws.icloud-content.com (files).

import fs from 'node:fs';
import path from 'node:path';
import { agent } from './bus';
import { ROOT } from './store';

const CK = 'https://ckdatabasews.icloud.com/database/1/com.apple.photos.cloud/production';
const HEAD = { 'Content-Type': 'text/plain', Origin: 'https://www.icloud.com' };

type Field = { value: any; type?: string };
type Rec = { recordName: string; recordType: string; fields: Record<string, Field> };

const b64 = (s?: string) => (s ? Buffer.from(s, 'base64').toString('utf8') : undefined);

async function post<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method: 'POST', headers: HEAD, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`iCloud ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return (await r.json()) as T;
}

export function shareId(link: string) {
  const m = link.match(/share\.icloud\.com\/photos\/([A-Za-z0-9_-]+)/) ?? link.match(/^([A-Za-z0-9_-]{20,})$/);
  if (!m) throw new Error(`Not an iCloud Photos share link: ${link}`);
  return m[1];
}

export async function importShare(link: string, folder?: string) {
  const a = agent('scout');
  const id = shareId(link);
  a.start(`Opening iCloud share ${id.slice(0, 6)}…`);
  const res = await post<{ results: any[] }>(`${CK}/public/records/resolve`, { shortGUIDs: [{ value: id }] });
  const r = res.results?.[0];
  if (!r?.anonymousPublicAccess?.token) throw new Error('This link is not publicly viewable (or has expired).');
  const root = r.rootRecord?.fields ?? {};
  const title = (r.share?.fields?.['cloudkit.title']?.value as string) || `album-${id.slice(0, 6)}`;
  const dir = path.join(ROOT, 'media', 'inbox', (folder ?? title).replace(/[^\p{L}\p{N}_-]+/gu, '-').toLowerCase());
  fs.mkdirSync(dir, { recursive: true });
  a.log(`“${title}”: ${root.photosCount?.value ?? '?'} photos, ${root.videosCount?.value ?? '?'} videos → ${path.relative(ROOT, dir)}`);

  const tok = encodeURIComponent(r.anonymousPublicAccess.token);
  const masters = new Map<string, Rec>();
  const assets: Rec[] = [];
  for (let rank = 0; ; ) {
    const q = await post<{ records: Rec[] }>(`${CK}/shared/records/query?remapEnums=true&publicAccessAuthToken=${tok}`, {
      query: {
        recordType: 'CPLAssetAndMasterByAssetDateWithoutHiddenOrDeleted',
        filterBy: [
          { fieldName: 'startRank', comparator: 'EQUALS', fieldValue: { type: 'INT64', value: rank } },
          { fieldName: 'direction', comparator: 'EQUALS', fieldValue: { type: 'STRING', value: 'ASCENDING' } },
        ],
      },
      zoneID: r.zoneID,
      resultsLimit: 400,
    });
    const page = q.records ?? [];
    const pageAssets = page.filter((x) => x.recordType === 'CPLAsset');
    for (const x of page) if (x.recordType === 'CPLMaster') masters.set(x.recordName, x);
    assets.push(...pageAssets);
    if (!pageAssets.length) break;
    rank += pageAssets.length;
  }

  let done = 0, skipped = 0, bytes = 0;
  const jobs = assets.map((asset) => async () => {
    const m = masters.get(asset.fields.masterRef?.value?.recordName);
    if (!m) return;
    const res = m.fields.resOriginalRes?.value;
    const name = b64(m.fields.filenameEnc?.value) ?? `${m.recordName}`;
    const out = path.join(dir, name);
    if (res?.downloadURL && !(fs.existsSync(out) && fs.statSync(out).size === res.size)) {
      const url = String(res.downloadURL).replace('${f}', encodeURIComponent(name));
      const f = await fetch(url);
      if (!f.ok) throw new Error(`${name}: HTTP ${f.status}`);
      const buf = Buffer.from(await f.arrayBuffer());
      fs.writeFileSync(out, buf);
      bytes += buf.length;
      // keep the capture date so the Scout and the timeline can use it
      const when = asset.fields.assetDate?.value;
      if (when) fs.utimesSync(out, new Date(when), new Date(when));
    } else skipped++;
    done++;
    a.progress(done / assets.length, `${done}/${assets.length} ${name}`);
  });

  // a few parallel downloads, not more
  const workers = Array.from({ length: 4 }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      try {
        await job();
      } catch (e) {
        a.log((e as Error).message, 'warn');
      }
    }
  });
  await Promise.all(workers);
  a.log(`${done} files from “${title}” (${(bytes / 1e6).toFixed(0)} MB new, ${skipped} already there)`);
  a.done(`${done} files downloaded`);
  return { dir, count: done };
}
