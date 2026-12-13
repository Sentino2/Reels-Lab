// Minimal Instagram Graph API client: publish Trial Reels and read insights.
//
// Needs a Professional (Business or Creator) Instagram account and a token with
// instagram_basic, instagram_content_publish, instagram_manage_insights
// (or the instagram_business_* equivalents with Instagram Login). See README.
//
//   IG_USER_ID        optional: looked up from the token when missing
//   IG_ACCESS_TOKEN   long-lived token
//   IG_GRAPH_HOST     graph.facebook.com (Facebook Login, default) or graph.instagram.com (Instagram Login)
//   IG_GRAPH_VERSION  default v24.0
//   IG_TRIAL_GRADUATION  MANUAL (default: you graduate winners in the app) or SS_PERFORMANCE (Instagram auto-graduates)

import fs from 'node:fs';
import { AccountMedia, MetricSnapshot } from '../../shared/types';

const env = (k: string, d?: string) => process.env[k] ?? d;

export function configured() {
  return Boolean(env('IG_ACCESS_TOKEN'));
}

/** IG_USER_ID is optional: with only a token, ask the API who we are. */
let userId: string | undefined;
async function uid(): Promise<string> {
  if (userId ??= env('IG_USER_ID')) return userId;
  const host = env('IG_GRAPH_HOST', 'graph.facebook.com');
  if (host === 'graph.instagram.com') {
    const r = await call<{ user_id?: string; id: string }>('GET', 'me', { fields: 'user_id,username' });
    return (userId = r.user_id ?? r.id);
  }
  // Facebook Login: find the IG account linked to the first Page
  const pages = await call<{ data: { instagram_business_account?: { id: string } }[] }>('GET', 'me/accounts', { fields: 'instagram_business_account' });
  const ig = pages.data.find((p) => p.instagram_business_account)?.instagram_business_account?.id;
  if (!ig) throw new Error('No Instagram professional account linked to your Facebook Pages. Set IG_USER_ID.');
  return (userId = ig);
}

function base() {
  return `https://${env('IG_GRAPH_HOST', 'graph.facebook.com')}/${env('IG_GRAPH_VERSION', 'v24.0')}`;
}

async function call<T>(method: 'GET' | 'POST', path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
  const token = env('IG_ACCESS_TOKEN');
  if (!token) throw new Error('IG_ACCESS_TOKEN is not set. See README → Connect Instagram.');
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) qs.set(k, String(v));
  const url = `${base()}/${path}${method === 'GET' ? `?${qs}` : ''}`;
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
    body: method === 'POST' ? qs : undefined,
  });
  const json = (await res.json().catch(() => ({}))) as { error?: { message: string; code?: number } } & T;
  if (!res.ok || json.error) throw new Error(`Graph ${method} ${path}: ${json.error?.message ?? res.status}`);
  return json;
}

export async function me() {
  return call<{ id: string; username: string; followers_count?: number; media_count?: number }>('GET', await uid(), {
    fields: 'id,username,followers_count,media_count',
  });
}

/**
 * Publish a local mp4 as a Trial Reel. Uses resumable upload, so the file never
 * needs a public URL.
 */
export async function publishTrialReel(file: string, caption: string, log: (m: string) => void) {
  const user = await uid();
  const graduation = env('IG_TRIAL_GRADUATION', 'MANUAL');
  const container = await call<{ id: string; uri?: string }>('POST', `${user}/media`, {
    media_type: 'REELS',
    upload_type: 'resumable',
    caption,
    trial_params: JSON.stringify({ graduation_strategy: graduation }),
  });
  log(`container ${container.id} created (trial, graduation ${graduation})`);

  const bytes = fs.readFileSync(file);
  const uploadUrl = container.uri ?? `https://rupload.facebook.com/ig-api-upload/${env('IG_GRAPH_VERSION', 'v24.0')}/${container.id}`;
  const up = await fetch(uploadUrl, {
    method: 'POST',
    headers: { Authorization: `OAuth ${env('IG_ACCESS_TOKEN')}`, offset: '0', file_size: String(bytes.length) },
    body: bytes,
  });
  if (!up.ok) throw new Error(`upload failed: ${up.status} ${await up.text()}`);
  log(`uploaded ${(bytes.length / 1e6).toFixed(1)} MB`);

  for (let i = 0; i < 60; i++) {
    const s = await call<{ status_code: string; status?: string }>('GET', container.id, { fields: 'status_code,status' });
    if (s.status_code === 'FINISHED') break;
    if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw new Error(`processing ${s.status_code}: ${s.status ?? ''}`);
    if (i === 59) throw new Error('processing timed out');
    await new Promise((r) => setTimeout(r, 5000));
  }
  const pub = await call<{ id: string }>('POST', `${user}/media_publish`, { creation_id: container.id });
  const info = await call<{ permalink?: string }>('GET', pub.id, { fields: 'permalink' });
  return { containerId: container.id, mediaId: pub.id, permalink: info.permalink };
}

const REEL_METRICS = ['views', 'reach', 'likes', 'comments', 'shares', 'saved', 'total_interactions', 'ig_reels_avg_watch_time', 'ig_reels_video_view_total_time'];

/** Fetch reel insights; metrics the API rejects for this media/version are skipped one by one. */
export async function reelInsights(mediaId: string): Promise<MetricSnapshot> {
  const snap: MetricSnapshot = { at: new Date().toISOString() };
  const take = (data: { name: string; values?: { value: number }[]; total_value?: { value: number } }[]) => {
    for (const d of data) (snap as Record<string, unknown>)[d.name] = d.total_value?.value ?? d.values?.[0]?.value ?? 0;
  };
  try {
    take((await call<{ data: [] }>('GET', `${mediaId}/insights`, { metric: REEL_METRICS.join(',') })).data);
  } catch {
    for (const m of REEL_METRICS) {
      try {
        take((await call<{ data: [] }>('GET', `${mediaId}/insights`, { metric: m })).data);
      } catch {
        /* metric not available here */
      }
    }
  }
  return snap;
}

export async function recentMedia(limit = 30): Promise<AccountMedia[]> {
  const r = await call<{ data: AccountMedia[] }>('GET', `${await uid()}/media`, {
    fields: 'id,caption,media_type,media_product_type,timestamp,permalink,like_count,comments_count',
    limit,
  });
  return r.data;
}
