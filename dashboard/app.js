// Reel Lab dashboard: live agent view (SSE) + performance analysis. No build step.
const $ = (s, el = document) => el.querySelector(s);
const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'style' && typeof v === 'object') for (const [sk, sv] of Object.entries(v)) sk.startsWith('--') ? el.style.setProperty(sk, sv) : (el.style[sk] = sv);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) el.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) el.append(k.nodeType ? k : document.createTextNode(k));
  return el;
};
const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// identity colours: agents take the 8 categorical slots in fixed order; structures take slots 1-5
const AGENT_SLOT = { scout: 1, strategist: 2, writer: 3, editor: 4, renderer: 5, publisher: 6, analyst: 7, optimizer: 8 };
const STRUCTS = ['hook-stake-payoff', 'fast-cut', 'list-3', 'before-after', 'loop-story'];
const STRUCT_NAME = { 'hook-stake-payoff': 'Hook · Stake · Payoff', 'fast-cut': 'Fast cut', 'list-3': 'List of 3', 'before-after': 'Before / After', 'loop-story': 'Loop story' };
const cv = (n) => `var(--s${n})`;
const structColor = (st) => cv(STRUCTS.indexOf(st) + 1);

const STATE_ICON = {
  idle: '<svg viewBox="0 0 12 12"><circle cx="6" cy="6" r="3.5" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',
  working: '<svg viewBox="0 0 12 12"><path d="M6 1.5a4.5 4.5 0 1 1-4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  done: '<svg viewBox="0 0 12 12"><path d="M2.5 6.3l2.3 2.2 4.7-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  waiting: '<svg viewBox="0 0 12 12"><circle cx="6" cy="6" r="4.6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M6 3.4V6l1.8 1.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  error: '<svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
};
const STATE_LABEL = { idle: 'Idle', working: 'Working', done: 'Done', waiting: 'Needs you', error: 'Error' };

let mode = new URLSearchParams(location.search).get('mode') === 'demo' ? 'demo' : 'live';
let state = null;
let selected = null;
const agentState = {};

// ───────────────────────── tooltip ─────────────────────────
const tip = $('#tip');
function showTip(e, html) {
  tip.innerHTML = html;
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  let x = e.clientX + 14, y = e.clientY + 14;
  if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 14;
  if (y + r.height > innerHeight - 8) y = e.clientY - r.height - 14;
  tip.style.left = x + 'px';
  tip.style.top = y + 'px';
}
const hideTip = () => (tip.hidden = true);

// ───────────────────────── agents / pipeline ─────────────────────────
function renderPipeline() {
  const wrap = $('#pipeline');
  if (wrap.childElementCount) return;
  for (const a of state.agents) {
    const el = h('div', { class: 'agent idle', id: `ag-${a.id}`, style: { '--c': cv(AGENT_SLOT[a.id]) }, title: a.job },
      h('div', { class: 'name' }, h('span', { class: 'avatar' }, a.name[0]), a.name),
      h('span', { class: 'state idle' }),
      h('div', { class: 'task' }, a.job),
      h('div', { class: 'bar' }, h('i')),
    );
    wrap.append(el);
    setAgent({ agent: a.id, state: 'idle' });
  }
  requestAnimationFrame(drawWires);
}

function setAgent(e) {
  agentState[e.agent] = { ...agentState[e.agent], ...e };
  const el = $(`#ag-${e.agent}`);
  if (!el) return;
  el.className = `agent ${e.state}`;
  const st = $('.state', el);
  st.className = `state ${e.state}`;
  st.innerHTML = `${STATE_ICON[e.state]}${STATE_LABEL[e.state]}`;
  if (e.task) $('.task', el).textContent = e.task;
  $('.bar i', el).style.width = `${Math.round((e.progress ?? (e.state === 'done' ? 1 : 0)) * 100)}%`;
}

function center(id) {
  const el = $(`#ag-${id}`), box = $('.pipeline-wrap').getBoundingClientRect();
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left - box.left + r.width / 2, y: r.top - box.top + r.height / 2, l: r.left - box.left, r: r.right - box.left, b: r.bottom - box.top, t: r.top - box.top, w: r.width, h: r.height };
}

function drawWires() {
  const svg = $('#wires');
  svg.innerHTML = '';
  const ids = state.agents.map((a) => a.id);
  for (let i = 0; i < ids.length - 1; i++) {
    const a = center(ids[i]), b = center(ids[i + 1]);
    if (!a || !b) continue;
    const sameRow = Math.abs(a.y - b.y) < 10;
    const d = sameRow ? `M${a.r} ${a.y} L${b.l} ${b.y}` : `M${a.x} ${a.b} C${a.x} ${a.b + 30}, ${b.x} ${b.t - 30}, ${b.x} ${b.t}`;
    svg.append(s('path', { d, fill: 'none', stroke: 'var(--line)', 'stroke-width': 2 }));
  }
  // the learning loop: optimizer → strategist
  const o = center('optimizer'), st = center('strategist');
  if (o && st) {
    const y = Math.max(o.b, st.b) + 22;
    svg.append(s('path', { d: `M${o.x} ${o.b} C${o.x} ${y}, ${st.x} ${y}, ${st.x} ${st.b}`, fill: 'none', stroke: 'var(--line)', 'stroke-width': 2, 'stroke-dasharray': '4 4' }));
    const t = s('text', { x: (o.x + st.x) / 2, y: y + 2, 'text-anchor': 'middle', class: 'lbl-2' });
    t.textContent = 'learns → next generation';
    svg.append(t);
  }
}
addEventListener('resize', () => state && drawWires());

function animateHandoff(from, to, what) {
  const a = center(from), b = center(to);
  if (!a || !b) return;
  const svg = $('#wires');
  const back = b.x < a.x;
  const y = back ? Math.max(a.b, b.b) + 22 : Math.min(a.y, b.y);
  const d = back ? `M${a.x} ${a.b} C${a.x} ${y}, ${b.x} ${y}, ${b.x} ${b.b}` : Math.abs(a.y - b.y) < 10 ? `M${a.r} ${a.y} L${b.l} ${b.y}` : `M${a.x} ${a.b} C${a.x} ${a.b + 30}, ${b.x} ${b.t - 30}, ${b.x} ${b.t}`;
  const path = s('path', { d, fill: 'none', stroke: cv(AGENT_SLOT[from]), 'stroke-width': 2, opacity: 0.9 });
  const dot = s('circle', { r: 5, fill: cv(AGENT_SLOT[from]), stroke: 'var(--surface)', 'stroke-width': 2 });
  svg.append(path, dot);
  const len = path.getTotalLength();
  path.style.strokeDasharray = `${len}`;
  const t0 = performance.now(), dur = 700;
  const step = (t) => {
    const p = Math.min(1, (t - t0) / dur);
    const e = 1 - Math.pow(1 - p, 3);
    const pt = path.getPointAtLength(e * len);
    dot.setAttribute('cx', pt.x);
    dot.setAttribute('cy', pt.y);
    path.style.strokeDashoffset = `${len * (1 - e)}`;
    if (p < 1) requestAnimationFrame(step);
    else {
      path.animate([{ opacity: 0.9 }, { opacity: 0 }], { duration: 600 }).onfinish = () => path.remove();
      dot.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 600 }).onfinish = () => dot.remove();
    }
  };
  requestAnimationFrame(step);
}

function logLine(e) {
  const feed = $('#feed');
  const name = state?.agents.find((a) => a.id === e.agent)?.name ?? e.agent;
  const t = new Date(e.at).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  feed.prepend(h('li', { class: e.level, style: { '--c': cv(AGENT_SLOT[e.agent]) } }, h('span', { class: 't' }, t), h('span', { class: 'who' }, name), h('span', { class: 'msg' }, e.msg)));
  while (feed.childElementCount > 200) feed.lastElementChild.remove();
}

// ───────────────────────── score by generation (line) ─────────────────────────
function renderGenChart() {
  const el = $('#genChart');
  const { db } = state;
  const gens = [...new Set(db.variants.map((v) => v.generation))].sort((a, b) => a - b);
  const rows = gens
    .map((g) => {
      const sc = db.variants.filter((v) => v.generation === g && db.analyses[v.id]).map((v) => db.analyses[v.id].score).sort((a, b) => a - b);
      if (!sc.length) return null;
      return { g, best: sc.at(-1), med: sc[Math.floor(sc.length / 2)], n: sc.length };
    })
    .filter(Boolean);
  if (!rows.length) return (el.innerHTML = '<div class="empty">No measured generations yet. Post trials, wait a day or two, then Sync.</div>');
  const W = el.clientWidth || 560, H = 220, m = { l: 36, r: 64, t: 12, b: 28 };
  const all = rows.flatMap((r) => [r.best, r.med, 0]);
  const lo = Math.min(...all) - 0.1, hi = Math.max(...all) + 0.1;
  const x = (g) => m.l + (rows.length === 1 ? (W - m.l - m.r) / 2 : ((g - rows[0].g) / (rows.at(-1).g - rows[0].g)) * (W - m.l - m.r));
  const y = (v) => m.t + (1 - (v - lo) / (hi - lo)) * (H - m.t - m.b);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': 'Best and median score per generation' });
  const grid = s('g', { class: 'grid axis' });
  for (let i = 0; i <= 4; i++) {
    const v = lo + ((hi - lo) * i) / 4;
    grid.append(s('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v) }));
    const t = s('text', { x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end' });
    t.textContent = (v >= 0 ? '+' : '') + v.toFixed(2);
    grid.append(t);
  }
  rows.forEach((r) => {
    const t = s('text', { x: x(r.g), y: H - 8, 'text-anchor': 'middle' });
    t.textContent = `Gen ${r.g}`;
    grid.append(t);
  });
  svg.append(grid, s('line', { class: 'zero', x1: m.l, x2: W - m.r, y1: y(0), y2: y(0) }));
  const series = [
    { key: 'best', name: 'Best', color: 'var(--s1)' },
    { key: 'med', name: 'Median', color: 'var(--s2)' },
  ];
  for (const se of series) {
    svg.append(s('path', { d: rows.map((r, i) => `${i ? 'L' : 'M'}${x(r.g)} ${y(r[se.key])}`).join(''), fill: 'none', stroke: se.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    for (const r of rows) svg.append(s('circle', { cx: x(r.g), cy: y(r[se.key]), r: 4, fill: se.color, stroke: 'var(--surface)', 'stroke-width': 2 }));
    const last = rows.at(-1);
    const t = s('text', { x: x(last.g) + 10, y: y(last[se.key]) + 4, class: 'lbl' });
    t.textContent = se.name;
    svg.append(t);
  }
  // crosshair hover
  const cross = s('line', { y1: m.t, y2: H - m.b, stroke: 'var(--ink-2)', 'stroke-width': 1, opacity: 0 });
  svg.append(cross);
  const hit = s('rect', { x: m.l - 10, y: 0, width: W - m.l - m.r + 20, height: H, class: 'hit' });
  hit.addEventListener('mousemove', (e) => {
    const bx = svg.getBoundingClientRect();
    const px = ((e.clientX - bx.left) / bx.width) * W;
    const r = rows.reduce((a, b) => (Math.abs(x(b.g) - px) < Math.abs(x(a.g) - px) ? b : a));
    cross.setAttribute('x1', x(r.g));
    cross.setAttribute('x2', x(r.g));
    cross.setAttribute('opacity', 0.5);
    showTip(e, `<b>Generation ${r.g}</b><br>Best ${fmt(r.best)} · Median ${fmt(r.med)}<br>${r.n} measured reels`);
  });
  hit.addEventListener('mouseleave', () => (cross.setAttribute('opacity', 0), hideTip()));
  svg.append(hit);
  el.replaceChildren(svg);
}
const fmt = (v) => (v >= 0 ? '+' : '') + v.toFixed(2);

// ───────────────────────── gene leaderboard (dot + interval) ─────────────────────────
const GENE_NAME = { structure: 'Structure', hook: 'Hook', pace: 'Pace', textStyle: 'Text style', open: 'Opening', length: 'Length', captions: 'Captions' };
function geneValueLabel(g) {
  if (g.gene === 'structure') return STRUCT_NAME[g.value] ?? g.value;
  if (g.gene === 'hook') {
    const b = state.db.briefs.at(-1);
    return b?.hooks[g.value] ? `#${g.value + 1} ${b.hooks[g.value].onScreen}` : `#${g.value + 1}`;
  }
  if (g.gene === 'length') return `${g.value}s`;
  return String(g.value);
}
function renderGenes() {
  const el = $('#genes');
  const genes = state.genes.filter((g) => g.n > 0);
  if (!genes.length) return (el.innerHTML = '<div class="empty">Gene scores appear once trial reels have insights.</div>');
  const groups = Object.keys(GENE_NAME).map((k) => ({ k, rows: genes.filter((g) => g.gene === k).sort((a, b) => b.mean - a.mean) })).filter((g) => g.rows.length);
  const rowH = 22, gap = 16, labelW = 190;
  const H = groups.reduce((s, g) => s + 18 + g.rows.length * rowH + gap, 0);
  const W = el.clientWidth || 560;
  const lo = Math.min(-0.3, ...genes.map((g) => g.mean - 2 * g.sd)), hi = Math.max(0.3, ...genes.map((g) => g.mean + 2 * g.sd));
  const x = (v) => labelW + ((v - lo) / (hi - lo)) * (W - labelW - 16);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H + 20}`, height: H + 20, role: 'img', 'aria-label': 'Score by gene value' });
  svg.append(s('line', { class: 'zero', x1: x(0), x2: x(0), y1: 0, y2: H }));
  const z = s('text', { x: x(0), y: H + 14, 'text-anchor': 'middle', class: 'lbl-2' });
  z.textContent = 'your median';
  svg.append(z);
  let yy = 0;
  const best = Math.max(...genes.map((g) => g.mean));
  for (const g of groups) {
    const t = s('text', { x: 0, y: yy + 12, class: 'lbl-2', 'font-weight': 600 });
    t.textContent = GENE_NAME[g.k].toUpperCase();
    svg.append(t);
    yy += 18;
    for (const r of g.rows) {
      const cy = yy + rowH / 2;
      const lbl = s('text', { x: 0, y: cy + 4, class: 'lbl' });
      const name = geneValueLabel(r);
      lbl.textContent = name.length > 26 ? name.slice(0, 25) + '…' : name;
      svg.append(lbl);
      svg.append(s('line', { x1: x(r.mean - 2 * r.sd), x2: x(r.mean + 2 * r.sd), y1: cy, y2: cy, stroke: 'var(--s1)', 'stroke-width': 2, 'stroke-linecap': 'round', opacity: 0.35 }));
      svg.append(s('circle', { cx: x(r.mean), cy, r: 5, fill: 'var(--s1)', stroke: 'var(--surface)', 'stroke-width': 2 }));
      if (r.mean === best) {
        const w = s('text', { x: x(r.mean + 2 * r.sd) + 8, y: cy + 4, class: 'lbl-2' });
        w.textContent = 'leading';
        svg.append(w);
      }
      const hit = s('rect', { x: 0, y: yy, width: W, height: rowH, class: 'hit' });
      hit.addEventListener('mousemove', (e) => showTip(e, `<b>${esc(GENE_NAME[r.gene])}: ${esc(name)}</b><br>score ${fmt(r.mean)} ± ${(2 * r.sd).toFixed(2)}<br>${r.n} reel${r.n === 1 ? '' : 's'} measured`));
      hit.addEventListener('mouseleave', hideTip);
      svg.append(hit);
      yy += rowH;
    }
    yy += gap;
  }
  el.replaceChildren(svg);
}

// ───────────────────────── variants ─────────────────────────
function genomeChips(g) {
  return h('div', { class: 'genome' }, h('span', {}, `hook ${g.hook + 1}`), h('span', {}, g.pace), h('span', {}, g.captions === 'word-pop' ? 'word-pop' : g.textStyle), h('span', {}, g.open), h('span', {}, `${g.length}s`));
}
function renderVariants() {
  const el = $('#variants');
  const { db } = state;
  $('#structLegend').replaceChildren(...STRUCTS.map((st) => h('span', { style: { '--c': structColor(st) } }, h('i'), STRUCT_NAME[st])));
  if (!db.variants.length) return (el.innerHTML = `<div class="empty">No variants yet. ${mode === 'demo' ? 'Run <code>npm run engine -- demo</code>.' : 'Drop photos and videos in <code>media/inbox</code>, add a brief, then press Run generation.'}</div>`);
  const gens = [...new Set(db.variants.map((v) => v.generation))].sort((a, b) => b - a);
  el.replaceChildren(
    ...gens.map((g) => {
      const vs = db.variants.filter((v) => v.generation === g).sort((a, b) => (db.analyses[b.id]?.score ?? -9) - (db.analyses[a.id]?.score ?? -9));
      return h('div', { class: 'gen-row' }, h('h3', {}, `Generation ${g}`),
        h('div', { class: 'row' }, ...vs.map((v) => {
          const an = db.analyses[v.id];
          const total = v.props.durationInFrames;
          const thumb = v.file
            ? h('video', { src: `/out/${v.file.split('/').pop()}`, muted: '', loop: '', playsinline: '', preload: 'metadata', onmouseenter: (e) => e.target.play(), onmouseleave: (e) => e.target.pause() })
            : h('div', { class: 'story' }, v.props.segments.find((x) => x.role === 'hook')?.text ?? '');
          return h('button', { class: 'vcard', 'aria-pressed': selected === v.id ? 'true' : 'false', onclick: () => select(v.id) },
            h('div', { class: 'vthumb' }, thumb,
              h('span', { class: 'badge' }, v.status === 'live' ? (mode === 'demo' ? 'trial · sim' : 'trial · live') : v.status),
              an ? h('span', { class: 'score' }, fmt(an.score)) : null,
              h('div', { class: 'segstrip' }, ...v.props.segments.map((x) => h('i', { style: { flex: x.duration / total } })))),
            h('div', { class: 'vmeta' }, h('div', { class: 'struct', style: { '--c': structColor(v.genome.structure) } }, h('i'), STRUCT_NAME[v.genome.structure]), genomeChips(v.genome)));
        })));
    }),
  );
}

// ───────────────────────── detail: timeline + retention + findings ─────────────────────────
function select(id) {
  selected = selected === id ? null : id;
  renderVariants();
  renderDetail();
  if (selected) $('#detail').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function retentionChart(v, an) {
  const W = 760, H = 250, m = { l: 40, r: 16, t: 14, b: 58 };
  const fps = 30, D = v.props.durationInFrames / fps;
  const x = (t) => m.l + (t / D) * (W - m.l - m.r);
  const y = (p) => m.t + (1 - p) * (H - m.t - m.b);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Estimated share of viewers still watching, over the reel timeline' });
  const g = s('g', { class: 'grid axis' });
  for (const p of [0, 0.25, 0.5, 0.75, 1]) {
    g.append(s('line', { x1: m.l, x2: W - m.r, y1: y(p), y2: y(p) }));
    const t = s('text', { x: m.l - 6, y: y(p) + 4, 'text-anchor': 'end' });
    t.textContent = `${p * 100}%`;
    g.append(t);
  }
  svg.append(g);
  // segment lane under the plot (2px surface gaps between blocks)
  const laneY = H - m.b + 12;
  const segFindings = new Map();
  for (const f of an?.findings ?? []) if (f.segment) segFindings.set(f.segment, [...(segFindings.get(f.segment) ?? []), f]);
  v.props.segments.forEach((seg) => {
    const x0 = x(seg.from / fps), x1 = x((seg.from + seg.duration) / fps);
    const fs = segFindings.get(seg.label) ?? [];
    const kind = fs.some((f) => f.kind === 'weak') ? 'weak' : fs.some((f) => f.kind === 'win') ? 'win' : null;
    const rect = s('rect', { x: x0 + 1, y: laneY, width: Math.max(2, x1 - x0 - 2), height: 22, rx: 4, fill: kind === 'weak' ? 'var(--critical)' : kind === 'win' ? 'var(--good)' : 'var(--line)' });
    svg.append(rect);
    if (x1 - x0 > 46) {
      const t = s('text', { x: (x0 + x1) / 2, y: laneY + 15, 'text-anchor': 'middle', 'font-size': 11, fill: kind ? '#ffffff' : 'var(--ink)' });
      t.textContent = (kind === 'weak' ? '▼ ' : kind === 'win' ? '▲ ' : '') + seg.label;
      svg.append(t);
    }
    const hit = s('rect', { x: x0, y: laneY - 4, width: x1 - x0, height: 30, class: 'hit' });
    hit.addEventListener('mousemove', (e) => showTip(e, `<b>${esc(seg.label)}</b> · ${(seg.from / fps).toFixed(1)}–${((seg.from + seg.duration) / fps).toFixed(1)}s<br>“${esc(seg.text)}”<br>${seg.media.length} shot(s)${fs.length ? '<br>' + fs.map((f) => (f.kind === 'win' ? '▲ ' : '▼ ') + esc(f.title)).join('<br>') : ''}`));
    hit.addEventListener('mouseleave', hideTip);
    svg.append(hit);
  });
  const tl = s('text', { x: m.l, y: H - 6, class: 'lbl-2' });
  tl.textContent = '0s';
  const tr = s('text', { x: W - m.r, y: H - 6, class: 'lbl-2', 'text-anchor': 'end' });
  tr.textContent = `${D.toFixed(1)}s`;
  svg.append(tl, tr);

  if (an) {
    const pts = an.survival;
    const area = `M${x(0)} ${y(0)} ` + pts.map((p) => `L${x(p.t)} ${y(p.s)}`).join(' ') + ` L${x(D)} ${y(0)} Z`;
    svg.append(s('path', { d: area, fill: 'var(--s1)', opacity: 0.12 }));
    svg.append(s('path', { d: pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t)} ${y(p.s)}`).join(' '), fill: 'none', stroke: 'var(--s1)', 'stroke-width': 2 }));
    // exit marker
    if (an.exitSec < D * 0.98) {
      svg.append(s('line', { x1: x(an.exitSec), x2: x(an.exitSec), y1: m.t, y2: H - m.b, stroke: 'var(--ink)', 'stroke-dasharray': '3 3' }));
      const t = s('text', { x: x(an.exitSec) + 6, y: m.t + 12, class: 'lbl' });
      t.textContent = `avg viewer leaves · ${an.exitSec.toFixed(1)}s`;
      svg.append(t);
    }
    const cross = s('g', { opacity: 0 });
    const cl = s('line', { y1: m.t, y2: H - m.b, stroke: 'var(--ink-2)' });
    const cd = s('circle', { r: 4, fill: 'var(--s1)', stroke: 'var(--surface)', 'stroke-width': 2 });
    cross.append(cl, cd);
    svg.append(cross);
    const hit = s('rect', { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, class: 'hit' });
    hit.addEventListener('mousemove', (e) => {
      const bx = svg.getBoundingClientRect();
      const t = Math.max(0, Math.min(D, (((e.clientX - bx.left) / bx.width) * W - m.l) / (W - m.l - m.r) * D));
      const p = pts.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
      cl.setAttribute('x1', x(p.t)); cl.setAttribute('x2', x(p.t));
      cd.setAttribute('cx', x(p.t)); cd.setAttribute('cy', y(p.s));
      cross.setAttribute('opacity', 1);
      const seg = v.props.segments.find((sg) => p.t * fps >= sg.from && p.t * fps < sg.from + sg.duration) ?? v.props.segments.at(-1);
      showTip(e, `<b>${p.t.toFixed(1)}s · ${esc(seg.label)}</b><br>~${Math.round(p.s * 100)}% still watching (est.)`);
    });
    hit.addEventListener('mouseleave', () => (cross.setAttribute('opacity', 0), hideTip()));
    svg.append(hit);
  } else {
    const t = s('text', { x: W / 2, y: H / 2 - 20, 'text-anchor': 'middle', class: 'lbl-2' });
    t.textContent = 'Retention appears after this reel has insights';
    svg.append(t);
  }
  return svg;
}

// ───────────────────────── manual mode: post from the app, type the numbers in ─────────────────────────
const manualMode = () => mode === 'live' && !state.igConnected;
const FIELDS = [
  ['views', 'Views', 'views'], ['reach', 'Accounts reached', 'reach'], ['likes', 'Likes', 'likes'], ['comments', 'Comments', 'comments'],
  ['shares', 'Shares', 'shares'], ['saved', 'Saves', 'saved'], ['avgWatchSec', 'Avg watch time (s)', null], ['skipRate', 'Skip rate (%)', null],
];
async function post(url, body, msgEl) {
  msgEl.textContent = 'Saving…';
  msgEl.className = 'msg';
  const r = await fetch(`${url}?mode=${mode}`, { method: 'POST', body: JSON.stringify(body) });
  if (!r.ok) {
    msgEl.textContent = await r.text();
    msgEl.className = 'msg err';
    return false;
  }
  refresh();
  return true;
}
function manualPanel(v, brief, m) {
  if (!manualMode() || !v.file) return null;
  const msg = h('span', { class: 'msg', role: 'status' });
  if (v.status !== 'live') {
    const cap = h('textarea', { readonly: '', rows: 4 }, brief?.caption ?? '');
    const link = h('input', { type: 'url', placeholder: 'Reel link (optional): https://www.instagram.com/reel/…' });
    return h('div', { class: 'manual' },
      h('h3', {}, 'Post it yourself'),
      h('ol', {},
        h('li', {}, h('a', { class: 'btnlink', href: `/out/${v.file.split('/').pop()}`, download: `${v.id}.mp4` }, '↓ Download the reel'), ' and send it to your phone (AirDrop works).'),
        h('li', {}, 'Copy the caption: ', h('button', { class: 'ghost', onclick: (e) => { navigator.clipboard?.writeText(cap.value); e.target.textContent = 'Copied ✓'; } }, 'Copy caption'), cap),
        h('li', {}, 'In Instagram: ', h('b', {}, '+ → Reel'), ', pick the video, paste the caption, then turn on ', h('b', {}, 'Trial'), ' before you share. It goes to non-followers only.'),
        h('li', {}, 'Then tell the engine: ', link, h('button', { class: 'primary', onclick: () => post('/api/variant/posted', { id: v.id, link: link.value.trim() || undefined }, msg) }, 'Mark as posted'), msg)));
  }
  const inputs = {};
  const val = (k) => (k === 'avgWatchSec' ? (m?.ig_reels_avg_watch_time !== undefined ? m.ig_reels_avg_watch_time / 1000 : '') : k === 'skipRate' ? (m?.skip_rate !== undefined ? Math.round(m.skip_rate * 1000) / 10 : '') : (m?.[k] ?? ''));
  const hrs = v.postedAt ? (Date.now() - Date.parse(v.postedAt)) / 36e5 : 0;
  return h('div', { class: 'manual' },
    h('h3', {}, m ? 'Update the numbers' : 'Enter the numbers from Instagram'),
    h('p', { class: 'sub' }, 'In the app, open the reel → ', h('b', {}, 'View insights'), '. Best read 24–72 h after posting', hrs > 0 && hrs < 24 ? ` (posted ${Math.round(hrs)} h ago, numbers are still moving)` : '', '. You can enter them again later; the newest numbers count.',
      m?.source === 'manual' ? ` Last entered ${new Date(m.at).toLocaleString()}.` : ''),
    h('form', { class: 'mform', onsubmit: (e) => {
      e.preventDefault();
      const metrics = Object.fromEntries(Object.entries(inputs).filter(([, i]) => i.value.trim() !== '').map(([k, i]) => [k, Number(i.value)]));
      post('/api/variant/metrics', { id: v.id, metrics }, msg);
    } },
      ...FIELDS.map(([k, label]) => h('label', {}, h('span', {}, label), (inputs[k] = h('input', { type: 'number', min: '0', step: k === 'avgWatchSec' || k === 'skipRate' ? '0.1' : '1', inputmode: 'decimal', value: val(k) })))),
      h('div', { class: 'mactions' }, h('button', { class: 'primary', type: 'submit' }, 'Save & analyze'), msg)));
}

function renderDetail() {
  const el = $('#detail');
  // don't wipe a form you're typing in when the engine pushes an update
  if (el.contains(document.activeElement) && document.activeElement.matches('input, textarea')) return;
  const v = state.db.variants.find((x) => x.id === selected);
  if (!v) return (el.hidden = true);
  el.hidden = false;
  const an = state.db.analyses[v.id];
  const m = state.db.metrics[v.id]?.at(-1);
  const brief = state.db.briefs.find((b) => b.id === v.briefId);
  const kpi = (k, val) => h('div', { class: 'kpi' }, h('div', { class: 'v' }, val), h('div', { class: 'k' }, k));
  const pct = (x) => `${(x * 100).toFixed(x < 0.01 ? 2 : 1)}%`;
  el.replaceChildren(
    h('div', { class: 'card-head' },
      h('div', {}, h('h2', {}, `${STRUCT_NAME[v.genome.structure]} · ${v.id}`), h('p', { class: 'sub' }, `Generation ${v.generation} · hook “${brief?.hooks[v.genome.hook]?.onScreen ?? ''}”`), h('p', { class: 'rationale' }, `Why it exists: ${v.rationale}`)),
      h('div', { class: 'links' }, v.permalink ? h('a', { href: v.permalink, target: '_blank', rel: 'noopener' }, 'Open on Instagram ↗') : null)),
    h('div', { class: 'detail-grid' },
      h('div', { class: 'detail-video' }, v.file ? h('video', { src: `/out/${v.file.split('/').pop()}`, controls: '', playsinline: '', loop: '' }) : h('div', { class: 'empty' }, 'Not rendered yet')),
      h('div', {},
        manualPanel(v, brief, m),
        m ? h('div', { class: 'kpis' },
          kpi('Score vs median', an ? fmt(an.score) : '–'),
          kpi('Views', (m.views ?? 0).toLocaleString()),
          kpi('Reach', (m.reach ?? 0).toLocaleString()),
          kpi('Avg watch', `${((m.ig_reels_avg_watch_time ?? 0) / 1000).toFixed(1)}s`),
          m.skip_rate !== undefined ? kpi('Skipped in 3s', pct(m.skip_rate)) : null,
          kpi('Completion', an ? pct(an.completion) : '–'),
          kpi('Shares / reach', an ? pct(an.rates.shareRate) : '–'),
          kpi('Saves / reach', an ? pct(an.rates.saveRate) : '–'),
        ) : null,
        h('h3', {}, 'Where viewers leave (estimated) · on the reel’s own timeline'),
        retentionChart(v, an),
        h('h3', { style: { marginTop: '16px' } }, 'Weak spots & winning points'),
        an?.findings.length
          ? h('ul', { class: 'findings' }, ...an.findings.map((f) => h('li', { class: f.kind }, h('span', { class: 'ic', 'aria-hidden': 'true' }, f.kind === 'win' ? '▲' : '▼'), h('div', {}, h('b', {}, h('span', { class: 'tag' }, f.kind === 'win' ? 'WIN' : 'WEAK'), f.title), h('span', { class: 'd' }, f.detail)))))
          : h('div', { class: 'empty' }, 'No findings yet.'),
      ),
    ),
  );
}

// ───────────────────────── top bar, actions, data ─────────────────────────
function renderTop() {
  const { db, igConnected, busy } = state;
  $('#account').innerHTML = mode === 'demo' ? 'Simulated account' : igConnected ? `<b>@${esc(db.account.username ?? 'connected')}</b>${db.account.followers ? ` · ${db.account.followers.toLocaleString()} followers` : ''}` : 'Instagram not connected';
  $('#demoBanner').hidden = mode !== 'demo';
  for (const b of document.querySelectorAll('.seg button')) b.setAttribute('aria-selected', String(b.dataset.mode === mode));
  for (const b of document.querySelectorAll('#actions button')) b.disabled = Boolean(busy) || (mode === 'demo' && b.dataset.cmd !== 'cycle' && b.dataset.cmd !== 'analyze');
  const waiting = db.variants.filter((v) => v.status === 'rendered').length;
  $('#approveBtn').textContent = manualMode()
    ? (waiting ? `Post ${waiting} by hand →` : 'Post by hand')
    : waiting ? `Approve & post ${waiting} trial${waiting > 1 ? 's' : ''}` : 'Approve & post trials';
  if (!waiting) $('#approveBtn').disabled = true;
  $('#busy').textContent = busy ? `running: ${busy}` : '';
  $('#captionAsk').hidden = mode === 'demo' || Boolean(db.settings?.captions);
}
for (const b of document.querySelectorAll('#captionAsk button'))
  b.addEventListener('click', async () => {
    await fetch(`/api/settings?mode=${mode}`, { method: 'POST', body: JSON.stringify({ captions: b.dataset.cap }) });
    refresh();
  });

async function refresh() {
  state = await (await fetch(`/api/state?mode=${mode}`)).json();
  renderPipeline();
  renderTop();
  renderGenChart();
  renderGenes();
  renderVariants();
  renderDetail();
}

for (const b of document.querySelectorAll('.seg button'))
  b.addEventListener('click', () => {
    mode = b.dataset.mode;
    history.replaceState(null, '', mode === 'demo' ? '?mode=demo' : '/');
    selected = null;
    refresh();
  });

for (const b of document.querySelectorAll('#actions button'))
  b.addEventListener('click', async () => {
    if (b.id === 'approveBtn' && manualMode()) {
      // no Meta token: open the first reel waiting to be posted
      const next = state.db.variants.find((v) => v.status === 'rendered');
      if (next) select(next.id);
      return;
    }
    const body = { cmd: mode === 'demo' && b.dataset.cmd === 'cycle' ? 'demo' : b.dataset.cmd, approve: Boolean(b.dataset.approve), rounds: 1 };
    if (body.cmd === 'publish' && !confirm('Post the rendered variants to Instagram as Trial Reels? They will be shown to non-followers.')) return;
    const r = await fetch(`/api/run?mode=${mode}`, { method: 'POST', body: JSON.stringify(body) });
    if (!r.ok) alert((await r.json().catch(() => ({}))).error ?? 'failed');
    refresh();
  });

let pending;
const es = new EventSource('/events');
es.onmessage = (msg) => {
  const e = JSON.parse(msg.data);
  if (e.type === 'agent') setAgent(e);
  else if (e.type === 'log') logLine(e);
  else if (e.type === 'handoff') animateHandoff(e.from, e.to, e.what);
  else if (e.type === 'db') {
    clearTimeout(pending);
    pending = setTimeout(refresh, 250);
  }
};

refresh();
