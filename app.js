/* AriTube — a tiny YouTube for physics & maths lectures.
   Data: window.CATALOG (data/catalog.js, built by tools/build_catalog.py).
   Personal state (progress, watch later, followed researchers, additions) lives in localStorage. */
(() => {
'use strict';

const SITE_NAME = 'AriTube';
// Optional: a YouTube Data API v3 key restricted to this site's domain (see README). Lets "Find more on YouTube"
// work for everyone without entering a key in Settings.
const DEFAULT_API_KEY = '';
const CAT = window.CATALOG || { topics: [], researchers: [], series: [], videos: [] };
const KEY = 'aritube:state';
const PAGE = 48;

/* ---------------- persistence ---------------- */
const defaults = () => ({ progress: {}, watched: {}, later: [], hidden: [], follow: {}, userResearchers: [], userVideos: [], apiKey: '', autoplay: true });
let S;
try { S = Object.assign(defaults(), JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { S = defaults(); }
if (!S.apiKey && DEFAULT_API_KEY) S.apiKey = DEFAULT_API_KEY;
let saveTimer;
const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} }, 150); };

/* ---------------- helpers ---------------- */
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDur = s => { if (!s) return ''; s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };
const fmtViews = n => !n ? '' : n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M views' : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'K views' : n + ' views';
const thumb = id => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
const hash = str => { let h = 0; for (const c of str) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); };
const initials = name => name.split(/[\s-]+/).filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase();
const avatar = (name, cls = '') => `<span class="avatar ${cls}" style="background:hsl(${hash(name) % 360} 45% 46%)">${esc(initials(name))}</span>`;
const seeded = seed => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const shuffle = (arr, rnd = Math.random) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const today = () => Number(new Date().toISOString().slice(0, 10).replace(/-/g, ''));
const parseYT = s => { s = (s || '').trim(); const m = s.match(/(?:v=|youtu\.be\/|embed\/|shorts\/|live\/)([\w-]{11})/) || s.match(/^([\w-]{11})$/); return m ? m[1] : null; };
const slug = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const toast = msg => { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 2200); };

/* ---------------- model ---------------- */
let V = [], VMAP = new Map(), RES = [], RMAP = new Map(), SERIES = new Map(), TOPICS = new Map();
const LEVELS = { intro: 'Fundamental', grad: 'Grad', research: 'Research' };

function matchStrings(r) { return (r.match && r.match.length ? r.match : [r.name]).map(s => s.toLowerCase()); }

function rebuild() {
  TOPICS = new Map(CAT.topics.map(t => [t.id, t]));
  RES = CAT.researchers.map(r => ({ ...r, builtin: true })).concat(S.userResearchers.map(r => ({ ...r, tier: 'mine', builtin: false })));
  RMAP = new Map(RES.map(r => [r.id, r]));
  SERIES = new Map(CAT.series.map(s => [s.id, s]));
  const hidden = new Set(S.hidden);
  const all = CAT.videos.map(v => ({ ...v, researchers: v.researchers.slice() }))
    .concat(S.userVideos.filter(u => !CAT.videos.some(v => v.id === u.id)).map(u => ({ topics: ['talks'], researchers: [], level: 'research', lang: 'en', ...u, user: true })));
  // tag with researchers the user added (and builtin ones, for user-added videos)
  const userRes = RES.filter(r => !r.builtin);
  for (const v of all) {
    const t = (v.title || '').toLowerCase();
    for (const r of (v.user ? RES : userRes)) {
      if (!v.researchers.includes(r.id) && matchStrings(r).some(m => t.includes(m))) v.researchers.push(r.id);
    }
  }
  V = all.filter(v => !hidden.has(v.id));
  VMAP = new Map(all.map(v => [v.id, v]));
}
const isFollowed = r => S.follow[r.id] !== undefined ? S.follow[r.id] : true;
const prog = id => { const p = S.progress[id]; return p && p.d ? Math.min(1, p.t / p.d) : 0; };
const isWatched = id => !!S.watched[id] || prog(id) > 0.92;

/* ---------------- filters ---------------- */
const F = { level: 'all', len: 'all', unwatched: false, italian: false, sort: 'default' };
function applyFilters(list) {
  return list.filter(v =>
    (F.level === 'all' || v.level === F.level) &&
    (F.len === 'all' || (F.len === 'short' ? v.duration < 1800 : F.len === 'mid' ? v.duration >= 1800 && v.duration < 5400 : v.duration >= 5400)) &&
    (!F.unwatched || !isWatched(v.id)) &&
    (!F.italian || v.lang === 'it'));
}
function sortList(list, mode = F.sort) {
  if (mode === 'views') return list.slice().sort((a, b) => (b.views || 0) - (a.views || 0));
  if (mode === 'short') return list.slice().sort((a, b) => (a.duration || 0) - (b.duration || 0));
  if (mode === 'long') return list.slice().sort((a, b) => (b.duration || 0) - (a.duration || 0));
  if (mode === 'shuffle') return shuffle(list);
  return list;
}
function chipsHTML() {
  const c = (group, val, label) => `<button class="chip ${F[group] === val ? 'on' : ''}" data-f="${group}" data-v="${val}">${label}</button>`;
  const t = (group, label) => `<button class="chip ${F[group] ? 'on' : ''}" data-f="${group}" data-toggle="1">${label}</button>`;
  return `<div class="chips">
    ${c('level', 'all', 'All levels')}${c('level', 'intro', 'Fundamental')}${c('level', 'grad', 'Grad')}${c('level', 'research', 'Research')}
    <span class="chip-sep"></span>
    ${c('len', 'short', 'Under 30 min')}${c('len', 'mid', '30–90 min')}${c('len', 'long', '90+ min')}
    <span class="chip-sep"></span>
    ${t('unwatched', 'Unwatched')}${t('italian', '🇮🇹 Italiano')}
    <span class="chip-sep"></span>
    ${c('sort', 'default', 'Curated order')}${c('sort', 'views', 'Most viewed')}${c('sort', 'short', 'Shortest')}${c('sort', 'shuffle', 'Shuffle')}
  </div>`;
}
document.addEventListener('click', e => {
  const b = e.target.closest('.chip[data-f]'); if (!b) return;
  const g = b.dataset.f;
  if (b.dataset.toggle) F[g] = !F[g];
  else F[g] = (F[g] === b.dataset.v && g !== 'sort') ? 'all' : b.dataset.v;
  render();
});

/* ---------------- cards ---------------- */
function videoMeta(v) {
  const rs = v.researchers.map(id => RMAP.get(id)).filter(Boolean);
  const who = rs.length ? rs.slice(0, 2).map(r => `<a href="#/researcher/${r.id}">${esc(r.name)}</a>`).join(', ') : esc(v.channel || '');
  return { rs, who };
}
function cardHTML(v, opts = {}) {
  const { rs, who } = videoMeta(v);
  const p = prog(v.id), s = v.series && SERIES.get(v.series);
  const sub = [opts.hideWho ? esc(v.channel || '') : who, fmtViews(v.views)].filter(Boolean).join(' · ');
  const href = `#/watch/${v.id}${opts.list ? `?list=${opts.list}` : ''}`;
  return `<article class="card" data-id="${v.id}">
    <a class="thumb" href="${href}">
      <img loading="lazy" src="${thumb(v.id)}" alt="">
      <span class="badge-tl">${v.pick ? '<span class="pick">★ Pick</span>' : ''}${s ? `<span>Part ${v.part}/${s.videos.length}</span>` : ''}${v.lang === 'it' ? '<span>IT</span>' : ''}${isWatched(v.id) ? '<span>✓ Watched</span>' : ''}</span>
      ${v.duration ? `<span class="badge-dur">${fmtDur(v.duration)}</span>` : ''}
      ${p > 0.02 && !isWatched(v.id) ? `<span class="progress"><i style="width:${(p * 100).toFixed(1)}%"></i></span>` : ''}
    </a>
    <div class="card-body">
      ${rs[0] ? `<a href="#/researcher/${rs[0].id}" title="${esc(rs[0].name)}">${avatar(rs[0].name)}</a>` : avatar(v.channel || '?')}
      <div class="card-text">
        <a href="${href}" class="card-title" title="${esc(v.title)}">${esc(v.title)}</a>
        <div class="card-meta">${sub}</div>
        ${s && !opts.inSeries ? `<div class="card-meta"><a href="#/series/${s.id}">${esc(s.title)}</a></div>` : ''}
      </div>
      <button class="card-menu" data-menu="${v.id}" aria-label="More actions"><svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/></svg></button>
    </div>
  </article>`;
}
function seriesCardHTML(s) {
  const vs = s.videos.map(id => VMAP.get(id)).filter(Boolean);
  const done = vs.filter(v => isWatched(v.id)).length;
  const total = vs.reduce((a, v) => a + (v.duration || 0), 0);
  const first = vs.find(v => !isWatched(v.id)) || vs[0];
  if (!first) return '';
  return `<article class="card series-card">
    <a class="thumb" href="#/series/${s.id}">
      <img loading="lazy" src="${thumb(vs[0].id)}" alt="">
      <span class="series-count">${vs.length}<small>${s.kind === 'conference' ? 'talks' : 'lectures'}</small></span>
    </a>
    <div class="card-text">
      <a href="#/series/${s.id}" class="card-title">${esc(s.title)}</a>
      <div class="card-meta">${esc(TOPICS.get(s.topic)?.name || '')} · ${LEVELS[s.level] || ''} · ${Math.round(total / 3600)}h${done ? ` · ${done}/${vs.length} watched` : ''}</div>
    </div>
  </article>`;
}
function gridHTML(list, opts = {}) {
  if (!list.length) return `<div class="empty"><h3>Nothing here yet</h3><p>${opts.empty || 'Try removing a filter.'}</p></div>`;
  const n = opts.limit || PAGE;
  return `<div class="grid">${list.slice(0, n).map(v => cardHTML(v, opts)).join('')}</div>
    ${list.length > n ? `<div class="more-wrap"><button class="pill-btn" data-more="${n + PAGE}">Show more (${list.length - n} left)</button></div>` : ''}`;
}
let moreLimit = PAGE;
document.addEventListener('click', e => { const b = e.target.closest('[data-more]'); if (b) { moreLimit = +b.dataset.more; render(true); } });

/* card "⋮" menu */
document.addEventListener('click', e => {
  const old = $('.popover'); const btn = e.target.closest('[data-menu]');
  if (old && !e.target.closest('.popover')) old.remove();
  if (!btn) return;
  e.preventDefault();
  const id = btn.dataset.menu, inLater = S.later.includes(id), v = VMAP.get(id);
  const pop = document.createElement('div'); pop.className = 'popover';
  pop.innerHTML = `
    <button data-act="later">${inLater ? 'Remove from Watch later' : 'Save to Watch later'}</button>
    <button data-act="watched">${isWatched(id) ? 'Mark as unwatched' : 'Mark as watched'}</button>
    <button data-act="yt">Open on YouTube</button>
    <button data-act="hide">${v && v.user ? 'Remove from my additions' : 'Hide this video'}</button>`;
  document.body.appendChild(pop);
  const r = btn.getBoundingClientRect();
  pop.style.top = Math.min(r.bottom + 4, innerHeight - pop.offsetHeight - 8) + 'px';
  pop.style.left = Math.max(8, r.right - pop.offsetWidth) + 'px';
  pop.addEventListener('click', ev => { const a = ev.target.closest('[data-act]'); if (!a) return; videoAction(a.dataset.act, id); pop.remove(); });
});
function videoAction(act, id) {
  const v = VMAP.get(id);
  if (act === 'later') { const i = S.later.indexOf(id); i >= 0 ? S.later.splice(i, 1) : S.later.unshift(id); toast(i >= 0 ? 'Removed from Watch later' : 'Saved to Watch later'); }
  if (act === 'watched') { if (isWatched(id)) { delete S.watched[id]; delete S.progress[id]; toast('Marked as unwatched'); } else { S.watched[id] = Date.now(); toast('Marked as watched'); } }
  if (act === 'yt') { window.open(`https://www.youtube.com/watch?v=${id}`, '_blank', 'noopener'); return; }
  if (act === 'hide') {
    if (v && v.user) { S.userVideos = S.userVideos.filter(u => u.id !== id); toast('Removed'); }
    else { S.hidden.push(id); toast('Hidden — undo it in Library'); }
    rebuild();
  }
  save(); render(true);
}

/* ---------------- sidebar ---------------- */
let showAllRes = false;
function sidebar() {
  const route = location.hash || '#/';
  const L = (href, icon, label, count) => `<a class="side-link ${route === href || (href !== '#/' && route.startsWith(href + '?')) ? 'active' : ''}" href="${href}">${icon}<span class="label">${label}</span>${count != null ? `<span class="count">${count}</span>` : ''}</a>`;
  const I = d => `<svg viewBox="0 0 24 24">${d}</svg>`;
  const followed = RES.filter(isFollowed);
  const resCount = id => V.filter(v => v.researchers.includes(id)).length;
  const shownRes = showAllRes ? followed : followed.slice(0, 8);
  const inProgress = Object.keys(S.progress).filter(id => VMAP.has(id) && !isWatched(id)).length;
  $('#sidebar').innerHTML = `
    <div class="side-section">
      ${L('#/', I('<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>'), 'Home')}
      ${L('#/picks', I('<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>'), 'Picks for Ari', V.filter(v => v.pick).length)}
      ${L('#/series', I('<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M7 21h10"/>'), 'Courses & schools', CAT.series.length)}
      ${L('#/all', I('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>'), 'Everything', V.length)}
      ${L('#/library', I('<path d="M12 8v4l3 2"/><circle cx="12" cy="12" r="9"/>'), 'Library', inProgress + S.later.length || null)}
    </div>
    <div class="side-section">
      <div class="side-title">Topics</div>
      ${CAT.topics.filter(t => V.some(v => v.topics.includes(t.id))).map(t => L(`#/topic/${t.id}`, `<span class="avatar" style="background:hsl(${hash(t.id) % 360} 40% 50%)">${esc(t.name[0])}</span>`, esc(t.name), V.filter(v => v.topics.includes(t.id)).length)).join('')}
    </div>
    <div class="side-section">
      <div class="side-title">Researchers <button data-open="researchers">Manage</button></div>
      ${shownRes.map(r => L(`#/researcher/${r.id}`, avatar(r.name), esc(r.name), resCount(r.id))).join('')}
      ${followed.length > 8 ? `<button class="side-more" data-toggle-res>${showAllRes ? 'Show fewer' : `Show ${followed.length - 8} more`}</button>` : ''}
      <a class="side-link" href="#" data-open="add-researcher">${I('<path d="M12 5v14M5 12h14"/>')}<span class="label">Add researcher</span></a>
      <a class="side-link" href="#" data-open="add-video">${I('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 9v6M9 12h6"/>')}<span class="label">Add a video</span></a>
    </div>
    <div class="side-section">
      ${L('#/about', I('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>'), 'About')}
    </div>`;
}
document.addEventListener('click', e => {
  if (e.target.closest('[data-toggle-res]')) { showAllRes = !showAllRes; sidebar(); }
  const o = e.target.closest('[data-open]'); if (o) { e.preventDefault(); openModal(o.dataset.open, o.dataset.arg); }
});

/* ---------------- pages ---------------- */
const main = () => $('#main');
function setTitle(t) { document.title = t ? `${t} · ${SITE_NAME}` : SITE_NAME; }

function pageHome() {
  setTitle('');
  const cont = Object.entries(S.progress).filter(([id]) => VMAP.has(id) && !isWatched(id) && prog(id) > 0.02).sort((a, b) => b[1].ts - a[1].ts).map(([id]) => VMAP.get(id));
  const later = S.later.map(id => VMAP.get(id)).filter(Boolean);
  const simons = ['simons-2026', 'simons-2025'].flatMap(id => SERIES.get(id)?.videos || []).map(id => VMAP.get(id)).filter(Boolean);
  const series = shuffle(CAT.series, seeded(today())).slice(0, 8);
  const rnd = seeded(today() + 7);
  const feed = applyFilters(sortList(shuffle(V.filter(v => v.pick), rnd).concat(shuffle(V.filter(v => !v.pick), rnd))));
  main().innerHTML = `
    ${chipsHTML()}
    ${cont.length ? `<div class="row-title"><h2>Continue watching</h2><a href="#/library">Library</a></div><div class="shelf">${cont.slice(0, 12).map(v => cardHTML(v)).join('')}</div>` : ''}
    ${later.length ? `<div class="row-title"><h2>Watch later</h2><a href="#/library">See all</a></div><div class="shelf">${later.slice(0, 12).map(v => cardHTML(v)).join('')}</div>` : ''}
    ${simons.length ? `<div class="row-title"><h2>Simons Collaboration on Celestial Holography</h2><a href="#/series/simons-2026">All talks</a></div><div class="shelf">${simons.map(v => cardHTML(v, { hideWho: false })).join('')}</div>` : ''}
    <div class="row-title"><h2>Courses & schools</h2><a href="#/series">See all ${CAT.series.length}</a></div>
    <div class="shelf">${series.map(seriesCardHTML).join('')}</div>
    <div class="row-title"><h2>Today's selection</h2></div>
    ${gridHTML(feed, { limit: moreLimit })}`;
}
function pageList(title, sub, list, opts = {}) {
  setTitle(title);
  main().innerHTML = `${chipsHTML()}
    <div class="page-head"><div><h1>${esc(title)}</h1>${sub ? `<div class="sub">${sub}</div>` : ''}</div>${opts.actions || ''}</div>
    ${gridHTML(applyFilters(sortList(list)), { limit: moreLimit, ...opts })}`;
}
function pageTopic(id) {
  const t = TOPICS.get(id); if (!t) return notFound();
  const list = V.filter(v => v.topics.includes(id));
  const ser = CAT.series.filter(s => s.topic === id);
  setTitle(t.name);
  main().innerHTML = `${chipsHTML()}
    <div class="page-head"><div><h1>${esc(t.name)}</h1><div class="sub">${list.length} videos · ${list.filter(v => v.pick).length} picks</div></div></div>
    ${ser.length ? `<div class="row-title"><h2>Courses & schools</h2></div><div class="shelf">${ser.map(seriesCardHTML).join('')}</div>` : ''}
    <div class="row-title"><h2>All videos</h2></div>
    ${gridHTML(applyFilters(sortList(list)), { limit: moreLimit })}`;
}
function pageSeriesIndex() {
  setTitle('Courses & schools');
  const groups = CAT.topics.map(t => [t, CAT.series.filter(s => s.topic === t.id)]).filter(g => g[1].length);
  main().innerHTML = `<div class="page-head"><div><h1>Courses & schools</h1><div class="sub">Lecture series in order — summer schools, courses and conferences.</div></div></div>
    ${groups.map(([t, ss]) => `<div class="row-title"><h2>${esc(t.name)}</h2></div><div class="grid" style="margin-bottom:32px">${ss.map(seriesCardHTML).join('')}</div>`).join('')}`;
}
function pageSeries(id) {
  const s = SERIES.get(id); if (!s) return notFound();
  const vs = s.videos.map(x => VMAP.get(x)).filter(Boolean);
  const next = vs.find(v => !isWatched(v.id)) || vs[0];
  const total = vs.reduce((a, v) => a + (v.duration || 0), 0);
  setTitle(s.title);
  main().innerHTML = `<div class="page-head"><div><h1>${esc(s.title)}</h1>
      <div class="sub">${vs.length} ${s.kind === 'conference' ? 'talks' : 'lectures'} · ${Math.round(total / 3600)} hours · ${esc(TOPICS.get(s.topic)?.name || '')} · ${LEVELS[s.level]}</div></div>
      ${next ? `<a class="pill-btn primary" style="display:inline-flex;align-items:center;height:40px" href="#/watch/${next.id}?list=${s.id}">${vs.some(v => isWatched(v.id)) ? 'Continue' : 'Play all'}</a>` : ''}</div>
    <div class="grid">${vs.map(v => cardHTML(v, { list: s.id, inSeries: true })).join('')}</div>`;
}
function pageResearcher(id) {
  const r = RMAP.get(id); if (!r) return notFound();
  const list = V.filter(v => v.researchers.includes(id));
  const ser = CAT.series.filter(s => s.videos.some(x => VMAP.get(x)?.researchers.includes(id)));
  setTitle(r.name);
  const f = isFollowed(r);
  main().innerHTML = `${chipsHTML()}
    <div class="page-head">
      <div class="hero-res">${avatar(r.name)}<div><h1>${esc(r.name)}</h1><div class="sub">${list.length} ${list.length === 1 ? 'talk' : 'talks & lectures'}${r.builtin ? '' : ' · added by you'}</div></div></div>
      <div class="watch-actions">
        <button class="pill-btn ${f ? '' : 'primary'}" data-follow="${r.id}">${f ? 'Following ✓' : 'Follow'}</button>
        ${S.apiKey ? `<button class="pill-btn" data-open="find" data-arg="${r.id}">Find more on YouTube</button>` : ''}
        ${!r.builtin ? `<button class="pill-btn" data-remove-res="${r.id}">Remove</button>` : ''}
      </div>
    </div>
    ${ser.length ? `<div class="row-title"><h2>Courses & schools</h2></div><div class="shelf">${ser.map(seriesCardHTML).join('')}</div><div class="row-title"><h2>All talks</h2></div>` : ''}
    ${gridHTML(applyFilters(sortList(list)), { limit: moreLimit, empty: S.apiKey ? 'Use “Find more on YouTube” to search for their talks, or add videos by link.' : 'Add their talks with “Add a video” (paste a YouTube link) — they’ll be tagged automatically.' })}`;
}
document.addEventListener('click', e => {
  const f = e.target.closest('[data-follow]');
  if (f) { const r = RMAP.get(f.dataset.follow); S.follow[r.id] = !isFollowed(r); save(); render(true); }
  const rm = e.target.closest('[data-remove-res]');
  if (rm && confirm('Remove this researcher? Their videos stay in the catalog.')) { S.userResearchers = S.userResearchers.filter(r => r.id !== rm.dataset.removeRes); save(); rebuild(); location.hash = '#/'; }
});
function pageSearch(q) {
  setTitle(`Search: ${q}`);
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = v => `${v.title} ${v.channel} ${v.researchers.map(id => RMAP.get(id)?.name).join(' ')} ${v.series ? SERIES.get(v.series)?.title : ''} ${v.topics.map(t => TOPICS.get(t)?.name).join(' ')}`.toLowerCase();
  const list = V.filter(v => { const h = hay(v); return terms.every(t => h.includes(t)); });
  const ser = CAT.series.filter(s => terms.every(t => s.title.toLowerCase().includes(t)));
  const res = RES.filter(r => terms.every(t => r.name.toLowerCase().includes(t)));
  main().innerHTML = `${chipsHTML()}
    <div class="page-head"><div><h1>“${esc(q)}”</h1><div class="sub">${list.length} videos</div></div></div>
    ${res.length ? `<div class="watch-actions" style="margin-bottom:20px">${res.map(r => `<a class="res-chip" href="#/researcher/${r.id}">${avatar(r.name)}${esc(r.name)}</a>`).join('')}</div>` : ''}
    ${ser.length ? `<div class="shelf">${ser.map(seriesCardHTML).join('')}</div>` : ''}
    ${gridHTML(applyFilters(sortList(list)), { limit: moreLimit, empty: 'No matches. You can add a video by link from the sidebar.' })}`;
}
function pageLibrary() {
  setTitle('Library');
  const byTs = obj => Object.entries(obj).sort((a, b) => (b[1].ts || b[1]) - (a[1].ts || a[1])).map(([id]) => VMAP.get(id)).filter(Boolean);
  const cont = byTs(S.progress).filter(v => !isWatched(v.id) && prog(v.id) > 0.02);
  const later = S.later.map(id => VMAP.get(id)).filter(Boolean);
  const hist = byTs(Object.fromEntries(Object.entries(S.progress).map(([k, p]) => [k, p.ts]).concat(Object.entries(S.watched)))).filter(v => isWatched(v.id));
  const mine = S.userVideos.map(u => VMAP.get(u.id)).filter(Boolean);
  const hidden = S.hidden.map(id => VMAP.get(id)).filter(Boolean);
  const sec = (t, list, extra = '') => `<div class="row-title"><h2>${t} <span style="color:var(--text-3);font-weight:500">${list.length || ''}</span></h2>${extra}</div>${list.length ? `<div class="shelf">${list.map(v => cardHTML(v)).join('')}</div>` : `<p style="color:var(--text-3);margin:0 0 28px">Nothing yet.</p>`}`;
  main().innerHTML = `<div class="page-head"><div><h1>Library</h1><div class="sub">Everything here is saved in this browser.</div></div>
      <div class="watch-actions"><a class="pill-btn" style="display:inline-flex;align-items:center" href="#/review">Review catalog</a><button class="pill-btn" data-open="backup">Back up / restore</button><button class="pill-btn" data-open="settings">Settings</button></div></div>
    ${sec('Continue watching', cont)}${sec('Watch later', later)}${sec('Watched', hist)}
    ${sec('Added by you', mine, '<a href="#" data-open="add-video">Add a video</a>')}
    ${hidden.length ? `<div class="row-title"><h2>Hidden <span style="color:var(--text-3);font-weight:500">${hidden.length}</span></h2><a href="#" data-unhide>Unhide all</a></div><p style="color:var(--text-3)">${hidden.map(v => esc(v.title)).join(' · ')}</p>` : ''}`;
}
document.addEventListener('click', e => { if (e.target.closest('[data-unhide]')) { e.preventDefault(); S.hidden = []; save(); rebuild(); render(); } });

function pageAbout() {
  setTitle('About');
  const hours = Math.round(V.reduce((a, v) => a + (v.duration || 0), 0) / 3600);
  main().innerHTML = `<article class="prose">
    <h1>About ${SITE_NAME}</h1>
    <p class="lede"> The physicist Arianna's corner of Youtube: lectures, summer schools and conferences on mathematical physics and high energy physics. </p>
    <div class="stat-row">
      <div class="stat"><b>${V.length}</b><span>videos</span></div>
      <div class="stat"><b>${CAT.series.length}</b><span>courses & schools</span></div>
      <div class="stat"><b>${hours.toLocaleString()}</b><span>hours of lectures</span></div>
    </div>
    <h2>What’s inside</h2>
    <p>For now, the collection is built around the <a href="#/series/simons-2026">Simons Collaboration on Celestial Holography</a>, and extends to twistors, scattering amplitudes, quantum gravity and holography, QFT and strings, and the mathematics underneath (geometry, bundles, Lie theory, vertex algebras). There’s also a few lectures <a href="#/topic/italiano">in Italian</a>!</p>
    <p>Most of it is summer schools, lecture courses and conference talks. The researcher pages collect every talk Claude could find by: Tim Adamo, Lionel Mason, David Skinner, Andrew Strominger, Juan Maldacena, and others.</p>
    <h2>Making it yours</h2>
    <p> <a href="#" data-open="add-researcher">Add new researchers</a>, and <a href="#" data-open="add-video">paste any YouTube link</a> to add a lecture. New videos are tagged with the right researchers automatically. Progress, Watch later and your additions are saved in this browser (so it won't be the same in a different device, we can change this later). I'm not sure how this will work, also on the library there is a back-up option to download these.</p>
    <h2>Little things</h2>
    <p><b>TV mode</b> (press <kbd>T</kbd>) plays an endless shuffle of lectures. Press <kbd>N</kbd> to skip and <kbd>Esc</kbd> to leave. <kbd>/</kbd> jumps to search. Lecture series play in order, and the site remembers where you stopped.</p>
    <h2>Colophon</h2>
    <p>Inspired by Andrej Karpathy’s TristanTube. Videos are embedded from YouTube and belong to their creators and host institutions: IAS, Perimeter, GGI, ESI, ICTP, IHES, TASI, the Simons Foundation and many others. Thank you to everyone who records their lectures and puts them online.</p>
    <div class="signoff"><p>Ti Amo, Ari!</p><p class="signature">Vi</p></div>
  </article>`;
}
function pageReview() {
  setTitle('Review');
  const hidden = new Set(S.hidden);
  const row = v => `<tr class="${hidden.has(v.id) ? 'struck' : ''}"><td><img loading="lazy" src="${thumb(v.id)}" alt="" class="rv-thumb"></td>
    <td><a href="#/watch/${v.id}">${esc(v.title)}</a><div class="card-meta">${esc(v.channel || '')} · ${fmtDur(v.duration)}${v.views ? ' · ' + fmtViews(v.views) : ''}</div></td>
    <td><button class="pill-btn" data-rv="${v.id}">${hidden.has(v.id) ? 'Restore' : 'Remove'}</button></td></tr>`;
  const all = [...VMAP.values()];
  const block = (title, list) => list.length ? `<details class="rv" open><summary>${esc(title)} <span>${list.length}</span></summary><table class="res-table">${list.map(row).join('')}</table></details>` : '';
  const ser = CAT.series.map(s => block('★ ' + s.title, s.videos.map(id => VMAP.get(id)).filter(Boolean))).join('');
  const singles = block('★ Single picks', all.filter(v => v.pick && !v.series));
  const feeds = RES.map(r => block(r.name + ' — researcher feed', all.filter(v => !v.pick && v.researchers.includes(r.id)))).join('');
  main().innerHTML = `<div class="page-head"><div><h1>Review the catalog</h1><div class="sub">${hidden.size} removed so far. Removals are saved in this browser. When you're done, download a backup (Library) and they can be made permanent for everyone.</div></div>
    <div class="watch-actions"><button class="pill-btn" data-rv-collapse>Collapse all</button><button class="pill-btn primary" data-open="backup">Download backup</button></div></div>
    ${ser}${singles}${feeds}`;
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-rv]');
  if (b) { const id = b.dataset.rv, i = S.hidden.indexOf(id); i >= 0 ? S.hidden.splice(i, 1) : S.hidden.push(id); save(); rebuild();
    b.textContent = i >= 0 ? 'Remove' : 'Restore'; b.closest('tr').classList.toggle('struck', i < 0); }
  if (e.target.closest('[data-rv-collapse]')) document.querySelectorAll('details.rv').forEach(d => d.open = false);
});
function notFound() { setTitle('Not found'); main().innerHTML = `<div class="empty"><h3>Page not found</h3><p><a href="#/" style="color:var(--accent)">Go home</a></p></div>`; }

/* ---------------- watch page & player ---------------- */
let player = null, progTimer = null, ytReady = null;
function loadYT() {
  if (ytReady) return ytReady;
  ytReady = new Promise(res => {
    if (window.YT && window.YT.Player) return res();
    window.onYouTubeIframeAPIReady = () => res();
    const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; document.head.appendChild(s);
  });
  return ytReady;
}
function destroyPlayer() { clearInterval(progTimer); progTimer = null; try { player && player.destroy(); } catch (e) {} player = null; }
function saveProgress() {
  if (!player || !player.getCurrentTime || !player.__id) return;
  const t = player.getCurrentTime(), d = player.getDuration();
  if (d > 0 && t > 5) { S.progress[player.__id] = { t: Math.round(t), d: Math.round(d), ts: Date.now() }; save(); }
}
function mountPlayer(el, id, onEnd) {
  destroyPlayer();
  const p = S.progress[id]; const start = p && p.d && p.t / p.d < 0.95 ? Math.max(0, p.t - 3) : 0;
  loadYT().then(() => {
    if (!document.body.contains(el)) return;
    player = new YT.Player(el, {
      videoId: id, host: 'https://www.youtube-nocookie.com',
      playerVars: { autoplay: 1, rel: 0, modestbranding: 1, start, playsinline: 1 },
      events: {
        onStateChange: e => {
          if (e.data === YT.PlayerState.PAUSED) saveProgress();
          if (e.data === YT.PlayerState.ENDED) { S.watched[id] = Date.now(); delete S.progress[id]; save(); onEnd && onEnd(); }
        }
      }
    });
    player.__id = id;
    progTimer = setInterval(saveProgress, 5000);
  });
}
function upNext(v, listId) {
  const seen = new Set([v.id]); const out = [];
  const push = arr => arr.forEach(x => { if (x && !seen.has(x.id)) { seen.add(x.id); out.push(x); } });
  if (listId && SERIES.get(listId)) { const ids = SERIES.get(listId).videos; push(ids.slice(ids.indexOf(v.id) + 1).map(id => VMAP.get(id))); }
  const rnd = seeded(hash(v.id));
  push(shuffle(V.filter(x => x.researchers.some(r => v.researchers.includes(r)) && !isWatched(x.id)), rnd).slice(0, 8));
  push(shuffle(V.filter(x => x.pick && x.topics.some(t => v.topics.includes(t)) && !isWatched(x.id)), rnd).slice(0, 12));
  push(shuffle(V.filter(x => x.topics.some(t => v.topics.includes(t))), rnd).slice(0, 10));
  return out.slice(0, 24);
}
function miniHTML(v, opts = {}) {
  const { who } = videoMeta(v);
  return `<a class="mini ${opts.current ? 'current' : ''}" href="#/watch/${v.id}${opts.list ? `?list=${opts.list}` : ''}">
    <span class="thumb"><img loading="lazy" src="${thumb(v.id)}" alt="">${v.duration ? `<span class="badge-dur">${fmtDur(v.duration)}</span>` : ''}${prog(v.id) > .02 && !isWatched(v.id) ? `<span class="progress"><i style="width:${prog(v.id) * 100}%"></i></span>` : ''}</span>
    <span><span class="card-title">${opts.n ? `${opts.n}. ` : ''}${esc(v.title)}</span><span class="card-meta">${who.replace(/<[^>]+>/g, '')}${isWatched(v.id) ? ' · ✓' : ''}</span></span>
  </a>`;
}
function pageWatch(id, params) {
  const v = VMAP.get(id) || { id, title: 'YouTube video', researchers: [], topics: [], channel: '' };
  let listId = params.get('list') || (v.series || null);
  const s = listId && SERIES.get(listId);
  const { rs } = videoMeta(v);
  setTitle(v.title);
  const nexts = upNext(v, s ? listId : null);
  const inLater = S.later.includes(id);
  main().innerHTML = `<div class="watch">
    <div>
      <div class="player-wrap"><div id="player"></div></div>
      <h1>${esc(v.title)}</h1>
      <div class="watch-meta">
        <div class="who">${rs.map(r => `<a class="res-chip" href="#/researcher/${r.id}">${avatar(r.name)}${esc(r.name)}</a>`).join('')}<span>${esc(v.channel || '')}</span></div>
        <div class="watch-actions">
          <button class="pill-btn ${inLater ? 'on' : ''}" data-wact="later">${inLater ? '✓ Saved' : '＋ Watch later'}</button>
          <button class="pill-btn ${isWatched(id) ? 'on' : ''}" data-wact="watched">${isWatched(id) ? '✓ Watched' : 'Mark watched'}</button>
          <a class="pill-btn" style="display:inline-flex;align-items:center" target="_blank" rel="noopener" href="https://www.youtube.com/watch?v=${id}">YouTube ↗</a>
        </div>
      </div>
      <div class="info-box">
        ${[v.views ? fmtViews(v.views) : '', v.duration ? fmtDur(v.duration) : '', LEVELS[v.level] ? `<b>${LEVELS[v.level]}</b>` : '', ...v.topics.map(t => TOPICS.get(t) ? `<a href="#/topic/${t}">${esc(TOPICS.get(t).name)}</a>` : '')].filter(Boolean).join(' · ')}
        ${s ? `<div style="margin-top:6px">Part ${s.videos.indexOf(id) + 1} of <a href="#/series/${s.id}">${esc(s.title)}</a></div>` : ''}
      </div>
    </div>
    <aside>
      ${s ? `<div class="playlist"><div class="playlist-head"><b>${esc(s.title)}</b><span>${s.videos.indexOf(id) + 1} / ${s.videos.length}</span></div>
        <div class="playlist-body side-list">${s.videos.map((x, i) => VMAP.get(x) ? miniHTML(VMAP.get(x), { list: s.id, current: x === id, n: i + 1 }) : '').join('')}</div></div>` : ''}
      <div class="row-title" style="margin-top:0"><h2>Up next</h2><label class="toggle"><input type="checkbox" id="autoplay" ${S.autoplay ? 'checked' : ''}> Autoplay</label></div>
      <div class="side-list">${nexts.map(x => miniHTML(x, { list: s && s.videos.includes(x.id) ? s.id : '' })).join('')}</div>
    </aside>
  </div>`;
  const cur = $('.mini.current'); if (cur) cur.parentElement.scrollTop = cur.offsetTop - cur.parentElement.offsetTop - 60;
  $('#autoplay').onchange = e => { S.autoplay = e.target.checked; save(); };
  mountPlayer($('#player'), id, () => {
    if (!S.autoplay || !nexts[0]) return;
    const n = nexts[0]; location.hash = `#/watch/${n.id}${s && s.videos.includes(n.id) ? `?list=${s.id}` : ''}`;
  });
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-wact]'); if (!b) return;
  const id = location.hash.match(/watch\/([\w-]{11})/)[1];
  if (b.dataset.wact === 'later') { const i = S.later.indexOf(id); i >= 0 ? S.later.splice(i, 1) : S.later.unshift(id); b.classList.toggle('on', i < 0); b.textContent = i < 0 ? '✓ Saved' : '＋ Watch later'; }
  if (b.dataset.wact === 'watched') { const w = isWatched(id); if (w) { delete S.watched[id]; delete S.progress[id]; } else S.watched[id] = Date.now(); b.classList.toggle('on', !w); b.textContent = !w ? '✓ Watched' : 'Mark watched'; }
  save();
});

/* ---------------- TV mode ---------------- */
let tvQueue = [], tvIdx = 0;
function pageTV() {
  document.body.classList.add('tv');
  if (!tvQueue.length) {
    const pool = applyFilters(V.filter(v => v.pick && !isWatched(v.id)));
    tvQueue = shuffle(pool.length ? pool : V); tvIdx = 0;
  }
  const v = tvQueue[tvIdx % tvQueue.length];
  setTitle('TV');
  const { rs } = videoMeta(v);
  main().innerHTML = `<div class="tv-stage"><div class="player-wrap"><div id="player"></div></div>
    <div class="tv-bar show" id="tvBar"><div><div class="t">${esc(v.title)}</div><div class="m">${esc(rs.map(r => r.name).join(', ') || v.channel || '')} · ${fmtDur(v.duration)} · ${tvIdx % tvQueue.length + 1}/${tvQueue.length}</div></div>
    <div class="watch-actions"><button class="pill-btn" data-tv="next">Next ⏭ (N)</button><button class="pill-btn" data-tv="exit">Exit (Esc)</button></div></div></div>`;
  setTimeout(() => $('#tvBar')?.classList.remove('show'), 4000);
  mountPlayer($('#player'), v.id, tvNext);
}
function tvNext() { tvIdx++; pageTV(); }
function tvExit() { document.body.classList.remove('tv'); tvQueue = []; history.length > 1 ? history.back() : (location.hash = '#/'); }
document.addEventListener('click', e => { const b = e.target.closest('[data-tv]'); if (!b) return; b.dataset.tv === 'next' ? tvNext() : tvExit(); });

/* ---------------- modals ---------------- */
function openModal(kind, arg) {
  const body = $('#modalBody');
  const close = () => { $('#modal').hidden = true; };
  $('#modalClose').onclick = close;
  $('#modal').onclick = e => { if (e.target.id === 'modal') close(); };
  const topicOpts = sel => CAT.topics.concat([{ id: 'talks', name: 'Other talks' }]).map(t => `<option value="${t.id}" ${t.id === sel ? 'selected' : ''}>${esc(t.name)}</option>`).join('');

  if (kind === 'add-video') {
    body.innerHTML = `<h2>Add a video</h2><p>Paste a YouTube link. The video is tagged with matching researchers automatically.</p>
      <form id="fAdd">
        <div class="field"><label>YouTube link</label><input name="url" required placeholder="https://www.youtube.com/watch?v=…" autofocus></div>
        <div class="field"><label>Title</label><input name="title" placeholder="Filled in automatically when possible"><span class="hint" id="addHint"></span></div>
        <div class="field"><label>Topic</label><select name="topic">${topicOpts('celestial')}</select></div>
        <div class="field"><label>Level</label><select name="level"><option value="intro">Fundamental</option><option value="grad" selected>Grad</option><option value="research">Research</option></select></div>
        <div class="field"><label>Language</label><select name="lang"><option value="en">English</option><option value="it">Italiano</option></select></div>
        <div class="form-actions"><button type="button" class="pill-btn" data-close>Cancel</button><button class="pill-btn primary">Add video</button></div>
      </form>`;
    const f = $('#fAdd');
    f.url.addEventListener('change', async () => {
      const id = parseYT(f.url.value); if (!id) { $('#addHint').textContent = 'That doesn’t look like a YouTube link.'; return; }
      if (VMAP.has(id)) { $('#addHint').textContent = 'Already in the catalog: ' + VMAP.get(id).title; }
      const meta = await fetchMeta(id); if (meta && !f.title.value) { f.title.value = meta.title; f.dataset.channel = meta.channel || ''; f.dataset.duration = meta.duration || ''; }
    });
    f.onsubmit = async e => {
      e.preventDefault();
      const id = parseYT(f.url.value); if (!id) return toast('Not a YouTube link');
      let meta = { title: f.title.value, channel: f.dataset.channel, duration: +f.dataset.duration || null };
      if (!meta.title) meta = Object.assign(meta, await fetchMeta(id) || {});
      S.userVideos = S.userVideos.filter(u => u.id !== id);
      S.userVideos.unshift({ id, title: meta.title || 'Untitled lecture', channel: meta.channel || '', duration: meta.duration || null, topics: [f.topic.value], level: f.level.value, lang: f.lang.value, added: Date.now() });
      S.hidden = S.hidden.filter(h => h !== id);
      save(); rebuild(); close(); toast('Added'); location.hash = `#/watch/${id}`;
    };
  }
  if (kind === 'add-researcher') {
    body.innerHTML = `<h2>Add a researcher</h2><p>Videos whose titles mention them get tagged and show up on their page.</p>
      <form id="fRes">
        <div class="field"><label>Name</label><input name="name" required placeholder="e.g. Atul Sharma" autofocus></div>
        <div class="field"><label>Other spellings (optional)</label><input name="alias" placeholder="e.g. A. Sharma, Atul Sharma (Harvard)"><span class="hint">Comma-separated. Matching ignores case.</span></div>
        <div class="form-actions"><button type="button" class="pill-btn" data-close>Cancel</button><button class="pill-btn primary">Add</button></div>
      </form>`;
    $('#fRes').onsubmit = e => {
      e.preventDefault();
      const name = e.target.name.value.trim(); if (!name) return;
      const id = 'u-' + slug(name);
      if (RMAP.has(id) || RES.some(r => r.name.toLowerCase() === name.toLowerCase())) { toast('Already there'); return; }
      const match = [name, ...e.target.alias.value.split(',').map(s => s.trim()).filter(Boolean)];
      S.userResearchers.push({ id, name, match }); S.follow[id] = true;
      save(); rebuild(); close(); location.hash = `#/researcher/${id}`;
      if (S.apiKey) setTimeout(() => openModal('find', id), 300);
    };
  }
  if (kind === 'researchers') {
    body.innerHTML = `<h2>Researchers</h2><p>Followed researchers appear in the sidebar.</p>
      <table class="res-table">${RES.map(r => `<tr><td><a href="#/researcher/${r.id}" style="display:flex;gap:10px;align-items:center" data-close>${avatar(r.name)}${esc(r.name)}</a></td>
        <td style="color:var(--text-3)">${V.filter(v => v.researchers.includes(r.id)).length}</td>
        <td><button class="pill-btn ${isFollowed(r) ? '' : 'primary'}" data-follow="${r.id}">${isFollowed(r) ? 'Following' : 'Follow'}</button></td></tr>`).join('')}</table>
      <div class="form-actions"><button class="pill-btn primary" data-open="add-researcher">＋ Add researcher</button></div>`;
  }
  if (kind === 'find') {
    const r = RMAP.get(arg);
    body.innerHTML = `<h2>Find talks by ${esc(r.name)}</h2><p>Long YouTube videos matching their name. Add the ones you like.</p>
      <div class="field"><input id="findQ" value="${esc(r.name)}"></div><div class="form-actions"><button class="pill-btn primary" id="findGo">Search</button></div>
      <div class="search-results" id="findRes"></div>`;
    const go = async () => {
      $('#findRes').innerHTML = '<p style="color:var(--text-3)">Searching…</p>';
      try {
        const items = await ytSearch($('#findQ').value);
        $('#findRes').innerHTML = items.length ? items.map(it => `<div class="mini"><span class="thumb"><img src="${thumb(it.id)}" alt=""><span class="badge-dur">${fmtDur(it.duration)}</span></span>
          <span><span class="card-title">${esc(it.title)}</span><span class="card-meta">${esc(it.channel)}</span></span>
          ${VMAP.has(it.id) ? '<span style="color:var(--text-3)">✓ in</span>' : `<button class="pill-btn" data-addfound='${esc(JSON.stringify(it))}'>Add</button>`}</div>`).join('') : '<p>No results.</p>';
      } catch (err) { $('#findRes').innerHTML = `<p style="color:var(--danger)">${esc(err.message)}</p>`; }
    };
    $('#findGo').onclick = go; go();
  }
  if (kind === 'settings') {
    body.innerHTML = `<h2>Settings</h2>
      <div class="field"><label>YouTube Data API key (optional)</label><input id="apiKey" value="${esc(S.apiKey)}" placeholder="AIza…">
      <span class="hint">Enables “Find more on YouTube” on researcher pages. Free from Google Cloud Console (YouTube Data API v3). Stored only in this browser.</span></div>
      <div class="form-actions"><button class="pill-btn primary" id="saveSettings">Save</button></div>`;
    $('#saveSettings').onclick = () => { S.apiKey = $('#apiKey').value.trim(); save(); close(); toast('Saved'); render(); };
  }
  if (kind === 'backup') {
    body.innerHTML = `<h2>Back up / restore</h2><p>Your progress, Watch later, researchers and added videos live in this browser. Download a backup to move them to another device, or to send to whoever maintains the catalog.</p>
      <div class="form-actions" style="justify-content:flex-start"><button class="pill-btn primary" id="dl">Download backup</button><label class="pill-btn" style="display:inline-flex;align-items:center">Restore from file<input type="file" id="ul" accept="application/json" hidden></label></div>`;
    $('#dl').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(S, null, 1)], { type: 'application/json' })); a.download = `aritube-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click(); };
    $('#ul').onchange = async e => { try { const d = JSON.parse(await e.target.files[0].text()); S = Object.assign(defaults(), d); save(); rebuild(); close(); toast('Restored'); render(); } catch (err) { toast('Could not read that file'); } };
  }
  $('#modal').hidden = false;
  setTimeout(() => body.querySelector('[autofocus]')?.focus(), 30);
}
document.addEventListener('click', e => {
  if (e.target.closest('[data-close]')) { $('#modal').hidden = true; }
  const a = e.target.closest('[data-addfound]');
  if (a) {
    const it = JSON.parse(a.dataset.addfound);
    S.userVideos.unshift({ id: it.id, title: it.title, channel: it.channel, duration: it.duration, topics: ['talks'], level: 'research', lang: 'en', added: Date.now() });
    save(); rebuild(); a.outerHTML = '<span style="color:var(--text-3)">✓ added</span>'; sidebar();
  }
});
async function fetchMeta(id) {
  if (S.apiKey) { try { const r = await ytVideos([id]); if (r[0]) return r[0]; } catch (e) {} }
  for (const u of [`https://www.youtube.com/oembed?format=json&url=https://www.youtube.com/watch?v=${id}`, `https://noembed.com/embed?url=https://www.youtube.com/watch?v=${id}`]) {
    try { const r = await fetch(u); if (r.ok) { const d = await r.json(); if (d.title) return { title: d.title, channel: d.author_name }; } } catch (e) {}
  }
  return null;
}
const isoDur = s => { const m = (s || '').match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/); return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : null; };
async function ytVideos(ids) {
  const r = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,statistics&id=${ids.join(',')}&key=${encodeURIComponent(S.apiKey)}`);
  const d = await r.json(); if (d.error) throw new Error(d.error.message);
  return d.items.map(i => ({ id: i.id, title: i.snippet.title, channel: i.snippet.channelTitle, duration: isoDur(i.contentDetails.duration), views: +i.statistics.viewCount || null }));
}
async function ytSearch(q) {
  const r = await fetch(`https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=25&videoDuration=long&q=${encodeURIComponent(q)}&key=${encodeURIComponent(S.apiKey)}`);
  const d = await r.json(); if (d.error) throw new Error(d.error.message);
  const ids = d.items.map(i => i.id.videoId); if (!ids.length) return [];
  return ytVideos(ids);
}

/* ---------------- router ---------------- */
let lastRoute = '';
function render(keepScroll) {
  const h = location.hash || '#/';
  const [path, qs] = h.slice(1).split('?'); const params = new URLSearchParams(qs || '');
  const parts = path.split('/').filter(Boolean);
  if (h !== lastRoute) { moreLimit = PAGE; }
  if (parts[0] !== 'watch' && parts[0] !== 'tv') { destroyPlayer(); document.body.classList.remove('tv'); }
  sidebar();
  const sc = scrollY;
  switch (parts[0]) {
    case undefined: pageHome(); break;
    case 'picks': pageList('Picks for Ari', 'Hand-picked lectures, schools and talks.', V.filter(v => v.pick)); break;
    case 'all': pageList('Everything', `${V.length} videos`, V); break;
    case 'topic': pageTopic(parts[1]); break;
    case 'series': parts[1] ? pageSeries(parts[1]) : pageSeriesIndex(); break;
    case 'researcher': pageResearcher(parts[1]); break;
    case 'search': pageSearch(params.get('q') || ''); break;
    case 'library': pageLibrary(); break;
    case 'about': pageAbout(); break;
    case 'review': pageReview(); break;
    case 'watch': pageWatch(parts[1], params); break;
    case 'tv': pageTV(); break;
    default: notFound();
  }
  if (keepScroll && h === lastRoute) scrollTo(0, sc); else if (h !== lastRoute) scrollTo(0, 0);
  lastRoute = h;
  document.body.classList.remove('nav-open');
  if (parts[0] === 'search') $('#searchInput').value = params.get('q') || '';
}
addEventListener('hashchange', () => render());
addEventListener('beforeunload', saveProgress);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveProgress(); });

/* ---------------- top bar ---------------- */
$('#brandName').textContent = SITE_NAME;
$('#searchForm').onsubmit = e => { e.preventDefault(); const q = $('#searchInput').value.trim(); if (q) location.hash = `#/search?q=${encodeURIComponent(q)}`; };
$('#surpriseBtn').onclick = () => { const pool = V.filter(v => v.pick && !isWatched(v.id)); const v = pool[Math.floor(Math.random() * pool.length)] || V[0]; location.hash = `#/watch/${v.id}`; };
$('#tvBtn').onclick = () => { tvQueue = []; location.hash = '#/tv'; };
$('#menuBtn').onclick = () => document.body.classList.toggle('nav-open');
$('#scrim').onclick = () => document.body.classList.remove('nav-open');
$('#themeBtn').onclick = () => {
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  const cur = document.documentElement.dataset.theme || (dark ? 'dark' : 'light');
  const next = cur === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('aritube:theme', next); } catch (e) {}
};
document.addEventListener('keydown', e => {
  if (e.target.matches('input, textarea, select')) { if (e.key === 'Escape') e.target.blur(); return; }
  if (e.key === 'Escape') { if (!$('#modal').hidden) $('#modal').hidden = true; else if (document.body.classList.contains('tv')) tvExit(); }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === '/') { e.preventDefault(); $('#searchInput').focus(); }
  if (e.key === 't' || e.key === 'T') { if (!document.body.classList.contains('tv')) { tvQueue = []; location.hash = '#/tv'; } }
  if ((e.key === 'n' || e.key === 'N') && document.body.classList.contains('tv')) tvNext();
});

rebuild();
render();
})();
