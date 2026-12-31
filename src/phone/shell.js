// The frame around the screens: where the user is, the phone's own Back, scrolling kept, the tabs, and the state of the connection.
import { h, fill, icon, button } from './util.js';
import { S, can, projectOf, paneOf, calling, kept } from './state.js';

/**
 * A screen is a plain object kept in the history: {} the projects, { settings }, { project } its agents, { project, pane } one agent, { project, note: name }, { project, asset: path },
 * and { project, X: true } for the others. Notices sent by the PC use the same words.
 * A view is made by VIEWS[name](screen) -> { el, update?(type, payload), destroy?() }. It is built once: a cut connection never builds it again.
 */
export const VIEWS = {};
const NAMES = ['settings', 'pane', 'add', 'make', 'game', 'review', 'notes', 'note', 'team', 'assets', 'asset', 'library', 'map', 'versions', 'more'];
const nameOf = (s) => (!S.pc ? 'welcome' : s.settings ? 'settings' : !projectOf(s.project) || (s.pane && !paneOf(s)) ? 'home' : NAMES.find((k) => s[k]) ?? 'agents');

const strip = ({ layer, depth, ...s }) => s; // eslint-disable-line no-unused-vars
export let screen = strip(history.state ?? {});
let depth = history.state?.depth ?? 0, view = null, shownName = '', shownKey = '';
if (history.state?.layer) history.replaceState({ ...screen, depth }, '');
const keyOf = (s) => JSON.stringify(s);

const $app = document.getElementById('app');
const stage = h('div.stage-area'), bar = h('nav.tabbar', { 'aria-label': 'Parties du projet' }), net = h('div.net', { role: 'status', hidden: true });
$app.append(stage, bar, net);

// --- Moving ---------------------------------------------------------------------------------------------
/** replace: takes the place of the current screen (tabs, or a screen that is over). */
export function go(next, replace = false) {
  if (pending) return void busy.then(() => go(next, replace));
  while (layers.length) layers.pop().close(); // nothing stays on top of another screen
  if (!replace) { depth++; tops.delete(keyOf(next)); }
  history[replace ? 'replaceState' : 'pushState']({ ...next, depth }, '');
  screen = next;
  mount(replace ? '' : 'in');
}
export function up() {
  if (pending) return void busy.then(up);
  if (depth > 0) return history.back();
  const { project, pane, note: n, asset, add, review, map, versions, library, team, notes } = screen;
  go(n ? { project, notes: true } : asset ? { project, assets: true } : (map || versions || library || team || notes) ? { project, more: true } : pane || add || review ? { project } : {}, true);
}
export const back = () => button('', 'retour', up, 'ghost', { title: 'Retour' });

// Dialogs and full screens sit on top of a screen: Back closes them first. history.back() answers later: steps wait for each other.
const layers = [];
let busy = Promise.resolve(), pending = 0, popped = null;
function step(fn) {
  if (!pending) { const p = fn(); if (p) { pending++; busy = p.finally(() => { pending--; }); } return; }
  pending++;
  busy = busy.then(fn).finally(() => { pending--; });
}
/** close () is called by Back. Returns what to call when it closes any other way. */
export function layer(close) {
  const it = { close, pushed: false };
  layers.push(it);
  step(() => { if (layers.includes(it)) { history.pushState({ ...screen, depth, layer: layers.indexOf(it) + 1 }, ''); it.pushed = true; } });
  return () => {
    const i = layers.indexOf(it);
    if (i < 0) return;
    layers.splice(i, 1);
    if (it.pushed) step(() => new Promise((resolve) => { const t = setTimeout(() => popped?.(), 600); popped = () => { clearTimeout(t); popped = null; resolve(); }; history.back(); }));
  };
}
addEventListener('popstate', (e) => {
  if (popped) return popped();
  const state = e.state ?? {}, top = state.layer ?? 0;
  if (layers.length > top) { while (layers.length > top) layers.pop().close(); return; }
  if (top) return history.back(); // a dialog that is over
  const inwards = (state.depth ?? 0) > depth;
  depth = state.depth ?? 0; screen = strip(state);
  mount(inwards ? 'in' : 'out');
});

// --- Scrolling kept ----------------------------------------------------------------------------------------
const tops = new Map(); // screen -> where its list was
/** The scrolled part of a screen. What it holds may come later: the place is found again as it grows, unless the user moves first. */
function hold(el, key) {
  const box = el.querySelector('.scroll');
  if (!box) return () => {};
  let want = tops.get(key) ?? 0;
  const tryIt = () => { if (want > 0) { box.scrollTop = want; if (Math.abs(box.scrollTop - want) < 2) want = 0; } };
  const stop = () => { want = 0; };
  box.addEventListener('scroll', () => { if (!want) tops.set(key, box.scrollTop); }, { passive: true });
  for (const t of ['touchstart', 'wheel']) box.addEventListener(t, stop, { passive: true });
  const ro = new ResizeObserver(tryIt);
  for (const child of box.children) ro.observe(child);
  tryIt();
  return () => ro.disconnect();
}
let unhold = () => {};

function mount(way = '') {
  view?.destroy?.(); unhold();
  document.activeElement?.blur?.();
  const name = nameOf(screen);
  if (screen.project && projectOf(screen.project)) kept.set('dernier', screen.project);
  shownName = name; shownKey = keyOf(screen);
  view = VIEWS[name](screen, way);
  view.el.classList.add('vue', ...(way ? [`vue-${way}`] : []));
  stage.replaceChildren(view.el);
  unhold = hold(view.el, shownKey);
  drawBar(); drawNet();
}
/** Builds the screen only when another one must be seen: the first answer of the PC, or something that is gone. */
export function settle() {
  const name = nameOf(screen);
  if (view && name === shownName) return false;
  if (name === 'home' && (screen.project || screen.pane)) { const p = projectOf(screen.project) && { project: screen.project }; go(p ?? {}, true); return true; }
  mount();
  return true;
}
export const rebuild = () => mount();
/** Passes an event on to the screen. */
export function update(type, payload) { view?.update?.(type, payload); drawBar(); drawNet(); }

/** The frame of a screen. body goes in the scrolled part; dock stays under the thumb. */
export function page({ title, sub, left = back(), actions, body, dock, cls = '', fixed }) {
  const strong = h('strong', {}, title), small = h('small', {}, sub);
  small.hidden = !sub;
  const flow = h('div.flow', {}, body);
  const el = h('section', { class: cls }, h('header.top', {}, left, h('div.titles', {}, strong, small), actions), fixed ?? h('div.scroll', {}, flow), dock);
  return { el, flow, strong, small, head(t, s) { if (strong.textContent !== t) strong.textContent = t; if (small.textContent !== (s || '')) small.textContent = s || ''; small.hidden = !s; } };
}

// --- Tabs ------------------------------------------------------------------------------------------------------
const MORE = ['more', 'notes', 'team', 'map', 'versions', 'library'];
/** At most five, at the thumb. */
export function drawBar() {
  const p = shownName !== 'welcome' && projectOf(screen.project);
  const shown = p && !['pane', 'add', 'review', 'note', 'asset', 'settings', 'home'].includes(shownName);
  bar.hidden = !shown;
  document.body.classList.toggle('tabs-on', !!shown);
  if (!shown) return;
  const waiting = p.panes.filter(calling).length, reviews = p.reviews?.length ?? 0;
  const all = [['agents', 'Agents', 'agents', waiting], can() && ['assets', 'Assets', 'assets', reviews], S.jobs && ['make', 'Atelier', 'atelier'], S.jobs && ['game', 'Jeu', 'jeu', 0, can() && S.gameNeeds?.[p.id]], (S.notes || can()) && ['more', 'Plus', 'dots']].filter(Boolean);
  const on = MORE.includes(shownName) ? 'more' : shownName, key = JSON.stringify([p.id, on, all]);
  if (bar.key === key) return; // a tab replaced under the finger misses its touch
  bar.key = key;
  fill(bar, all.map(([k, label, ic, n, dot]) => h('button', { type: 'button', 'aria-current': k === on ? 'page' : null, 'aria-label': n ? `${label}, ${n} en attente` : null, onclick: () => {
    if (k === shownName) return document.querySelector('.vue .scroll')?.scrollTo({ top: 0, behavior: 'smooth' });
    go(k === 'agents' ? { project: p.id } : { project: p.id, [k]: true }, true);
  } }, h('span.tab-pic', {}, icon(ic, 23), n > 0 && h('b.count', {}, n > 99 ? '99+' : String(n)), dot && h('i.need')), h('span', {}, label))));
}

// --- The connection, told without moving anything ------------------------------------------------------------------
const SAY = { connexion: 'Reconnexion à ton PC…', absent: 'Ton PC ne répond pas', plein: 'Trop de téléphones connectés', sans: 'Aucun PC relié' };
let netTimer, details = () => {};
export const onDetails = (fn) => { details = fn; };
let renewed = false;
/** A new version of the page waits for a reload. */
export function offerReload() { renewed = true; drawNet(); }
export function drawNet() {
  const line = S.line && S.pc ? S.line : renewed && !S.line ? 'neuf' : null;
  if (net.line === line) return;
  net.line = line;
  clearTimeout(netTimer);
  if (!line) { net.hidden = true; return; }
  netTimer = setTimeout(() => {
    fill(net, line === 'neuf' ? h('button.net-pill', { type: 'button', onclick: () => location.reload() }, icon('redo', 15), 'Nouvelle version : actualiser')
      : line === 'connexion' ? h('span.net-pill', {}, h('i.pulse'), SAY[line]) : h('button.net-pill.bad-line', { type: 'button', onclick: () => details() }, SAY[line], h('u', {}, 'Que faire ?')));
    net.hidden = false;
  }, line === 'connexion' ? 1200 : 0); // most cuts last an instant
}

// --- The keyboard covers the page instead of shrinking it: follow what is really visible ------------------------------
let tallest = 0, wide = 0;
const seen = () => {
  const v = visualViewport, height = v.height * v.scale;
  if (Math.abs(innerWidth - wide) > 40) { wide = innerWidth; tallest = 0; }
  tallest = Math.max(tallest, height);
  document.body.style.setProperty('--seen', `${height}px`);
  document.body.classList.toggle('keyboard', height < tallest * 0.8 && !!document.activeElement?.matches('input, textarea'));
  if (v.scale === 1) scrollTo(0, 0);
};
visualViewport.addEventListener('resize', seen); visualViewport.addEventListener('scroll', () => { if (visualViewport.scale === 1) scrollTo(0, 0); }); seen();
