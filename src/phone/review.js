// The creations to judge: all of them, grouped by request, then one at a time with the answers under the thumb.
import { h, fill, icon, button, toast, confirmBox, act, empty, paint } from './ui.js';
import { can, projectOf, isSolid } from './state.js';
import { call, load } from './net.js';
import { go, page, up } from './shell.js';
import { thumb, preview } from './preview.js';

const SAID = { true: ['Accepté', 'check', 'ok'], false: ['À refaire', 'redo', 'redo'], reject: ['Refusé', 'x', 'no'], gone: ['Supprimé', 'trash', 'no'], else: ['Déjà jugé', 'check', 'ok'] };
const seats = new Map(); // project -> [{ a, done, el }] : a creation judged keeps its place until the list is opened again, so that nothing moves under the finger
// The same words and the same order as on the PC (src/ui/assets.js).
const ANSWERS = [[true, 'Accepter', 'check', 'yes', 'Bon pour le jeu'], [false, 'À refaire', 'redo', '', 'L’agent refait'], ['reject', 'Refuser', 'x', 'no', 'Idée abandonnée'], ['gone', 'Supprimer', 'trash', 'no', 'À la corbeille']];
const DONE = { true: ['Accepté', 'acceptées'], false: ['À refaire', 'à refaire'], reject: ['Refusé', 'refusées'], gone: ['Supprimé'] };
const remarks = {}, sending = new Set(); // remarks being typed, by creation

const idOf = (a) => `${a.requestId ?? ''} ${a.path} ${a.current ?? ''}`;
/** Follows what the PC says: new ones at the end of their request, those judged elsewhere marked. */
function seat(id) {
  const list = seats.get(id) ?? seats.set(id, []).get(id), waiting = projectOf(id)?.reviews ?? [], ids = new Set(waiting.map(idOf));
  for (const s of list) if (!s.done && !ids.has(idOf(s.a)) && !sending.has(s.a.path)) s.done = 'else';
  for (const a of waiting) {
    const at = list.find((s) => s.a.path === a.path);
    if (at) { if (idOf(at.a) !== idOf(a) || (at.done && !at.sure)) Object.assign(at, { done: undefined, sure: false }); at.a = a; continue; } // made again: it waits again
    const same = a.requestId ? list.findLastIndex((s) => s.a.requestId === a.requestId) : -1;
    list.splice(same < 0 ? list.length : same + 1, 0, { a });
  }
  return list;
}
const open = (id) => seat(id).filter((s) => !s.done);
const groupsOf = (list) => { const g = new Map(); for (const s of list) { const k = s.a.requestId || s.a.path; if (!g.has(k)) g.set(k, []); g.get(k).push(s); } return [...g.values()]; };

/** Sends one answer for some creations, or deletes one. Their places are marked at once, and given back if the PC refuses. */
async function judge(id, some, answer) {
  const paths = some.map((s) => s.a.path), remark = remarks[`${id} ${paths[0]}`] ?? '';
  if (answer === 'gone' && !await confirmBox('Supprimer cette création ?', `« ${some[0].a.name} » part à la corbeille du PC, et l’agent est prévenu.`, 'Supprimer')) return false;
  const seen = Object.fromEntries(some.map((s) => [s.a.path, s.seen ?? s.a.current])); // what is on screen: the PC refuses an answer about something else
  paths.forEach((x) => sending.add(x));
  try {
    const left = answer === 'gone' ? await call('deleteAsset', id, paths[0]) : some.length > 1 && can() ? await call('verdictAll', id, paths, answer, remark, seen) : await call('verdict', id, paths[0], answer, remark, seen);
    for (const s of some) { s.done = String(answer); s.sure = true; delete remarks[`${id} ${s.a.path}`]; }
    const p = projectOf(id);
    if (p) p.reviews = p.reviews.filter((a) => !some.some((s) => idOf(s.a) === idOf(a)));
    toast(open(id).length ? `${some.length > 1 ? `${some.length} créations ${DONE[answer][1]}` : DONE[answer][0]}${left > 0 ? ` · encore ${left} variante${left > 1 ? 's' : ''} avant de répondre à l’agent` : ''}` : 'Tout est jugé, bravo !');
    return true;
  } catch (e) { paths.forEach((x) => sending.delete(x)); await load().catch(() => {}); throw e; // changed meanwhile: the new one is shown, the remark stays
  } finally { paths.forEach((x) => sending.delete(x)); }
}

export const review = (screen, way) => (screen.at ? one(screen) : all(screen, way));

// --- The list ---------------------------------------------------------------------------------------------------
function all({ project: id }, way) {
  if (way !== 'out') seats.set(id, (seats.get(id) ?? []).filter((s) => !s.done)); // opened again: only what waits
  const list = h('div.judging'), none = h('div', { hidden: true }, empty('check', 'Tout est jugé, bravo !', 'Les prochaines créations des agents arriveront ici.', button('Retour au projet', 'retour', up)));
  const v = page({ title: 'À valider', body: [list, none] }), tiles = new Map(), blocks = new Map();
  const show = (s) => go({ project: id, review: true, at: s.a.path });
  /** A tile is made once; judged, only its label changes. */
  const tile = (s, one) => {
    let t = tiles.get(s);
    if (!t) {
      const pic = h('div.tile-pic'), name = h('strong'), detail = h('small'), mark = h('b.mark', { hidden: true });
      t = { el: h(one ? 'button.judge-row' : 'button.judge-tile', { type: 'button', onclick: () => show(s) }, pic, h('span.tile-text', {}, name, detail), mark), pic, name, detail, mark };
      tiles.set(s, t);
    }
    if (t.shown !== idOf(s.a)) { t.shown = idOf(s.a); s.seen = s.a.current; t.pic.className = `tile-pic k-${s.a.kind}`; fill(t.pic, thumb(id, s.a)); t.name.textContent = s.a.name; t.detail.textContent = one ? [s.a.agent, s.a.question].filter(Boolean).join(' : ') : ''; }
    if (t.done !== s.done) {
      t.done = s.done;
      const [label, ic, cls] = SAID[s.done] ?? [];
      t.mark.hidden = !s.done; t.mark.className = `mark ${cls ?? ''}`; t.el.classList.toggle('judged', !!s.done);
      if (s.done) fill(t.mark, icon(ic, 13), label);
    }
    return t.el;
  };
  const draw = () => {
    const seated = seat(id), left = seated.filter((s) => !s.done).length;
    v.head('À valider', [projectOf(id)?.name, left ? `${left} en attente` : 'terminé'].filter(Boolean).join(' · '));
    none.hidden = seated.length > 0;
    let before = null;
    const used = new Set();
    for (const g of groupsOf(seated)) {
      const key = g[0].a.requestId || g[0].a.path, lot = g.length > 1;
      let b = blocks.get(key);
      if (!b || b.lot !== lot) { b?.el.remove(); b = { lot, el: lot ? h('section.lot') : h('div.solo'), tiles: h('div.lot-tiles'), foot: h('div.row.stretch.lot-foot') }; if (lot) b.el.append(h('div.lot-head', {}, h('h2', {}, `${g[0].a.agent ?? 'Un agent'} propose ${g.length} variantes`), h('p.muted.clamp', {}, g[0].a.question)), b.tiles, b.foot); blocks.set(key, b); }
      used.add(key);
      const into = lot ? b.tiles : b.el;
      g.forEach((s, i) => { const t = tile(s, !lot); if (into.children[i] !== t) into.insertBefore(t, into.children[i] ?? null); });
      if (lot) {
        const w = g.filter((s) => !s.done);
        b.el.querySelector('h2').textContent = `${g[0].a.agent ?? 'Un agent'} propose ${g.length} variantes`;
        paint(b.foot, [w.length, can()], () => (w.length > 1 && can() ? [button(`Tout accepter (${w.length})`, 'check', act(async () => { await judge(id, w, true); draw(); })), button(`Tout refuser (${w.length})`, 'x', act(async () => { await judge(id, w, 'reject'); draw(); }), 'danger')] : h('p.muted', {}, w.length ? 'Une seule attend encore.' : 'Toutes jugées.')));
      }
      if (before ? before.nextSibling !== b.el : list.firstChild !== b.el) list.insertBefore(b.el, before ? before.nextSibling : list.firstChild);
      before = b.el;
    }
    for (const [k, b] of blocks) if (!used.has(k)) { b.el.remove(); blocks.delete(k); }
  };
  draw();
  return { el: v.el, update: (t) => { if (['sync', 'reviews'].includes(t)) draw(); } };
}

// --- One of them -------------------------------------------------------------------------------------------------
function one({ project: id, at }) {
  const what = h('div'), lot = h('section.variants', { hidden: true }), pic = h('div.pic-area'), dock = h('div.dock.judge-dock');
  let path = at, shown = '', full = null, moved = 0; // moved: when the screen last went to another creation by itself
  const nav = [button('', 'retour', () => step(-1), 'ghost', { title: 'Création précédente' }), button('', 'suite', () => step(1), 'ghost', { title: 'Création suivante' })];
  const v = page({ title: '', actions: nav, body: [what, lot, pic], dock });
  const waiting = () => open(id), current = () => seat(id).find((s) => s.a.path === path);
  const move = (s) => { path = s.a.path; full?.(); full = null; draw(); const box = v.el.querySelector('.scroll'); box.scrollTop = 0; v.flow.classList.remove('swap'); void v.flow.offsetWidth; v.flow.classList.add('swap'); };
  const step = (d) => { const list = waiting(), i = list.findIndex((s) => s.a.path === path); const to = list[i < 0 ? 0 : (i + d + list.length) % list.length]; if (to) move(to); };
  /** The next that waits: first in the same request, then below, then from the top. */
  const following = (s) => { const list = seat(id), i = list.indexOf(s), w = list.filter((x) => !x.done && x !== s); return w.find((x) => s.a.requestId && x.a.requestId === s.a.requestId) ?? w.find((x) => list.indexOf(x) > i) ?? w[0]; };
  const answer = async (value, all) => {
    const s = current(), some = all ?? [s];
    if (!s || Date.now() - moved < 400 || some.some((x) => x.done || sending.has(x.a.path))) return; // the second tap of a double one is not for the next
    dock.classList.add('sending'); document.querySelector('.full .judge-dock')?.classList.add('sending');
    try {
      if (!await judge(id, some, value)) return;
      const next = following(s);
      moved = Date.now();
      if (next) move(next); else { full?.(); full = null; up(); }
    } catch { /* shown */ } finally { document.querySelectorAll('.judge-dock').forEach((d) => d.classList.remove('sending')); }
  };
  const answers = () => h('div.answers', {}, ANSWERS.slice(0, can() ? 4 : 2).map(([value, label, ic, cls, why]) => h('button', { type: 'button', class: cls, title: `${label} : ${why}`, onclick: () => answer(value) }, icon(ic, 20), h('span', {}, label), h('small', {}, why))));
  const field = () => { const key = `${id} ${path}`; return h('textarea', { rows: 1, placeholder: 'Une remarque ? (facultatif)', 'aria-label': 'Remarque pour l’agent', oninput: (e) => { remarks[key] = e.target.value; } }, remarks[key] ?? ''); };
  function draw() {
    const s = current(), list = waiting(), i = list.indexOf(s);
    v.head(s?.a.name ?? 'Création', i >= 0 ? `${i + 1} sur ${list.length} à valider` : s ? SAID[s.done]?.[0] : '');
    nav.forEach((b) => { b.disabled = list.length < 2 && i >= 0; });
    if (!s) { fill(pic, empty('check', 'Déjà jugée', 'Cette création n’attend plus de réponse.')); dock.hidden = true; return; }
    const key = `${idOf(s.a)} ${!!s.done}`, group = seat(id).filter((x) => s.a.requestId && x.a.requestId === s.a.requestId);
    const left = group.filter((x) => !x.done);
    lot.hidden = group.length < 2;
    paint(lot, [path, group.map((x) => [idOf(x.a), x.done])], () => [h('small', {}, `Variante ${group.indexOf(s) + 1} sur ${group.length}`), h('div.strip', {}, group.map((x) => h('button', { type: 'button', class: `${x === s ? 'on' : ''} ${x.done ? 'judged' : ''}`, 'aria-label': `${x.a.name}${x.done ? `, ${SAID[x.done]?.[0]}` : ''}`, onclick: () => move(x) }, (x.seen = x.a.current, thumb(id, x.a)), x.done && h('b.mark', { class: SAID[x.done]?.[2] }, icon(SAID[x.done]?.[1], 13))))), left.length > 1 && can() && h('div.row.stretch', {}, button(`Tout accepter (${left.length})`, 'check', () => answer(true, left)), button(`Tout refuser (${left.length})`, 'x', () => answer('reject', left), 'danger'))]);
    lot.querySelector('.on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
    if (key === shown) return;
    const same = shown.startsWith(idOf(s.a));
    shown = key;
    dock.hidden = !!s.done;
    fill(dock, field(), answers());
    s.seen = s.a.current;
    if (same) return; // only its state changed: the picture stays
    fill(what, h('p.ask', {}, s.a.question || 'Est-ce que ça te va ?'), h('small', {}, `${s.a.agent ?? 'Un agent'} attend ton avis`));
    fill(pic, preview(id, s.a, (close) => { full = close; return s.done ? null : h('div.dock.judge-dock', {}, answers()); }), isSolid(s.a) && !can() && h('small.muted', {}, 'Une seule vue ici. Sur le PC, tu peux tourner autour.'));
  }
  draw();
  return { el: v.el, update: (t) => { if (['sync', 'reviews'].includes(t) && !sending.has(path)) draw(); } };
}
