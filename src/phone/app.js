// The phone's page. It starts here: the code, the connection, the screens, and what the PC tells.
import { toast } from './util.js';
import { S, kept, projectOf, IPHONE } from './state.js';
import { on, connect, readCode, load } from './net.js';
import { VIEWS, screen, go, settle, update, drawNet, onDetails } from './shell.js';
import { welcome, home, whatToDo } from './home.js';
import { agents, newAgent } from './agents.js';
import { agent } from './term.js';
import { review } from './review.js';
import { assets, asset, library } from './assets.js';
import { workshop } from './atelier.js';
import { game } from './game.js';
import { notes, note } from './notes.js';
import { team } from './team.js';
import { more, map, versions } from './project.js';
import { settings } from './settings.js';
import { retryThumbs } from './preview.js';
import { startWorker, keepSubscribed } from './install.js';
import './theme.js';

Object.assign(VIEWS, { welcome, home, agents, pane: agent, add: newAgent, review, assets, asset, library, make: workshop, game, notes, note, team, more, map, versions, settings });
onDetails(whatToDo);
window.addEventListener('unhandledrejection', (e) => { if (!(e.reason instanceof TypeError || e.reason instanceof ReferenceError)) e.preventDefault(); }); // what the PC refused was already shown

// On an iPhone, an icon without a start_url opens the address it was made from, code included (see install.js). Everywhere else the manifest is whole.
if (!IPHONE) document.querySelector('link[rel=manifest]').href = 'app.webmanifest';

// --- What the PC says ----------------------------------------------------------------------------------
on.line = () => { drawNet(); update('line'); };
on.ready = () => {
  keepSubscribed();
  const to = wish && wishes[wish]?.();
  wish = null;
  if (to) return go(to, true);
  if (!settle()) update('sync'); // what is on screen stays, and is only refreshed
  retryThumbs();
};
let late = null;
on.event = (type, d) => {
  const p = projectOf(d?.projectId);
  if (type === 'toast') return toast(d.text, d.bad);
  if (type === 'reviews' && p) p.reviews = d.reviews;
  if (type === 'holder' && p) p.holder = d.holder;
  if (type === 'paneGone' && p) { p.panes = p.panes.filter((x) => x.id !== d.paneId); if (settle()) return; }
  if (type === 'pane') {
    if (!p) return again(); // a project made since
    const i = p.panes.findIndex((x) => x.id === d.id);
    if (i < 0) p.panes.push(d); else p.panes[i] = d;
  }
  if (type === 'projects' || type === 'profile') return again();
  update(type, d);
};
/** Something larger changed: everything is read again, once. */
function again() { clearTimeout(late); late = setTimeout(() => load().catch(() => {}), 300); }

// --- Start ----------------------------------------------------------------------------------------------------
// The icon's shortcuts name a part, not a project: the last one seen, or the one that waits.
const last = () => projectOf(kept.get('dernier')) ?? S.projects[0];
const wishes = {
  valider: () => { const p = [last(), ...S.projects].find((x) => x?.reviews?.length); return p ? { project: p.id, review: true } : {}; },
  creer: () => last() && { project: last().id, make: true },
  jeu: () => last() && { project: last().id, game: true },
};
let wish = null, first = null;
function readWish() {
  const [, what, value] = /^#(voir|aller)=(.*)$/.exec(location.hash) ?? [];
  if (!what) return;
  history.replaceState(history.state, '', '/');
  if (what === 'aller') wish = value;
  else try { first = JSON.parse(decodeURIComponent(value)) ?? {}; } catch { /* the projects, then */ }
}
readCode();
readWish();
if (first) go(first, true); else settle();
first = null;
addEventListener('hashchange', () => { readWish(); const to = first ?? (S.pc && wish && wishes[wish]?.()); first = null; if (!to) return; wish = null; go(to); });
navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data && JSON.stringify(e.data) !== JSON.stringify(screen)) go(e.data); }); // a notice was touched
startWorker();
connect();
