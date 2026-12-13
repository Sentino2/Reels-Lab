// Voice Studio: teleprompter, level meter, browser recording, takes, the cut, and the caption question.
const $ = (s) => document.querySelector(s);
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
let state = null;
let briefId = new URLSearchParams(location.search).get('brief');

// ───────────── data ─────────────
async function refresh() {
  state = await (await fetch(`/api/studio${briefId ? `?brief=${encodeURIComponent(briefId)}` : ''}`)).json();
  if (!briefId && state.brief) briefId = state.brief.id;
  renderBriefs();
  renderPrompter();
  renderTakes();
  renderResult();
  renderAnswer();
}

function renderBriefs() {
  const sel = $('#brief');
  sel.innerHTML = state.briefs.map((b) => `<option value="${esc(b.id)}" ${b.id === briefId ? 'selected' : ''}>${esc(b.id)}${b.hasVoice ? ' 🎙' : ''}</option>`).join('');
  if (!state.briefs.length) sel.innerHTML = '<option>No briefs yet: write one with /reel-lab</option>';
}
$('#brief').addEventListener('change', (e) => {
  briefId = e.target.value;
  history.replaceState(null, '', `?brief=${encodeURIComponent(briefId)}`);
  refresh();
});

function renderPrompter() {
  const voice = state.brief?.voice;
  const found = new Set((voice?.lines ?? []).map((l) => l.key));
  $('#prompter').innerHTML = state.lines
    .map((l) => `<li class="${voice ? (found.has(l.key) ? 'found' : 'missing') : ''} ${l.key.startsWith('hook') ? 'hookline' : ''}"><span class="note">${esc(l.note)}</span><span class="line">${esc(l.text)}</span></li>`)
    .join('') || '<li><span></span><span class="sub">Pick a brief to see its script.</span></li>';
}
let fs = 30;
$('#smaller').onclick = () => $('#prompter').style.setProperty('--fs', `${(fs = Math.max(18, fs - 3))}px`);
$('#bigger').onclick = () => $('#prompter').style.setProperty('--fs', `${(fs = Math.min(54, fs + 3))}px`);

function renderTakes() {
  const cur = state.brief?.voice?.take;
  const busy = state.busy;
  $('#takes').innerHTML = state.takes.length
    ? state.takes
        .map(
          (t) => `<li class="${t.name === cur ? 'current' : ''}">
        <div class="row"><b>${esc(t.name.replace(/^take-/, '').replace(/\.\w+$/, ''))}</b><span class="muted">${(t.bytes / 1e6).toFixed(1)} MB</span></div>
        <audio controls preload="none" src="/takes/${encodeURIComponent(briefId)}/${encodeURIComponent(t.name)}"></audio>
        <div class="row"><span class="muted">${t.name === cur ? 'In use: every variant is timed to this take' : ''}</span>
        <button class="ghost" data-take="${esc(t.name)}" ${busy ? 'disabled' : ''}>${t.name === cur ? 'Re-cut' : 'Cut this take'}</button></div></li>`,
        )
        .join('')
    : '<li class="empty muted">No takes yet. Record one.</li>';
  for (const b of document.querySelectorAll('#takes button[data-take]'))
    b.onclick = async () => {
      b.disabled = true;
      b.textContent = 'Cutting… (about a minute)';
      const r = await fetch('/api/studio/process', { method: 'POST', body: JSON.stringify({ brief: briefId, take: b.dataset.take }) });
      if (!r.ok) alert((await r.json().catch(() => ({}))).error ?? 'failed');
    };
}

// ───────────── result: report + waveform ─────────────
let voiceBuf = null, voiceUrl = null;
async function renderResult() {
  const v = state.brief?.voice;
  $('#result').hidden = !v;
  if (!v) return;
  const r = state.report;
  $('#resultSub').textContent = `Take ${v.take} · ${v.lines.length} lines · ${v.words.length} words timed`;
  const k = (val, lab) => `<div class="kpi"><div class="v">${val}</div><div class="k">${lab}</div></div>`;
  $('#resultKpis').innerHTML = r
    ? k(`${r.raw_seconds}s`, 'raw take') + k(`${r.cut_seconds}s`, 'clean cut') + k(`${r.removed_seconds}s`, 'silence & retakes removed') + k(r.starts_snapped, 'word starts snapped') + k('−16 LUFS', 'loudness')
    : k(`${v.duration}s`, 'clean cut') + k(v.words.length, 'words timed');
  const missing = r ? r.lines.filter((l) => l.missing).map((l) => l.key) : [];
  $('#lineChips').innerHTML = state.lines
    .map((l) => {
      const got = v.lines.find((x) => x.key === l.key);
      return got ? `<span class="ok">${esc(l.note)} · ${Math.round((got.match ?? 1) * 100)}%${got.takes > 1 ? ` · ${got.takes} passes, last kept` : ''}</span>` : `<span class="miss">${esc(l.note)} not found</span>`;
    })
    .join('');
  const fixed = (r?.fixed_words ?? []).filter((w) => w.heard);
  $('#fixed').textContent = fixed.length ? `Heard differently, your script's spelling kept: ${fixed.slice(0, 10).map((w) => `“${w.heard}” → ${w.w}`).join(', ')}` : missing.length ? '' : '';
  const url = `/${v.file.replace(/^voice\//, 'voice/')}`;
  if (url !== voiceUrl) {
    voiceUrl = url;
    const ab = await (await fetch(url)).arrayBuffer();
    voiceBuf = await new AudioContext().decodeAudioData(ab);
    player.src = url;
  }
  drawWave(v);
}

function drawWave(v, t = -1) {
  const c = $('#wave');
  const dpr = devicePixelRatio || 1;
  const W = c.clientWidth, H = 150;
  c.width = W * dpr;
  c.height = H * dpr;
  const g = c.getContext('2d');
  g.scale(dpr, dpr);
  const css = getComputedStyle(document.documentElement);
  const ink = css.getPropertyValue('--ink-2').trim(), blue = css.getPropertyValue('--s1').trim(), line = css.getPropertyValue('--line').trim();
  g.clearRect(0, 0, W, H);
  if (!voiceBuf) return;
  const data = voiceBuf.getChannelData(0), D = voiceBuf.duration;
  const mid = 62, amp = 50, step = Math.max(1, Math.floor(data.length / W));
  // line bands
  v.lines.forEach((l, i) => {
    g.fillStyle = i % 2 ? 'transparent' : line;
    g.globalAlpha = 0.5;
    g.fillRect((l.start / D) * W, 0, ((l.end - l.start) / D) * W, H);
    g.globalAlpha = 1;
  });
  g.fillStyle = blue;
  for (let x = 0; x < W; x++) {
    let mn = 1, mx = -1;
    for (let i = x * step; i < Math.min(data.length, (x + 1) * step); i++) {
      const s = data[i];
      if (s < mn) mn = s;
      if (s > mx) mx = s;
    }
    g.fillRect(x, mid - mx * amp, 1, Math.max(1, (mx - mn) * amp));
  }
  // word starts
  g.font = '11px Inter, system-ui, sans-serif';
  g.fillStyle = ink;
  let lastX = -99;
  for (const w of v.words) {
    const x = (w.start / D) * W;
    g.fillRect(x, mid + amp + 4, 1, 6);
    if (x - lastX > 34) {
      g.fillText(w.w.replace(/[.,!?]$/, ''), x + 2, mid + amp + 22);
      lastX = x + g.measureText(w.w).width;
    }
  }
  if (t >= 0) {
    g.fillStyle = css.getPropertyValue('--ink').trim();
    g.fillRect((t / D) * W, 0, 2, H);
  }
}

const player = new Audio();
$('#playBtn').onclick = () => (player.paused ? player.play() : player.pause());
player.onplay = () => ($('#playBtn').textContent = '❚❚ Pause');
player.onpause = () => ($('#playBtn').textContent = '▶ Play cut');
$('#wave').addEventListener('click', (e) => {
  if (!voiceBuf) return;
  const r = e.target.getBoundingClientRect();
  player.currentTime = ((e.clientX - r.left) / r.width) * voiceBuf.duration;
  player.play();
});

// ───────────── caption preview (synced to the voice) ─────────────
const SAMPLE = { lines: [{ key: 'x', text: 'One idea. Five reels. The data picks the winner.', start: 0, end: 3 }], words: [] };
'One idea. Five reels. The data picks the winner.'.split(' ').forEach((w, i) => SAMPLE.words.push({ w, start: 0.15 + i * 0.36, end: 0.45 + i * 0.36, line: 'x' }));
const STOP = new Set('the a an and or but to of in on for with is are was were be it this that i you my your me we our at as so if not no do just from by about'.split(' '));
const clean = (w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}/]+$/gu, '');
function hero(text) {
  const ws = text.split(/\s+/).map(clean).filter(Boolean);
  return ws.find((w) => /\d/.test(w)) ?? ws.filter((w) => !STOP.has(w.toLowerCase()) && w.length >= 4).sort((a, b) => b.length - a.length)[0];
}
function previewTrack() {
  const v = state?.brief?.voice;
  return v ? v : SAMPLE;
}
const sampleClock = { t0: performance.now() };
function frameLoop() {
  const v = previewTrack();
  const real = v !== SAMPLE;
  const D = real ? (voiceBuf?.duration ?? v.duration) : 4;
  const t = real && !player.paused ? player.currentTime : real ? (((performance.now() - sampleClock.t0) / 1000) % D) : (((performance.now() - sampleClock.t0) / 1000) % 4);
  const line = v.lines.find((l) => t >= l.start && t < l.end + 0.12) ?? null;
  const heroEl = $('#pvHero'), capEl = $('#pvCap');
  if (!line) {
    heroEl.textContent = '';
    capEl.innerHTML = '';
  } else {
    const ws = v.words.filter((w) => w.line === line.key);
    // same pick as the renderer (server sends shared/script heroWord per line); local fallback for the sample
    const h = state?.lines?.find((l) => l.key === line.key)?.hero ?? hero(line.text);
    const hw = ws.find((w) => clean(w.w).toLowerCase() === (h ?? '').toLowerCase());
    if (hw && t >= hw.start) {
      const k = Math.min(1, (t - hw.start) / 0.2);
      heroEl.textContent = h.toUpperCase();
      heroEl.style.fontSize = `${Math.min(96, 200 / Math.max(1, h.length * 0.46))}px`;
      heroEl.style.transform = `scale(${k < 0.66 ? 0.8 + k * 0.38 : 1.05 - (k - 0.66) * 0.15})`;
    } else heroEl.textContent = '';
    const caps = ws.filter((w) => w !== hw);
    const groups = [];
    let cur = [];
    for (const w of caps) {
      cur.push(w);
      if (cur.length === 3 || /[,.!?;:]$/.test(w.w)) (groups.push(cur), (cur = []));
    }
    if (cur.length) groups.push(cur);
    const gi = groups.findIndex((g, i) => t >= g[0].start && (i === groups.length - 1 || t < groups[i + 1][0].start));
    capEl.innerHTML = gi >= 0 ? groups[gi].map((w) => `<span style="opacity:${t >= w.start ? 1 : 0};transform:translateY(${t >= w.start ? 0 : 6}px)">${esc(w.w)}</span>`).join('') : '';
  }
  if (real && state.brief?.voice && !player.paused) drawWave(state.brief.voice, t);
  $('#pvNote').textContent = real ? 'Preview: your recorded voice. Press Play cut to hear it with the captions.' : 'Preview: a sample line. Record a take to see it on your own voice.';
  requestAnimationFrame(frameLoop);
}
requestAnimationFrame(frameLoop);

function renderAnswer() {
  const c = state.settings?.captions;
  for (const b of document.querySelectorAll('.choices button')) b.setAttribute('aria-checked', String(b.dataset.cap === c));
  $('#capAnswer').textContent =
    c === 'word-pop' ? 'Answered: every new variant uses word-synced captions.' : c === 'standard' ? 'Answered: new variants keep the standard text cards.' : c === 'test' ? 'Answered: the optimizer tests both and keeps what wins on your trials.' : 'Not answered yet. Until you choose, variants use the standard cards.';
}
for (const b of document.querySelectorAll('.choices button'))
  b.onclick = async () => {
    await fetch('/api/settings', { method: 'POST', body: JSON.stringify({ captions: b.dataset.cap }) });
    refresh();
  };

// ───────────── mic, level meter, recording ─────────────
let stream = null, analyser = null, meterOn = false, peakHold = -60, peakAt = 0;
async function openMic() {
  if (stream) return stream;
  const raw = $('#rawMic').checked;
  stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: !raw, noiseSuppression: !raw, autoGainControl: !raw, channelCount: 1, sampleRate: 48000 } });
  const ctx = new AudioContext();
  analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  ctx.createMediaStreamSource(stream).connect(analyser);
  if (!meterOn) ((meterOn = true), meter());
  return stream;
}
const dbToPct = (db) => Math.max(0, Math.min(100, ((db + 48) / 48) * 100 * (db > -12 ? 1 : 1)));
function meter() {
  const buf = new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(buf);
  let pk = 0;
  for (const s of buf) pk = Math.max(pk, Math.abs(s));
  const db = 20 * Math.log10(pk || 1e-6);
  // scale: −48 → 0%, −24 → 50%, −12 → 75%, −6 → 87.5%, 0 → 100%
  const pct = db <= -12 ? ((db + 48) / 36) * 75 : db <= -6 ? 75 + ((db + 12) / 6) * 12.5 : 87.5 + ((db + 6) / 6) * 12.5;
  $('#meterBar').style.width = `${Math.max(0, Math.min(100, pct))}%`;
  if (db > peakHold || performance.now() - peakAt > 1500) ((peakHold = db), (peakAt = performance.now()));
  const ppct = peakHold <= -12 ? ((peakHold + 48) / 36) * 75 : peakHold <= -6 ? 75 + ((peakHold + 12) / 6) * 12.5 : 87.5 + ((peakHold + 6) / 6) * 12.5;
  $('#meterPeak').style.left = `${Math.max(0, Math.min(99.5, ppct))}%`;
  $('#levelHint').textContent = peakHold > -3 ? 'Too hot: move back a little or lower the input gain.' : peakHold < -24 ? 'Too quiet: come closer to the mic.' : peakHold >= -12 && peakHold <= -6 ? 'Good level.' : 'Speak at your normal reel energy; peaks should sit in the green zone.';
  requestAnimationFrame(meter);
}
$('#testBtn').onclick = () => openMic().catch((e) => alert(`Microphone: ${e.message}`));

let rec = null, chunks = [], t0 = 0, tick = null;
$('#recBtn').onclick = async () => {
  if (!briefId) return alert('Pick a brief first.');
  if (rec?.state === 'recording') return rec.stop();
  await openMic();
  const btn = $('#recBtn');
  for (let i = 3; i > 0; i--) {
    $('#recLabel').textContent = `${i}…`;
    await new Promise((r) => setTimeout(r, 1000));
  }
  const mime = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg'].find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
  rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 256000 } : undefined);
  chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.onstop = async () => {
    clearInterval(tick);
    btn.setAttribute('aria-pressed', 'false');
    $('#recLabel').textContent = 'Saving…';
    const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
    const r = await fetch(`/api/studio/take?brief=${encodeURIComponent(briefId)}`, { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob });
    $('#recLabel').textContent = 'Record';
    if (!r.ok) return alert('Saving the take failed');
    const { take } = await r.json();
    await refresh();
    // cut it straight away
    await fetch('/api/studio/process', { method: 'POST', body: JSON.stringify({ brief: briefId, take }) });
  };
  rec.start(1000);
  t0 = performance.now();
  btn.setAttribute('aria-pressed', 'true');
  $('#recLabel').textContent = 'Stop';
  tick = setInterval(() => {
    const s = Math.floor((performance.now() - t0) / 1000);
    $('#timer').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }, 250);
};

// live updates from the engine (processing progress, db changes)
const es = new EventSource('/events');
let pend;
es.onmessage = (m) => {
  const e = JSON.parse(m.data);
  if (e.type === 'db' || (e.type === 'agent' && e.agent === 'writer' && e.state !== 'working')) {
    clearTimeout(pend);
    pend = setTimeout(refresh, 300);
  }
  if (e.type === 'log' && e.agent === 'writer' && /^voice/.test(e.msg)) {
    const b = document.querySelector('#takes button[disabled]');
    if (b) b.textContent = e.msg.replace(/^voice: /, '').slice(0, 60);
  }
};
addEventListener('resize', () => state?.brief?.voice && drawWave(state.brief.voice));
refresh();
