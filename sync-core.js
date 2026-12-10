/* AriTube sync core: pure functions that compare and merge personal state.
   No Firebase here, so the logic can be tested on its own.
   Used by cloud.js (Firebase) through window.SyncCore. */
(() => {
'use strict';

// Keys that are saved to the cloud, and how deep each map goes.
// For a map, each entry is saved as its own field, so two devices that change
// different entries at the same time don't overwrite each other.
const KEYS = ['progress', 'watched', 'follow', 'days', 'later', 'hidden', 'userResearchers', 'userVideos', 'autoplay'];
const DEPTH = { progress: 1, watched: 1, follow: 1, days: 2 };

const clone = x => x === undefined ? undefined : JSON.parse(JSON.stringify(x));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isObj = x => x && typeof x === 'object' && !Array.isArray(x);

function pick(state) {
  const out = {};
  for (const k of KEYS) if (state[k] !== undefined) out[k] = clone(state[k]);
  return out;
}

// List the changes that turn `base` into `cur`, as [{path, value}] or [{path, del: true}].
function diff(cur, base) {
  const ops = [];
  const walk = (a, b, path, depth) => {
    if (depth > 0 && isObj(a) && isObj(b)) {
      for (const k of Object.keys(a)) if (!same(a[k], b[k])) walk(a[k], b[k], path.concat(k), depth - 1);
      for (const k of Object.keys(b)) if (!(k in a)) ops.push({ path: path.concat(k), del: true });
    } else if (a === undefined) ops.push({ path, del: true });
    else ops.push({ path, value: clone(a) });
  };
  for (const k of KEYS) if (!same(cur[k], base[k])) walk(cur[k], base[k], [k], DEPTH[k] || 0);
  return ops;
}

// Apply a list of changes to a copy of `obj`.
function apply(obj, ops) {
  const out = clone(obj || {});
  for (const op of ops) {
    let o = out;
    for (const k of op.path.slice(0, -1)) { if (!isObj(o[k])) o[k] = {}; o = o[k]; }
    const last = op.path[op.path.length - 1];
    if (op.del) delete o[last]; else o[last] = clone(op.value);
  }
  return out;
}

// Combine two states that were never synced with each other (for example the first
// time that someone signs in on a device). Nothing is lost: for each video, the most
// recent progress wins, and lists are joined.
function union(a, b) {
  a = a || {}; b = b || {};
  const out = {};
  const progress = { ...(b.progress || {}) };
  for (const [id, p] of Object.entries(a.progress || {})) if (!progress[id] || (p.ts || 0) > (progress[id].ts || 0)) progress[id] = p;
  out.progress = progress;
  const watched = { ...(b.watched || {}) };
  for (const [id, t] of Object.entries(a.watched || {})) watched[id] = Math.max(t || 0, watched[id] || 0);
  out.watched = watched;
  out.follow = { ...(b.follow || {}), ...(a.follow || {}) };
  const days = clone(b.days || {});
  for (const [d, devs] of Object.entries(a.days || {})) {
    days[d] = days[d] || {};
    for (const [dev, s] of Object.entries(devs)) days[d][dev] = Math.max(s || 0, days[d][dev] || 0);
  }
  out.days = days;
  const uniq = arr => [...new Set(arr)];
  out.later = uniq([...(a.later || []), ...(b.later || [])]);
  out.hidden = uniq([...(a.hidden || []), ...(b.hidden || [])]);
  const byId = (x, y) => { const m = new Map(); for (const it of [...(y || []), ...(x || [])]) m.set(it.id, it); return [...m.values()]; };
  out.userResearchers = byId(a.userResearchers, b.userResearchers);
  out.userVideos = byId(a.userVideos, b.userVideos).sort((p, q) => (q.added || 0) - (p.added || 0));
  out.autoplay = a.autoplay !== undefined ? a.autoplay : b.autoplay;
  for (const k of KEYS) if (out[k] === undefined) delete out[k];
  return out;
}

window.SyncCore = { KEYS, pick, diff, apply, union, clone, same };
})();
