// Everything the project's creations need: the grid, one of them, and those of the other projects.
import { h, fill, icon, button, toast, confirmBox, act, actions, copy, empty, loading, paint, ago, weight } from './ui.js';
import { KIND, STATUS, projectOf } from './state.js';
import { ask, call } from './net.js';
import { go, page, up } from './shell.js';
import { thumb, preview } from './preview.js';
import { enter } from './agents.js';

// The lists stay in memory while the page is open: coming back finds the same cards at once.
const lists = new Map(), views = {}, STEP = 60;
export const listOf = (id) => lists.get(id) ?? [];
export async function readAssets(id) { const l = await ask('assets', id); lists.set(id, l); return l; }

/** A card of the grid. Its size never depends on the picture. */
export const card = (id, a, onclick, by) => h('button.card', { type: 'button', class: `k-${a.kind}`, onclick }, h('div.card-pic', {}, thumb(id, a)), h('div.card-text', {}, h('strong', {}, a.name || a.path), h('small', {}, icon(a.kind, 12), by ?? a.agent ?? ago(a.mtime))),
  a.fresh && h('b.tag.new', {}, 'Nouveau'), STATUS[a.status] && !['draft', 'validated'].includes(a.status) && h('b.tag', { class: a.status }, STATUS[a.status]), a.robloxId && h('b.tag.roblox', {}, 'Sur Roblox'));

/** Draws a list of cards in place: those that did not change stay as they are. */
export function grid(make) {
  const el = h('div.cards'), cards = new Map(), end = h('div.grid-end', { hidden: true });
  let list = [], shown = STEP;
  const draw = () => {
    const now = list.slice(0, shown), keys = new Set();
    now.forEach((a, i) => {
      const key = JSON.stringify([a.projectId, a.path, a.mtime, a.current, a.name, a.status, a.fresh, a.agent, a.robloxId]);
      keys.add(key);
      if (!cards.has(key)) cards.set(key, make(a));
      const c = cards.get(key);
      if (el.children[i] !== c) el.insertBefore(c, el.children[i] ?? null);
    });
    for (const [k, c] of cards) if (!keys.has(k)) { c.remove(); cards.delete(k); }
    end.hidden = list.length <= shown;
  };
  const io = new IntersectionObserver((seen) => { if (seen.some((e) => e.isIntersecting) && list.length > shown) { shown += STEP; draw(); io.unobserve(end); io.observe(end); } }, { rootMargin: '900px' });
  io.observe(end);
  return { el: [el, end], show(l, from) { list = l; if (from) shown = from; draw(); }, get shown() { return shown; }, stop: () => io.disconnect() };
}

export function assets({ project: id }) {
  const f = views[id] ??= { kind: 'tout', q: '', shown: STEP };
  const chips = h('div.chips'), todo = h('section'), out = h('div'), count = h('small');
  const cards = grid((a) => card(id, a, () => go({ project: id, asset: a.path })));
  const search = h('input', { type: 'search', placeholder: 'Chercher', 'aria-label': 'Chercher un asset', value: f.q, enterkeyhint: 'search', oninput: () => { f.q = search.value; draw(); } });
  const v = page({ title: 'Assets', sub: projectOf(id).name, actions: button('Créer', 'plus', () => go({ project: id, make: true }, true), 'primary', { 'aria-label': 'Créer dans l’Atelier' }), body: [todo, search, chips, count, cards.el, out] });
  let asked = lists.has(id);
  const draw = () => {
    const list = listOf(id), kinds = Object.keys(KIND).filter((k) => list.some((a) => a.kind === k)), n = projectOf(id)?.reviews?.length ?? 0;
    if (f.kind !== 'tout' && !kinds.includes(f.kind)) f.kind = 'tout';
    todo.hidden = !n;
    paint(todo, n, () => h('button.agent.todo', { type: 'button', onclick: () => go({ project: id, review: true }) }, icon('check', 20), h('span', {}, h('strong', {}, `${n} création${n > 1 ? 's' : ''} à valider`)), icon('suite')));
    paint(chips, [f.kind, kinds], () => [['tout', 'Tout'], ...kinds.map((k) => [k, KIND[k]])].map(([k, l]) => h('button.chip-b', { type: 'button', 'aria-pressed': String(k === f.kind), onclick: () => { f.kind = k; draw(); } }, k !== 'tout' && icon(k, 15), l)));
    const flat = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(), q = flat(f.q);
    const shown = list.filter((a) => (f.kind === 'tout' || a.kind === f.kind) && flat(`${a.path} ${a.name ?? ''}`).includes(q));
    count.textContent = list.length ? `${shown.length} asset${shown.length > 1 ? 's' : ''}` : '';
    cards.el[0].classList.toggle('wide', f.kind === 'miniature');
    cards.show(shown, Math.max(f.shown, STEP));
    paint(out, [asked, list.length > 0, shown.length > 0], () => !shown.length && (!asked ? loading() : list.length ? empty('search', 'Rien ne correspond', 'Change de filtre ou de recherche.') : empty('assets', 'Aucun asset pour l’instant', 'Crée-en un dans l’Atelier, ou demande-le à un agent.', button('Ouvrir l’Atelier', 'atelier', () => go({ project: id, make: true }, true), 'primary'))));
  };
  const read = async () => { try { await readAssets(id); asked = true; draw(); } catch (e) { if (!asked) fill(out, h('p.muted', {}, e.message)); } };
  draw(); read();
  return { el: v.el, update: (t, d) => { if (t === 'reviews') draw(); if (t === 'sync' || ((t === 'files' || t === 'reviews') && d.projectId === id)) read(); }, destroy: () => { f.shown = cards.shown; cards.stop(); } };
}

// --- One creation ---------------------------------------------------------------------------------------------
export function asset({ project: id, asset: rel }) {
  const pic = h('div.pic-area'), about = h('div.flow'), remark = h('textarea', { rows: 2, placeholder: 'Ce qu’il faut changer', 'aria-label': 'Ce qu’il faut changer' });
  const v = page({ title: rel.split('/').pop(), sub: '', actions: button('', 'dots', () => menu(), 'ghost', { title: 'Actions' }), body: [pic, about] });
  let shared = null, read = lists.has(id);
  const find = () => listOf(id).find((a) => a.path === rel);
  const canShare = (a) => shared && !['interface', 'charte'].includes(a.kind);
  const verdict = async (a, answer, text = '') => { await call('verdict', id, a.path, answer, text, { [a.path]: a.current }); toast({ true: 'Accepté', false: 'À refaire', reject: 'Refusé' }[answer]); await load(); };
  const remove = async () => {
    const a = find();
    if (!await confirmBox('Supprimer cet asset ?', `« ${a.name || a.path} » part à la corbeille du PC.${a.robloxId ? ' La copie sur Roblox reste en ligne.' : ''}`, 'Supprimer')) return;
    await call('deleteAsset', id, rel); lists.set(id, listOf(id).filter((x) => x.path !== rel)); toast('Supprimé'); up();
  };
  const share = async () => { const on = !shared.includes(rel); await call('chooseShared', id, 'files', rel, on); toast(on ? 'Partagé : tes amis peuvent le récupérer' : 'Tes amis ne peuvent plus le récupérer'); await team(); };
  const menu = () => { const a = find(); return a && actions(a.name || a.path, [canShare(a) && [shared.includes(rel) ? 'Ne plus partager avec l’équipe' : 'Partager avec l’équipe', 'equipe', share], ['Copier le chemin du fichier', 'link', () => copy(rel, 'Chemin copié')], ['Supprimer', 'trash', remove, true]])?.catch(() => {}); };
  const ask1 = (label, ic, role, text) => button(label, ic, act(async () => enter(id, await call('start', id, role, text, {}))));
  const draw = () => {
    const a = find();
    if (!a) { paint(about, ['none', read], () => (read ? empty('assets', 'Introuvable', 'Ce fichier n’est plus dans le projet.') : loading())); if (read) fill(pic); return; }
    v.head(a.name || a.path, `${KIND[a.kind]} · ${weight(a.size)}`);
    paint(pic, [a.current, a.mtime], () => preview(id, a));
    paint(about, [a, shared, projectOf(id)?.panes.some((x) => x.id === a.agentId)], () => {
      const image = /\.(png|jpe?g)$/i.test(rel), revs = a.revisions ?? [];
      return [h('section.box', {}, h('div.row.between', {}, h('b.tag.inline', { class: a.status }, STATUS[a.status] ?? a.status), a.robloxId && h('button.link', { type: 'button', onclick: () => copy(String(a.robloxId), 'Identifiant copié') }, `Roblox ${a.robloxId}`)), a.by?.id && h('p.muted', {}, `Jugé par ${a.by.name}`), a.remark && h('p.muted', {}, `${a.by?.id ? 'Remarque' : 'Ta remarque'} : ${a.remark}`), a.status === 'rejected' && h('p.muted', {}, 'Idée abandonnée : l’agent ne la refera pas. Tu peux encore la valider ou la supprimer.'),
        a.status === 'review' ? [h('p', {}, a.question || 'L’agent attend ton avis.'), button('Donner mon avis', 'check', () => go({ project: id, review: true, at: rel }), 'primary big')]
          : [h('div.row.stretch', {}, (a.status !== 'validated' || a.by?.id) && button(a.status === 'validated' ? 'Confirmer moi-même' : 'Valider', 'check', act(() => verdict(a, true)), 'primary'), ['draft', 'refused'].includes(a.status) && a.agentId && button('Refuser', 'x', act(() => verdict(a, 'reject')), 'danger')),
            a.agentId && a.status !== 'refused' && h('details', {}, h('summary', {}, 'Demander une modification'), remark, button('Envoyer à l’agent', 'redo', act(async () => { if (!remark.value.trim()) return toast('Écris ce qu’il faut changer.', true); await verdict(a, false, remark.value.trim()); remark.value = ''; })))]),
      h('section.box', {}, h('h2', {}, 'Utiliser'), image && !a.robloxId && button('Publier sur Roblox', 'upload', act(async () => {
        if (!await confirmBox('Publier cette image sur Roblox ?', 'Elle est envoyée à la modération et ajoutée aux créations du compte connecté dans Studio.', 'Publier', false)) return;
        toast(`Publiée : ${await call('publishAsset', id, rel)}`); await load();
      }), '', { disabled: a.status !== 'validated' || !!a.by?.id }), image && !a.robloxId && (a.status !== 'validated' || a.by?.id) && h('small', {}, a.by?.id && a.status === 'validated' ? `C’est ${a.by.name} qui l’a validée : valide-la toi-même pour la publier.` : 'Valide d’abord cette image pour la publier.'),
      ['modele', 'animation'].includes(a.kind) && ask1('Faire importer dans Studio', 'upload', 'artiste3d', `Importe ${rel} dans la place Roblox Studio de ce projet : charge d’abord la compétence rbx-import-asset avec get_roblox_skill, puis vérifie le résultat avec une capture.`),
      a.kind === 'interface' && ask1('Faire coder l’interface', 'agents', 'code', `Code en Luau l’interface de la maquette ${rel}, à l’identique. Lis la maquette, ses images et, s’il existe, le fichier .md du même nom. Publie ses images avec publish_image (si une image n’est pas validée, demande à l’utilisateur de la valider dans l’onglet Assets ; ne la redessine pas), puis utilise UDim2 en échelle et vérifie le rendu sur téléphone.`),
      canShare(a) && button(shared.includes(rel) ? 'Ne plus partager avec l’équipe' : 'Partager avec l’équipe', 'equipe', act(share)), button('Supprimer', 'trash', act(remove), 'danger')),
      h('section.box', {}, h('h2', {}, 'Provenance'), h('dl', {}, [['Par', a.agent ?? 'Trouvé dans le projet'], ['Quand', ago(a.createdAt ?? a.mtime)], ['Fichier', rel], ['Note', a.note], ['Jugé par', a.by?.name]].filter(([, x]) => x).map(([k, x]) => [h('dt', {}, k), h('dd', {}, String(x))])), a.prompt && h('details', {}, h('summary', {}, 'Demande d’origine'), h('p.muted', {}, a.prompt))),
      revs.length > 1 && h('section.box', {}, h('h2', {}, 'Révisions'), revs.map((r) => h('div.revision', {}, h('div.rev-pic', { class: `k-${a.kind}` }, thumb(id, a, r.id)), h('small', {}, ago(r.at)), r.id === a.current ? h('b.tag.inline.validated', {}, 'Actuelle') : button('Restaurer', 'historique', act(async () => { await call('restoreRevision', id, rel, r.id); toast('Révision restaurée'); await load(); })))))];
    });
  };
  const load = async () => { try { await readAssets(id); } catch { return; } read = true; draw(); };
  const team = async () => { try { const t = await ask('team', id), now = t.shared ? t.files.map((x) => x.path) : null; shared = now; draw(); } catch { /* alone, then */ } };
  draw(); load(); team();
  if (find()?.fresh) { ask('seenAsset', id, rel).catch(() => {}); find().fresh = false; }
  return { el: v.el, update: (t, d) => { if (t === 'sync' || (['files', 'reviews'].includes(t) && d.projectId === id)) load(); if (t === 'team' && d.projectId === id) team(); } };
}

// --- The other projects' ---------------------------------------------------------------------------------------
const library1 = new Map();
export function library({ project: id }) {
  const f = views[`biblio ${id}`] ??= { q: '', shown: STEP };
  const out = h('div'), cards = grid((a) => card(a.projectId, { ...a, fresh: false, status: 'validated' }, async () => {
    if (await confirmBox(`Copier « ${a.name || a.path} » ?`, `Cet asset de « ${a.project} » s’ajoute à « ${projectOf(id).name} ».`, 'Copier', false)) { await call('copyFromLibrary', id, a.projectId, a.path); toast('Ajouté au projet'); }
  }, a.project));
  const search = h('input', { type: 'search', placeholder: 'Chercher dans tes autres projets', 'aria-label': 'Chercher dans la bibliothèque', value: f.q, oninput: () => { f.q = search.value; draw(); } });
  const v = page({ title: 'Bibliothèque', sub: 'Les assets de tes autres projets', body: [search, cards.el, out] });
  const draw = () => {
    const list = library1.get(id), hits = (list ?? []).filter((a) => `${a.project} ${a.path} ${a.name ?? ''}`.toLowerCase().includes(f.q.toLowerCase()));
    cards.show(hits, f.shown);
    paint(out, [!!list, hits.length > 0], () => !hits.length && (list ? empty('biblio', 'Rien à afficher', 'Les assets de tes autres projets apparaissent ici.') : loading()));
  };
  const read = async () => { try { library1.set(id, await ask('library', id)); draw(); } catch (e) { if (!library1.has(id)) fill(out, h('p.muted', {}, e.message)); } };
  draw(); read();
  return { el: v.el, update: (t) => { if (t === 'sync') read(); }, destroy: () => { f.shown = cards.shown; cards.stop(); } };
}
