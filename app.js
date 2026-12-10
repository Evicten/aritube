/* AriTube — a tiny YouTube for physics & maths lectures.
   Data: window.CATALOG (data/catalog.js, built by tools/build_catalog.py).
   Personal state (progress, watch later, followed researchers, additions, viewing stats) lives in
   localStorage. When someone signs in with Google, cloud.js keeps it in sync with Firebase, and
   editors' additions (videos and course changes) are shared with every visitor. */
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
// days: { 'YYYY-MM-DD': { deviceId: seconds watched } }. Seconds are kept per device so that
// two devices that sync never count the same minutes twice.
const defaults = () => ({ progress: {}, watched: {}, later: [], hidden: [], follow: {}, userResearchers: [], userVideos: [], apiKey: '', autoplay: true, days: {} });
let S;
try { S = Object.assign(defaults(), JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { S = defaults(); }
if (!S.apiKey && DEFAULT_API_KEY) S.apiKey = DEFAULT_API_KEY;
let saveTimer;
const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };
const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(persist, 150); window.AriCloud && window.AriCloud.dirty(); };
let DEV = localStorage.getItem('aritube:device');
if (!DEV) { DEV = 'd' + Math.random().toString(36).slice(2, 8); try { localStorage.setItem('aritube:device', DEV); } catch (e) {} }

/* cloud: sign-in state and the shared catalog edits (filled in by cloud.js when Firebase is set up) */
const CLOUD = { available: false, user: null, editor: false, status: 'off' };
let SH = { videos: {}, courses: {}, review: {} };
try { SH = Object.assign(SH, JSON.parse(localStorage.getItem('aritube:shared') || '{}')); } catch (e) {}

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
const pad2 = n => String(n).padStart(2, '0');
const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const fmtMins = sec => { const m = Math.round(sec / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${pad2(m % 60)} min`; };
const fmtHours = sec => { const h = sec / 3600; return h >= 10 ? Math.round(h).toLocaleString() : h.toFixed(1).replace(/\.0$/, ''); };
const toast = msg => { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 2200); };

/* ---------------- model ---------------- */
let V = [], VMAP = new Map(), RES = [], RMAP = new Map(), SERIES = new Map(), SERS = [], TOPICS = new Map(), INBOX = [];
const LEVELS = { intro: 'Fundamental', grad: 'Grad', research: 'Research' };

function matchStrings(r) { return (r.match && r.match.length ? r.match : [r.name]).map(s => s.toLowerCase()); }

function rebuild() {
  TOPICS = new Map(CAT.topics.map(t => [t.id, t]));
  RES = CAT.researchers.map(r => ({ ...r, builtin: true })).concat(S.userResearchers.map(r => ({ ...r, tier: 'mine', builtin: false })));
  RMAP = new Map(RES.map(r => [r.id, r]));
  // built-in courses, plus videos that editors added to them, plus courses that editors created
  SERS = CAT.series.map(s => ({ ...s, videos: s.videos.slice(), added: [] }));
  for (const [cid, c] of Object.entries(SH.courses || {})) {
    const extra = (c.videos || []).slice();
    const ex = SERS.find(s => s.id === cid);
    if (ex) { ex.added = extra; ex.videos.push(...extra.filter(x => !ex.videos.includes(x))); }
    else if (c.title) SERS.push({ id: cid, title: c.title, topic: c.topic || 'talks', level: c.level || 'grad', kind: c.kind || 'course', videos: extra, added: extra, custom: true, created: c.created || 0 });
  }
  SERIES = new Map(SERS.map(s => [s.id, s]));
  const hidden = new Set(S.hidden);
  const inCat = new Set(CAT.videos.map(v => v.id));
  const shared = Object.values(SH.videos || {}).filter(u => u && u.id && !inCat.has(u.id));
  const sharedIds = new Set(shared.map(u => u.id));
  const all = CAT.videos.map(v => ({ ...v, researchers: v.researchers.slice() }))
    .concat(shared.map(u => ({ topics: ['talks'], researchers: [], level: 'research', lang: 'en', ...u, pick: true, shared: true })))
    .concat(S.userVideos.filter(u => !inCat.has(u.id) && !sharedIds.has(u.id)).map(u => ({ topics: ['talks'], researchers: [], level: 'research', lang: 'en', ...u, user: true })));
  const byId = new Map(all.map(v => [v.id, v]));
  for (const s of SERS) s.videos.forEach((id, i) => { const v = byId.get(id); if (v && (!v.series || v.series === s.id || !SERIES.has(v.series))) { v.series = s.id; v.part = i + 1; } });
  // tag with researchers the user added (and builtin ones, for user-added videos)
  const userRes = RES.filter(r => !r.builtin);
  for (const v of all) {
    const t = (v.title || '').toLowerCase();
    for (const r of (v.user ? RES : userRes)) {
      if (!v.researchers.includes(r.id) && matchStrings(r).some(m => t.includes(m))) v.researchers.push(r.id);
    }
  }
  // Videos found by the nightly search wait for an editor: hidden from everyone until accepted.
  const review = SH.review || {};
  for (const v of all) if (v.inbox && review[v.id]?.d === 'accept' && review[v.id].topic) v.topics = [review[v.id].topic];
  INBOX = all.filter(v => v.inbox && !review[v.id]);
  V = all.filter(v => !hidden.has(v.id) && (!v.inbox || review[v.id]?.d === 'accept'));
  VMAP = new Map(all.map(v => [v.id, v]));
}
const isPending = v => !!(v && v.inbox && !(SH.review || {})[v.id]);
const isFollowed = r => S.follow[r.id] !== undefined ? S.follow[r.id] : true;
const prog = id => { const p = S.progress[id]; return p && p.d ? Math.min(1, p.t / p.d) : 0; };
const isWatched = id => !!S.watched[id] || prog(id) > 0.92;

/* ---------------- viewing stats ---------------- */
const STREAK_MIN = 600; // a day counts toward the streak after 10 minutes of watching
const daySecs = k => Object.values(S.days[k] || {}).reduce((a, b) => a + (b || 0), 0);
const dayDiff = (a, b) => Math.round((Date.parse(b + 'T12:00') - Date.parse(a + 'T12:00')) / 864e5);
function streaks() {
  const d = new Date();
  const todayDone = daySecs(dayKey(d)) >= STREAK_MIN;
  if (!todayDone) d.setDate(d.getDate() - 1); // today isn't over yet: the streak is still alive
  let cur = 0;
  while (daySecs(dayKey(d)) >= STREAK_MIN) { cur++; d.setDate(d.getDate() - 1); }
  let best = 0, run = 0, prev = null;
  for (const k of Object.keys(S.days).filter(k => daySecs(k) >= STREAK_MIN).sort()) {
    run = prev && dayDiff(prev, k) === 1 ? run + 1 : 1; best = Math.max(best, run); prev = k;
  }
  return { cur, best, todayDone };
}
// Count watching time: called every 5 s by the player.
function tickWatch(sec) {
  const k = dayKey(), before = daySecs(k);
  (S.days[k] = S.days[k] || {})[DEV] = (S.days[k][DEV] || 0) + sec;
  if (before < STREAK_MIN && before + sec >= STREAK_MIN) { renderTop(); toast(`🔥 ${streaks().cur}-day streak!`); }
}
// Estimate watching time for days before exact counting started, from the watch history:
// a finished lecture counts its full length on the day it was finished, an unfinished one counts
// the time reached. The estimate is stored under the device name 'import' and recomputed from
// scratch each time, so running it again (e.g. after restoring a backup) never counts twice.
function backfillDays() {
  const exact = Object.keys(S.days).filter(k => Object.keys(S.days[k]).some(d => d !== 'import')).sort();
  const cutoff = exact[0] || dayKey(); // only estimate days before the first exactly counted day
  const est = {};
  const add = (ts, sec) => { if (!ts || !sec) return; const k = dayKey(new Date(ts)); if (k < cutoff) est[k] = (est[k] || 0) + Math.round(sec); };
  for (const [id, ts] of Object.entries(S.watched)) add(ts, VMAP.get(id)?.duration || S.progress[id]?.d);
  for (const [id, p] of Object.entries(S.progress)) if (!S.watched[id]) add(p.ts, p.t);
  for (const k of Object.keys(S.days)) if (S.days[k].import !== undefined && !est[k]) { delete S.days[k].import; if (!Object.keys(S.days[k]).length) delete S.days[k]; }
  for (const [k, sec] of Object.entries(est)) (S.days[k] = S.days[k] || {}).import = sec;
  S.backfilled = true; save();
}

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
  // inside a course page, show the position in that course; elsewhere, in the video's own course
  const p = prog(v.id), s = (opts.list && SERIES.get(opts.list)) || (v.series && SERIES.get(v.series));
  const part = s ? s.videos.indexOf(v.id) + 1 : 0;
  const up = opts.showDate && v.date ? new Date(`${v.date.slice(0, 4)}-${v.date.slice(4, 6)}-15`).toLocaleDateString(undefined, { month: 'short', year: 'numeric' }) : '';
  const sub = [opts.hideWho ? esc(v.channel || '') : who, fmtViews(v.views), up && `uploaded ${up}`].filter(Boolean).join(' · ');
  const href = `#/watch/${v.id}${opts.list ? `?list=${opts.list}` : ''}`;
  return `<article class="card" data-id="${v.id}">
    <a class="thumb" href="${href}">
      <img loading="lazy" src="${thumb(v.id)}" alt="">
      <span class="badge-tl">${isPending(v) ? '<span class="check">To check</span>' : ''}${v.pick ? '<span class="pick">★ Pick</span>' : ''}${part ? `<span>Part ${part}/${s.videos.length}</span>` : ''}${v.lang === 'it' ? '<span>IT</span>' : ''}${isWatched(v.id) ? '<span>✓ Watched</span>' : ''}</span>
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
      <button class="card-menu" data-menu="${v.id}" data-list="${opts.list || ''}" aria-label="More actions"><svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/></svg></button>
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
  const id = btn.dataset.menu, list = btn.dataset.list, inLater = S.later.includes(id), v = VMAP.get(id);
  const added = list && (SH.courses[list]?.videos || []);
  const pop = document.createElement('div'); pop.className = 'popover';
  pop.innerHTML = `
    <button data-act="later">${inLater ? 'Remove from Watch later' : 'Save to Watch later'}</button>
    <button data-act="watched">${isWatched(id) ? 'Mark as unwatched' : 'Mark as watched'}</button>
    <button data-act="yt">Open on YouTube</button>
    <button data-act="hide">${v && v.user ? 'Remove from my additions' : 'Hide this video'}</button>
    ${CLOUD.editor && isPending(v) ? `<div class="pop-sep">Found automatically</div><button data-act="accept">✓ It’s legit: accept</button><button data-act="reject">✕ Not a lecture: reject</button>` : ''}
    ${CLOUD.editor ? `<div class="pop-sep">Editor</div>
      <button data-act="to-course">Add to a course…</button>
      ${added && added.includes(id) ? `${added.length > 1 ? '<button data-act="up">Move earlier in course</button><button data-act="down">Move later in course</button>' : ''}<button data-act="uncourse">Remove from this course</button>` : ''}
      ${v && v.shared ? '<button data-act="unshare">Remove from AriTube for everyone</button>' : ''}` : ''}`;
  document.body.appendChild(pop);
  const r = btn.getBoundingClientRect();
  pop.style.top = Math.min(r.bottom + 4, innerHeight - pop.offsetHeight - 8) + 'px';
  pop.style.left = Math.max(8, r.right - pop.offsetWidth) + 'px';
  pop.addEventListener('click', ev => { const a = ev.target.closest('[data-act]'); if (!a) return; videoAction(a.dataset.act, id, list); pop.remove(); });
});
function videoAction(act, id, list) {
  const v = VMAP.get(id);
  if (act === 'to-course') return openModal('add-to-course', id);
  if (act === 'accept' || act === 'reject') return decide(id, act, v.topics[0]);
  if (act === 'up' || act === 'down') return moveInCourse(list, id, act === 'up' ? -1 : 1);
  if (act === 'uncourse') return editShared([{ path: ['courses', list, 'videos'], remove: [id] }], 'Removed from the course');
  if (act === 'unshare') {
    if (!confirm('Remove this video from AriTube for everyone?')) return;
    const ops = [{ path: ['videos', id], del: true }];
    for (const [cid, c] of Object.entries(SH.courses)) if ((c.videos || []).includes(id)) ops.push({ path: ['courses', cid, 'videos'], remove: [id] });
    return editShared(ops, 'Removed for everyone');
  }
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
      ${L('#/series', I('<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M7 21h10"/>'), 'Courses & schools', SERS.length)}
      ${L('#/all', I('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>'), 'Everything', V.length)}
      ${L('#/library', I('<path d="M12 8v4l3 2"/><circle cx="12" cy="12" r="9"/>'), 'Library', inProgress + S.later.length || null)}
      ${CLOUD.editor ? L('#/inbox', I('<path d="M3 13h5l1.5 3h5L16 13h5M5 5h14l2 8v6H3v-6z"/>'), 'To review', INBOX.length || null) : ''}
      ${L('#/stats', I('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'), 'My stats', streaks().cur ? `🔥 ${streaks().cur}` : null)}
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
      <a class="side-link" href="#" data-open="add-video">${I('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 9v6M9 12h6"/>')}<span class="label">${CLOUD.editor ? 'Add videos' : 'Add a video'}</span></a>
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
  const series = shuffle(SERS, seeded(today())).slice(0, 8);
  const weekAgo = Date.now() - 7 * 864e5;
  const addedAt = v => v.addedAt || (v.added ? Date.parse(v.added + 'T12:00') : 0);
  const fresh = V.concat(CLOUD.editor ? INBOX : []).filter(v => addedAt(v) > weekAgo && !isWatched(v.id))
    .sort((a, b) => isPending(b) - isPending(a) || addedAt(b) - addedAt(a) || (b.date || '').localeCompare(a.date || ''));
  const toCheck = fresh.filter(isPending).length;
  const rnd = seeded(today() + 7);
  const feed = applyFilters(sortList(shuffle(V.filter(v => v.pick), rnd).concat(shuffle(V.filter(v => !v.pick), rnd))));
  main().innerHTML = `
    ${chipsHTML()}
    ${cont.length ? `<div class="row-title"><h2>Continue watching</h2><a href="#/library">Library</a></div><div class="shelf">${cont.slice(0, 12).map(v => cardHTML(v)).join('')}</div>` : ''}
    ${later.length ? `<div class="row-title"><h2>Watch later</h2><a href="#/library">See all</a></div><div class="shelf">${later.slice(0, 12).map(v => cardHTML(v)).join('')}</div>` : ''}
    ${fresh.length ? `<div class="row-title"><h2>New this week! <small class="row-sub">Added to AriTube in the last 7 days</small></h2><a href="#/new">See all ${fresh.length}</a></div>
      ${toCheck ? `<div class="check-note">🔎 ${toCheck === 1 ? '1 of these was' : `${toCheck} of these were`} found automatically and ${toCheck === 1 ? 'needs' : 'need'} checking. Is each one a real lecture? Only you can see the ones marked <b>To check</b> until you accept them. <a href="#/inbox">Check them all</a></div>` : ''}
      <div class="shelf">${fresh.slice(0, 12).map(v => cardHTML(v, { showDate: true })).join('')}</div>` : ''}
    ${simons.length ? `<div class="row-title"><h2>Simons Collaboration on Celestial Holography</h2><a href="#/series/simons-2026">All talks</a></div><div class="shelf">${simons.map(v => cardHTML(v, { hideWho: false })).join('')}</div>` : ''}
    <div class="row-title"><h2>Courses & schools</h2><a href="#/series">See all ${SERS.length}</a></div>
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
  const ser = SERS.filter(s => s.topic === id);
  setTitle(t.name);
  main().innerHTML = `${chipsHTML()}
    <div class="page-head"><div><h1>${esc(t.name)}</h1><div class="sub">${list.length} videos · ${list.filter(v => v.pick).length} picks</div></div></div>
    ${ser.length ? `<div class="row-title"><h2>Courses & schools</h2></div><div class="shelf">${ser.map(seriesCardHTML).join('')}</div>` : ''}
    <div class="row-title"><h2>All videos</h2></div>
    ${gridHTML(applyFilters(sortList(list)), { limit: moreLimit })}`;
}
function pageSeriesIndex() {
  setTitle('Courses & schools');
  const groups = CAT.topics.map(t => [t, SERS.filter(s => s.topic === t.id)]).filter(g => g[1].length);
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
      <div class="sub">${vs.length} ${s.kind === 'conference' ? (vs.length === 1 ? 'talk' : 'talks') : (vs.length === 1 ? 'lecture' : 'lectures')} · ${Math.max(1, Math.round(total / 3600))} ${Math.round(total / 3600) > 1 ? 'hours' : 'hour'} · ${esc(TOPICS.get(s.topic)?.name || '')} · ${LEVELS[s.level]}</div></div>
      <div class="watch-actions">
        ${CLOUD.editor ? `<button class="pill-btn" data-open="add-video" data-arg="${s.id}">＋ Add videos</button>${s.custom ? `<button class="pill-btn" data-open="edit-course" data-arg="${s.id}">Edit course</button>` : ''}` : ''}
        ${next ? `<a class="pill-btn primary" style="display:inline-flex;align-items:center;height:40px" href="#/watch/${next.id}?list=${s.id}">${vs.some(v => isWatched(v.id)) ? 'Continue' : 'Play all'}</a>` : ''}
      </div></div>
    ${vs.length ? `<div class="grid">${vs.map(v => cardHTML(v, { list: s.id, inSeries: true })).join('')}</div>` : '<div class="empty"><h3>No videos yet</h3><p>Use “Add videos” to fill this course.</p></div>'}`;
}
function pageResearcher(id) {
  const r = RMAP.get(id); if (!r) return notFound();
  const list = V.filter(v => v.researchers.includes(id));
  const ser = SERS.filter(s => s.videos.some(x => VMAP.get(x)?.researchers.includes(id)));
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
  const ser = SERS.filter(s => terms.every(t => s.title.toLowerCase().includes(t)));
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
  const where = CLOUD.user ? `Synced to ${esc(CLOUD.user.email || 'your Google account')}, on every device where you sign in.` : CLOUD.available ? 'Saved in this browser. <a href="#" data-signin style="color:var(--accent)">Sign in with Google</a> to keep it on every device.' : 'Everything here is saved in this browser.';
  const share = CLOUD.editor && mine.length ? '<a href="#" data-share-mine>Share these with everyone</a>' : '<a href="#" data-open="add-video">Add a video</a>';
  main().innerHTML = `<div class="page-head"><div><h1>Library</h1><div class="sub">${where}</div></div>
      <div class="watch-actions"><a class="pill-btn" style="display:inline-flex;align-items:center" href="#/review">Review catalog</a><button class="pill-btn" data-open="backup">Back up / restore</button><button class="pill-btn" data-open="settings">Settings</button></div></div>
    ${sec('Continue watching', cont)}${sec('Watch later', later)}${sec('Watched', hist)}
    ${sec(CLOUD.editor ? 'Added by you (only you can see these)' : 'Added by you', mine, share)}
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
      <div class="stat"><b>${SERS.length}</b><span>courses & schools</span></div>
      <div class="stat"><b>${hours.toLocaleString()}</b><span>hours of lectures</span></div>
    </div>
    <h2>What’s inside</h2>
    <p>For now, the collection is built around the <a href="#/series/simons-2026">Simons Collaboration on Celestial Holography</a>, and extends to twistors, scattering amplitudes, quantum gravity and holography, QFT and strings, and the mathematics underneath (geometry, bundles, Lie theory, vertex algebras). There’s also a few lectures <a href="#/topic/italiano">in Italian</a>!</p>
    <p>Most of it is summer schools, lecture courses and conference talks. The researcher pages collect every talk Claude could find by: Tim Adamo, Lionel Mason, David Skinner, Andrew Strominger, Juan Maldacena, and others.</p>
    <h2>Making it yours</h2>
    <p> <a href="#" data-open="add-researcher">Add new researchers</a>, and <a href="#" data-open="add-video">paste any YouTube link</a> to add a lecture. New videos are tagged with the right researchers automatically. Sign in with Google (top right) and your progress, Watch later and additions follow you to every device. <a href="#/stats">My stats</a> keeps track of your watching and your daily streak 🔥. Every night, new talks by the researchers are added automatically and show up under <a href="#/new">New this week</a>.</p>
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
  const ser = SERS.map(s => block('★ ' + s.title, s.videos.map(id => VMAP.get(id)).filter(Boolean))).join('');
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
  if (d > 0 && t > 5) {
    S.progress[player.__id] = { t: Math.round(t), d: Math.round(d), ts: Date.now() }; save();
    // fill in a missing duration on a shared video (added by link, so YouTube gave no length)
    const v = VMAP.get(player.__id);
    if (v && v.shared && !v.duration && CLOUD.editor) { v.duration = Math.round(d); editShared([{ path: ['videos', v.id, 'duration'], value: Math.round(d) }]); }
  }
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
    progTimer = setInterval(() => {
      try { if (player && player.getPlayerState && player.getPlayerState() === 1) tickWatch(5); } catch (e) {}
      saveProgress();
    }, 5000);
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
      ${CLOUD.editor && isPending(v) ? `<div class="check-bar"><div><b>🔎 Found automatically. Is this a real lecture?</b><span>Only editors can see it until someone accepts it.</span></div>
        <div class="rv-actions"><select data-rtopic="${v.id}">${CAT.topics.map(t => `<option value="${t.id}" ${t.id === v.topics[0] ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
        <button class="pill-btn primary" data-review="accept" data-id="${v.id}">Accept</button><button class="pill-btn" data-review="reject" data-id="${v.id}">Reject</button></div></div>` : ''}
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

  const courseOpts = sel => `<option value="">No course</option>${SERS.slice().sort((a, b) => a.title.localeCompare(b.title)).map(c => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}<option value="__new">＋ New course…</option>`;
  const newCourseFields = `<div class="new-course" hidden>
      <div class="field"><label>New course title</label><input name="ctitle" placeholder="e.g. Skinner — Twistor Theory (Cambridge Part III)"></div>
      <div class="field"><label>Kind</label><select name="ckind"><option value="course">Lecture course</option><option value="school">Summer school</option><option value="conference">Conference</option></select></div>
    </div>`;
  const wireCourse = f => { const sync = () => { f.querySelector('.new-course').hidden = f.course.value !== '__new'; }; f.course.onchange = sync; sync(); };

  if (kind === 'add-video') {
    const pre = arg && SERIES.get(arg);
    const where = CLOUD.editor ? 'You are an editor, so they are added for everyone.' : CLOUD.user ? 'They are saved to your account.' : 'They are saved in this browser.';
    body.innerHTML = `<h2>${pre ? `Add videos to “${esc(pre.title)}”` : 'Add videos'}</h2><p>Paste YouTube links, one per line. ${where} Videos are tagged with matching researchers automatically.</p>
      <form id="fAdd">
        <div class="field"><label>YouTube links</label><textarea name="urls" rows="3" required placeholder="https://www.youtube.com/watch?v=…" autofocus></textarea><span class="hint" id="addHint"></span></div>
        <div class="field"><label>Topic</label><select name="topic">${topicOpts(pre ? pre.topic : 'celestial')}</select></div>
        <div class="field"><label>Level</label><select name="level"><option value="intro">Fundamental</option><option value="grad" ${!pre || pre.level === 'grad' ? 'selected' : ''}>Grad</option><option value="research" ${pre && pre.level === 'research' ? 'selected' : ''}>Research</option></select></div>
        <div class="field"><label>Language</label><select name="lang"><option value="en">English</option><option value="it">Italiano</option></select></div>
        ${CLOUD.editor ? `<div class="field"><label>Course</label><select name="course">${courseOpts(pre ? pre.id : '')}</select><span class="hint">Videos go at the end of the course, in the order of the links.</span></div>${newCourseFields}` : ''}
        <div class="form-actions"><button type="button" class="pill-btn" data-close>Cancel</button><button class="pill-btn primary">Add</button></div>
      </form>`;
    const f = $('#fAdd');
    if (CLOUD.editor) wireCourse(f);
    const metas = new Map();
    const look = async () => {
      const ids = f.urls.value.split(/\s+/).map(parseYT).filter(Boolean);
      const bad = f.urls.value.split(/\s+/).filter(Boolean).length - ids.length;
      $('#addHint').innerHTML = (bad ? `<span style="color:var(--danger)">${bad} line(s) don’t look like YouTube links.</span><br>` : '') + 'Looking up titles…';
      await Promise.all(ids.filter(id => !metas.has(id)).map(async id => metas.set(id, VMAP.get(id) || await fetchMeta(id))));
      $('#addHint').innerHTML = ids.map((id, i) => `${ids.length > 1 ? i + 1 + '. ' : ''}${esc(metas.get(id)?.title || id)}${VMAP.has(id) ? ' <i>(already on AriTube)</i>' : ''}`).join('<br>');
    };
    f.urls.addEventListener('change', look); f.urls.addEventListener('paste', () => setTimeout(look, 0));
    f.onsubmit = async e => {
      e.preventDefault();
      const ids = [...new Set(f.urls.value.split(/\s+/).map(parseYT).filter(Boolean))];
      if (!ids.length) return toast('No YouTube links found');
      f.querySelector('.primary').disabled = true;
      await Promise.all(ids.filter(id => !metas.has(id)).map(async id => metas.set(id, VMAP.get(id) || await fetchMeta(id))));
      const rec = id => { const m = metas.get(id) || {}; return { id, title: m.title || 'Untitled lecture', channel: m.channel || '', duration: m.duration || null, topics: [f.topic.value], level: f.level.value, lang: f.lang.value }; };
      if (CLOUD.editor) {
        try { await addToCourseShared(ids, rec, f.course.value, f.ctitle?.value, f.ckind?.value, f.topic.value, f.level.value); }
        catch (err) { f.querySelector('.primary').disabled = false; return toast('Could not save: ' + err.message); }
      } else {
        S.userVideos = S.userVideos.filter(u => !ids.includes(u.id));
        S.userVideos.unshift(...ids.filter(id => !CAT.videos.some(v => v.id === id)).map(id => ({ ...rec(id), added: Date.now() })));
        S.hidden = S.hidden.filter(h => !ids.includes(h));
        save(); rebuild();
      }
      close(); toast(ids.length > 1 ? `Added ${ids.length} videos` : 'Added');
      const c = CLOUD.editor && f.course.value;
      location.hash = c ? `#/series/${c === '__new' ? 'c-' + slug(f.ctitle.value) : c}` : `#/watch/${ids[0]}`;
    };
  }
  if (kind === 'add-to-course') {
    const v = VMAP.get(arg);
    body.innerHTML = `<h2>Add to a course</h2><p>${esc(v ? v.title : arg)}</p>
      <form id="fCourse">
        <div class="field"><label>Course</label><select name="course" required>${courseOpts(v && v.series)}</select><span class="hint">The video goes at the end of the course.</span></div>
        ${newCourseFields}
        <div class="field new-course-topic"><label>Topic (new course)</label><select name="topic">${topicOpts(v ? v.topics[0] : 'celestial')}</select></div>
        <div class="form-actions"><button type="button" class="pill-btn" data-close>Cancel</button><button class="pill-btn primary">Add</button></div>
      </form>`;
    const f = $('#fCourse'); wireCourse(f);
    f.onsubmit = async e => {
      e.preventDefault(); if (!f.course.value) return toast('Pick a course');
      const rec = id => ({ id, title: v.title, channel: v.channel || '', duration: v.duration || null, topics: v.topics, level: v.level, lang: v.lang || 'en' });
      try { await addToCourseShared([arg], rec, f.course.value, f.ctitle.value, f.ckind.value, f.topic.value, v.level); }
      catch (err) { return toast('Could not save: ' + err.message); }
      close(); toast('Added to the course');
    };
  }
  if (kind === 'edit-course') {
    const c = SERIES.get(arg);
    body.innerHTML = `<h2>Edit course</h2>
      <form id="fEdit">
        <div class="field"><label>Title</label><input name="title" required value="${esc(c.title)}"></div>
        <div class="field"><label>Topic</label><select name="topic">${topicOpts(c.topic)}</select></div>
        <div class="field"><label>Level</label><select name="level">${Object.entries(LEVELS).map(([k, n]) => `<option value="${k}" ${k === c.level ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
        <div class="field"><label>Kind</label><select name="kind">${[['course', 'Lecture course'], ['school', 'Summer school'], ['conference', 'Conference']].map(([k, n]) => `<option value="${k}" ${k === c.kind ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
        <div class="form-actions"><button type="button" class="pill-btn danger" id="delCourse">Delete course</button><span style="flex:1"></span><button type="button" class="pill-btn" data-close>Cancel</button><button class="pill-btn primary">Save</button></div>
      </form>`;
    const f = $('#fEdit');
    f.onsubmit = async e => {
      e.preventDefault();
      await editShared(['title', 'topic', 'level', 'kind'].map(k => ({ path: ['courses', arg, k], value: f[k].value.trim() })), 'Saved');
      close();
    };
    $('#delCourse').onclick = async () => {
      if (!confirm('Delete this course for everyone? Its videos stay on AriTube.')) return;
      await editShared([{ path: ['courses', arg], del: true }], 'Course deleted'); close(); location.hash = '#/series';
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
    body.innerHTML = `<h2>Back up / restore</h2><p>Download a copy of your progress, Watch later, researchers, added videos and stats. Restoring a backup adds it to what is already here: nothing is lost, and your stats are filled in from the backup’s watch history.${CLOUD.user ? ' Because you’re signed in, it’s also saved to your account.' : ''}</p>
      <div class="form-actions" style="justify-content:flex-start"><button class="pill-btn primary" id="dl">Download backup</button><label class="pill-btn" style="display:inline-flex;align-items:center">Restore from file<input type="file" id="ul" accept="application/json" hidden></label></div>`;
    $('#dl').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(S, null, 1)], { type: 'application/json' })); a.download = `aritube-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click(); };
    $('#ul').onchange = async e => {
      let d; try { d = JSON.parse(await e.target.files[0].text()); } catch (err) { return toast('Could not read that file'); }
      // Merge instead of replacing: nothing watched here or on other devices is lost.
      const merged = SyncCore.union(SyncCore.pick(d), SyncCore.pick(S));
      S = Object.assign(defaults(), { apiKey: S.apiKey || d.apiKey || '' }, merged);
      rebuild(); backfillDays(); persist(); close(); render();
      const n = Object.keys(d.watched || {}).length + Object.keys(d.progress || {}).length;
      toast(`Imported ${n} lectures from the backup${CLOUD.user ? ' and synced them' : ''}. Your stats now include them.`);
    };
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

/* ---------------- shared catalog edits (editors only) ---------------- */
async function editShared(ops, msg) {
  if (!window.AriCloud || !CLOUD.editor) return toast('Only editors can change courses');
  try { await window.AriCloud.updateShared(ops); if (msg) toast(msg); }
  catch (e) { toast('Could not save: ' + e.message); throw e; }
}
// Add videos (ids, in order) to a course; `rec(id)` describes a video that isn't on AriTube yet.
async function addToCourseShared(ids, rec, course, ctitle, ckind, topic, level) {
  const inCat = new Set(CAT.videos.map(v => v.id));
  const ops = ids.filter(id => !inCat.has(id) && !SH.videos[id]).map(id => ({ path: ['videos', id], value: { ...rec(id), addedAt: Date.now(), addedBy: CLOUD.user?.name || '' } }));
  if (course === '__new') {
    if (!(ctitle || '').trim()) throw new Error('give the new course a title');
    const cid = 'c-' + slug(ctitle);
    if (SERIES.has(cid)) throw new Error('a course with that title already exists');
    ops.push({ path: ['courses', cid], value: { title: ctitle.trim(), topic, level, kind: ckind || 'course', videos: ids, created: Date.now() } });
  } else if (course) {
    const already = new Set(SERIES.get(course)?.videos || []);
    const fresh = ids.filter(id => !already.has(id));
    if (fresh.length) ops.push({ path: ['courses', course, 'videos'], union: fresh });
  }
  if (ops.length) await window.AriCloud.updateShared(ops);
  S.userVideos = S.userVideos.filter(u => !ids.includes(u.id)); save();
}
function moveInCourse(cid, id, dir) {
  const arr = (SH.courses[cid]?.videos || []).slice(), i = arr.indexOf(id), j = i + dir;
  if (i < 0 || j < 0 || j >= arr.length) return toast(dir < 0 ? 'Already first among the added videos' : 'Already last');
  [arr[i], arr[j]] = [arr[j], arr[i]];
  editShared([{ path: ['courses', cid, 'videos'], value: arr }], 'Moved');
}
document.addEventListener('click', async e => {
  if (e.target.closest('[data-signin]')) { e.preventDefault(); window.AriCloud && window.AriCloud.signIn(); }
  if (e.target.closest('[data-share-mine]')) {
    e.preventDefault();
    const mine = S.userVideos.slice();
    if (!mine.length || !confirm(`Share your ${mine.length} added video(s) with everyone?`)) return;
    await editShared(mine.filter(u => !SH.videos[u.id]).map(u => ({ path: ['videos', u.id], value: { ...u, addedAt: u.added || Date.now(), addedBy: CLOUD.user?.name || '' } })), 'Shared with everyone');
    S.userVideos = []; save(); rebuild(); render(true);
  }
});

/* ---------------- to review: videos found by the nightly search ---------------- */
function pageInbox() {
  setTitle('To review');
  if (!CLOUD.editor) { main().innerHTML = `<div class="empty"><h3>Only editors can review new videos</h3><p>${CLOUD.user ? 'Your account isn’t on the editor list.' : '<a href="#" data-signin style="color:var(--accent)">Sign in</a> first.'}</p></div>`; return; }
  const review = SH.review || {};
  const decided = Object.entries(review).map(([id, r]) => ({ v: VMAP.get(id), r })).filter(x => x.v).sort((a, b) => (b.r.at || 0) - (a.r.at || 0));
  const topicSel = v => `<select data-rtopic="${v.id}">${CAT.topics.map(t => `<option value="${t.id}" ${t.id === v.topics[0] ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>`;
  const row = v => { const { who } = videoMeta(v); return `<div class="rv-row" data-row="${v.id}">
      <a class="thumb" href="#/watch/${v.id}"><img loading="lazy" src="${thumb(v.id)}" alt="">${v.duration ? `<span class="badge-dur">${fmtDur(v.duration)}</span>` : ''}</a>
      <div class="rv-text"><a href="#/watch/${v.id}" class="card-title">${esc(v.title)}</a>
        <div class="card-meta">${who}${v.channel && v.researchers.length ? ' · ' + esc(v.channel) : ''}${v.date ? ' · ' + v.date.replace(/(\d{4})(\d\d)(\d\d)/, '$3/$2/$1') : ''}</div>
        <div class="rv-actions">${topicSel(v)}<button class="pill-btn primary" data-review="accept" data-id="${v.id}">Accept</button><button class="pill-btn" data-review="reject" data-id="${v.id}">Reject</button></div></div>
    </div>`; };
  main().innerHTML = `<div class="page-head"><div><h1>To review</h1><div class="sub">Talks that the nightly search found. Nobody sees them until an editor accepts them. Rejected ones never come back.</div></div></div>
    ${INBOX.length ? `<div class="rv-list">${INBOX.map(row).join('')}</div>` : '<div class="empty"><h3>All done ✓</h3><p>New finds show up here after the nightly search.</p></div>'}
    ${decided.length ? `<div class="row-title"><h2>Decided recently</h2></div><div class="rv-done">${decided.map(({ v, r }) => `<div><span class="${r.d}">${r.d === 'accept' ? '✓ Accepted' : '✕ Rejected'}</span> <a href="#/watch/${v.id}">${esc(v.title)}</a>${r.by ? ` <small>by ${esc(r.by)}</small>` : ''} <button data-review="undo" data-id="${v.id}">Undo</button></div>`).join('')}</div>` : ''}`;
}
function decide(id, d, topic) {
  return editShared([d === 'undo' ? { path: ['review', id], del: true } : { path: ['review', id], value: { d, topic: d === 'accept' ? topic || null : null, by: CLOUD.user?.name || '', at: Date.now() } }],
    d === 'accept' ? 'Accepted: everyone can see it now' : d === 'reject' ? 'Rejected: it won’t come back' : 'Back in the list');
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-review]'); if (!b) return;
  const id = b.dataset.id, d = b.dataset.review;
  const topic = document.querySelector(`[data-rtopic="${id}"]`)?.value;
  b.closest('.rv-row')?.classList.add('leaving');
  const bar = b.closest('.check-bar');
  await decide(id, d, topic).then(() => bar && bar.remove(), () => b.closest('.rv-row')?.classList.remove('leaving'));
});
// Decisions that tools/apply_review.py already moved into the catalog are no longer needed online.
let pruned = false;
function pruneReview() {
  if (pruned || !CLOUD.editor || !window.AriCloud) return;
  const done = Object.keys(SH.review || {}).filter(id => !CAT.videos.some(v => v.id === id && v.inbox));
  pruned = true;
  if (done.length) window.AriCloud.updateShared(done.map(id => ({ path: ['review', id], del: true }))).catch(() => {});
}

/* ---------------- my stats ---------------- */
function pageStats() {
  setTitle('My stats');
  const st = streaks();
  const now = new Date(), todayK = dayKey(now);
  const keys = Object.keys(S.days).sort();
  const total = keys.reduce((a, k) => a + daySecs(k), 0);
  const weekStart = new Date(now); weekStart.setDate(now.getDate() - ((now.getDay() + 6) % 7)); // Monday
  const week = keys.filter(k => k >= dayKey(weekStart)).reduce((a, k) => a + daySecs(k), 0);
  const finished = [...VMAP.values()].filter(v => isWatched(v.id));
  const coursesDone = SERS.filter(s => s.videos.length && s.videos.every(id => !VMAP.has(id) || isWatched(id))).length;
  const inProgress = SERS.map(s => { const vs = s.videos.filter(id => VMAP.has(id)); return { s, n: vs.length, done: vs.filter(isWatched).length }; })
    .filter(x => x.done > 0 && x.done < x.n).sort((a, b) => b.done / b.n - a.done / a.n);

  // calendar heatmap: the last 26 weeks, one column per week (Mon at the top)
  const WEEKS = 26, start = new Date(weekStart); start.setDate(start.getDate() - 7 * (WEEKS - 1));
  const level = sec => sec <= 0 ? 0 : sec < STREAK_MIN ? 1 : sec < 1800 ? 2 : sec < 3600 ? 3 : 4;
  const cols = [];
  for (let w = 0; w < WEEKS; w++) {
    const cells = [];
    for (let d = 0; d < 7; d++) {
      const day = new Date(start); day.setDate(start.getDate() + w * 7 + d);
      const k = dayKey(day), sec = daySecs(k), future = k > todayK;
      const label = `${day.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })} · ${sec ? fmtMins(sec) : 'nothing watched'}`;
      cells.push(future ? '<i class="hm-cell hm-future"></i>' : `<i class="hm-cell l${level(sec)}${k === todayK ? ' today' : ''}" data-tip="${esc(label)}" aria-label="${esc(label)}"></i>`);
    }
    const first = new Date(start); first.setDate(start.getDate() + w * 7);
    const month = first.getDate() <= 7 ? first.toLocaleDateString(undefined, { month: 'short' }) : '';
    cols.push(`<div class="hm-col"><span class="hm-month">${month}</span>${cells.join('')}</div>`);
  }

  // finished lectures by topic, in hours
  const byTopic = new Map();
  for (const v of finished) { const t = v.topics[0] || 'talks'; byTopic.set(t, (byTopic.get(t) || 0) + (v.duration || S.progress[v.id]?.d || 0)); }
  const topics = [...byTopic.entries()].sort((a, b) => b[1] - a[1]);
  const maxT = Math.max(1, ...topics.map(t => t[1]));
  const firstDay = keys.find(k => Object.keys(S.days[k]).some(d => d !== 'import'));

  const tile = (n, label, sub = '') => `<div class="stat"><b>${n}</b><span>${label}</span>${sub ? `<small>${sub}</small>` : ''}</div>`;
  main().innerHTML = `<div class="page-head"><div><h1>My stats</h1><div class="sub">${CLOUD.user ? 'Counted on every device where you’re signed in.' : CLOUD.available ? 'Counted in this browser. <a href="#" data-signin style="color:var(--accent)">Sign in</a> to count every device.' : 'Counted in this browser.'}</div></div></div>
    <div class="stat-row stats-tiles">
      ${tile(`🔥 ${st.cur}`, st.cur === 1 ? 'day streak' : 'day streak', st.todayDone ? 'Today counts ✓' : st.cur ? `Watch ${fmtMins(STREAK_MIN - daySecs(todayK))} today to keep it` : `Watch ${fmtMins(STREAK_MIN - daySecs(todayK))} today to start one`)}
      ${tile(st.best, 'longest streak', 'days')}
      ${tile(fmtHours(week), 'hours this week')}
      ${tile(fmtHours(total), 'hours in total')}
      ${tile(finished.length, 'lectures finished')}
      ${tile(coursesDone, 'courses finished')}
    </div>
    <div class="row-title"><h2>Watching time, last 6 months</h2></div>
    <div class="heatmap-wrap">
      <div class="heatmap"><div class="hm-days"><span></span><span>Mon</span><span></span><span>Wed</span><span></span><span>Fri</span><span></span><span></span></div>${cols.join('')}</div>
      <div class="hm-legend">Less <i class="hm-cell l0"></i><i class="hm-cell l1"></i><i class="hm-cell l2"></i><i class="hm-cell l3"></i><i class="hm-cell l4"></i> More <span>· a day counts for the streak after 10 minutes</span></div>
      ${firstDay ? `<p class="hm-note">Exact counting started on ${new Date(firstDay + 'T12:00').toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}. Earlier days are estimated from your watch history.</p>` : '<p class="hm-note">Days before today are estimated from your watch history.</p>'}
    </div>
    ${topics.length ? `<div class="row-title"><h2>Finished lectures by topic (hours)</h2></div>
      <div class="bars">${topics.map(([t, sec]) => `<div class="bar-row" data-tip="${esc(TOPICS.get(t)?.name || t)}: ${fmtHours(sec)} h"><span class="bar-label">${esc(TOPICS.get(t)?.name || t)}</span><span class="bar-track"><i style="width:${(sec / maxT * 100).toFixed(1)}%"></i></span><span class="bar-val">${fmtHours(sec)}</span></div>`).join('')}</div>` : ''}
    ${inProgress.length ? `<div class="row-title"><h2>Courses in progress</h2></div>
      <div class="bars">${inProgress.slice(0, 10).map(x => `<a class="bar-row" href="#/series/${x.s.id}" data-tip="${x.done} of ${x.n} lectures watched"><span class="bar-label">${esc(x.s.title)}</span><span class="bar-track"><i style="width:${(x.done / x.n * 100).toFixed(1)}%"></i></span><span class="bar-val">${x.done}/${x.n}</span></a>`).join('')}</div>` : ''}`;
}
// small tooltip for the heatmap cells and bars
document.addEventListener('mouseover', e => {
  const el = e.target.closest('[data-tip]'), tip = $('#tip');
  if (!el) { tip.hidden = true; return; }
  tip.textContent = el.dataset.tip; tip.hidden = false;
  const r = el.getBoundingClientRect();
  tip.style.left = Math.min(innerWidth - tip.offsetWidth - 8, Math.max(8, r.left + r.width / 2 - tip.offsetWidth / 2)) + 'px';
  tip.style.top = (r.top - tip.offsetHeight - 6) + 'px';
});

/* ---------------- top bar: streak and account ---------------- */
function renderTop() {
  const st = streaks();
  const chip = $('#streakChip');
  chip.hidden = !st.cur && !CLOUD.user;
  chip.textContent = `🔥 ${st.cur}`;
  chip.classList.toggle('pending', !st.todayDone);
  chip.title = st.todayDone ? `${st.cur}-day streak` : `${st.cur}-day streak. Watch ${fmtMins(STREAK_MIN - daySecs(dayKey()))} today to ${st.cur ? 'keep it' : 'start one'}.`;
  const acc = $('#account');
  if (!CLOUD.available) { acc.innerHTML = ''; return; }
  const u = CLOUD.user;
  acc.innerHTML = u
    ? `<button class="account-btn ${CLOUD.status}" data-account aria-label="Account">${u.photo ? `<img src="${esc(u.photo)}" alt="" referrerpolicy="no-referrer">` : avatar(u.name || '?')}</button>`
    : `<button class="pill-btn primary" data-signin>Sign in</button>`;
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-account]'); if (!b) return;
  e.stopPropagation();
  const old = $('.popover'); if (old) { old.remove(); return; }
  const u = CLOUD.user;
  const status = { ok: '✓ Synced', syncing: 'Syncing…', error: '⚠︎ Sync problem, will retry', off: '' }[CLOUD.status] || '';
  const pop = document.createElement('div'); pop.className = 'popover';
  pop.innerHTML = `<div class="pop-head"><b>${esc(u.name || '')}</b><span>${esc(u.email || '')}</span><span>${status}${CLOUD.editor ? ' · Editor' : ''}</span></div>
    <button data-acc="stats">My stats</button><button data-acc="sync">Sync now</button><button data-acc="out">Sign out</button>`;
  document.body.appendChild(pop);
  const r = b.getBoundingClientRect();
  pop.style.top = r.bottom + 6 + 'px'; pop.style.left = Math.max(8, r.right - pop.offsetWidth) + 'px';
  pop.addEventListener('click', async ev => {
    const a = ev.target.closest('[data-acc]'); if (!a) return; pop.remove();
    if (a.dataset.acc === 'stats') location.hash = '#/stats';
    if (a.dataset.acc === 'sync') { await window.AriCloud.syncNow(); toast(CLOUD.status === 'error' ? 'Sync failed' : 'Synced'); }
    if (a.dataset.acc === 'out') { await window.AriCloud.signOut(); toast('Signed out'); }
  });
});

/* ---------------- interface for cloud.js ---------------- */
function refresh() {
  rebuild();
  const r = (location.hash || '#/').split(/[/?]/)[1];
  if (r === 'watch' || r === 'tv') { sidebar(); renderTop(); } else { render(true); }
}
window.AriApp = {
  getState: () => S,
  replaceState(st) { S = Object.assign(defaults(), { apiKey: S.apiKey, backfilled: true }, st); persist(); refresh(); },
  resetState() { S = Object.assign(defaults(), { apiKey: S.apiKey }); persist(); refresh(); },
  setUser(u, editor) { CLOUD.user = u; CLOUD.editor = !!(u && editor); CLOUD.status = u ? CLOUD.status : 'off'; refresh(); pruneReview(); },
  setShared(sh) { SH = { videos: {}, courses: {}, review: {}, ...(sh || {}) }; try { localStorage.setItem('aritube:shared', JSON.stringify(SH)); } catch (e) {} refresh(); pruneReview(); },
  setSyncStatus(st) { CLOUD.status = st; renderTop(); },
  cloudReady() { CLOUD.available = true; renderTop(); },
  toast,
};

/* ---------------- router ---------------- */
let lastRoute = '';
function render(keepScroll) {
  const h = location.hash || '#/';
  const [path, qs] = h.slice(1).split('?'); const params = new URLSearchParams(qs || '');
  const parts = path.split('/').filter(Boolean);
  if (h !== lastRoute) { moreLimit = PAGE; }
  if (parts[0] !== 'watch' && parts[0] !== 'tv') { destroyPlayer(); document.body.classList.remove('tv'); }
  sidebar(); renderTop();
  const sc = scrollY;
  switch (parts[0]) {
    case undefined: pageHome(); break;
    case 'picks': pageList('Picks for Ari', 'Hand-picked lectures, schools and talks.', V.filter(v => v.pick)); break;
    case 'all': pageList('Everything', `${V.length} videos`, V); break;
    case 'new': { const cut = Date.now() - 30 * 864e5, at = v => v.addedAt || (v.added ? Date.parse(v.added + 'T12:00') : 0);
      pageList('New on AriTube', 'Talks added in the last 30 days, newest first. New talks by the researchers are found automatically every night.' + (CLOUD.editor && INBOX.length ? ' The ones marked <b>To check</b> are visible only to editors until someone accepts them.' : ''),
        V.concat(CLOUD.editor ? INBOX : []).filter(v => at(v) > cut).sort((a, b) => isPending(b) - isPending(a) || at(b) - at(a)), { showDate: true }); break; }
    case 'stats': pageStats(); break;
    case 'inbox': pageInbox(); break;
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
if (!S.backfilled) backfillDays();
render();
})();
