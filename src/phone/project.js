// The rest of a project: « Plus », the map of its code, and its history.
import { h, fill, icon, button, toast, confirmBox, promptBox, act, empty, loading, paint, row, cube, ago } from './ui.js';
import { S, can, projectOf } from './state.js';
import { ask, call, load as loadAll } from './net.js';
import { go, page } from './shell.js';

export function more({ project: id }) {
  const list = h('section'), rest = h('section'), to = (k) => () => go({ project: id, [k]: true });
  const v = page({ title: projectOf(id).name, sub: 'Plus', body: [list, rest] });
  const draw = () => {
    const p = projectOf(id);
    v.head(p.name, 'Plus');
    paint(list, [can(), p.shared, S.notes], () => [S.notes && row('notes', 'Notes', 'Tes idées et tes règles, lues par les agents', to('notes')), S.notes && row('equipe', 'Équipe', p.shared ? 'Projet partagé avec tes amis' : 'Faire ce jeu à plusieurs', to('team')),
      can() && [row('carte', 'Carte', 'Les systèmes de ton code', to('map')), row('historique', 'Historique', 'Revenir en arrière, et ce qu’ont fait les agents', to('versions')), row('biblio', 'Bibliothèque', 'Reprendre un asset d’un autre projet', to('library'))], row('reglages', 'Réglages', 'Ce téléphone et ton PC', () => go({ settings: true }))].filter(Boolean));
    rest.hidden = !can();
    paint(rest, p.name, () => [h('h2', {}, 'Ce projet'), h('button.agent', { type: 'button', onclick: act(async () => { const n = await promptBox('Renommer le projet', 'Nouveau nom', p.name, 'Renommer'); if (n) { await call('renameProject', id, n); await loadAll(); toast('Projet renommé'); } }) }, icon('notes', 20), h('span', {}, h('strong', {}, 'Renommer'))),
      h('button.agent.bad', { type: 'button', onclick: act(async () => { if (await confirmBox('Retirer ce projet ?', 'Il disparaît de BWO Vibe, et ses agents s’arrêtent. Le dossier et tous ses fichiers restent sur ton PC.', 'Retirer')) { await call('forgetProject', id); go({}, true); await loadAll(); } }) }, icon('x', 20), h('span', {}, h('strong', {}, 'Retirer de la liste')))]);
  };
  draw();
  return { el: v.el, update: draw };
}

// --- History ------------------------------------------------------------------------------------------------------
const histories = new Map();
let tab = 'versions';
export function versions({ project: id }) {
  const m = histories.get(id) ?? histories.set(id, {}).get(id), out = h('section'), head = h('div');
  const segs = () => [['versions', 'Versions'], ['actions', 'Actions des agents']];
  const v = page({ title: 'Historique', sub: projectOf(id).name, actions: button('Sauver', 'check', act(async () => { const name = await promptBox('Sauvegarder', 'Nom de la version', 'Sauvegarde manuelle', 'Sauvegarder'); if (name) { toast(await call('snapshot', id, name) ? 'Version sauvegardée' : 'Rien n’a changé depuis la dernière version'); await read(); } }), 'primary', { 'aria-label': 'Sauvegarder maintenant', disabled: S.tools?.git === false }), body: [head, out] });
  const draw = () => {
    paint(head, [tab, S.agentApp !== undefined], () => S.agentApp !== undefined && h('div.segments', { role: 'group' }, segs().map(([k, l]) => h('button', { type: 'button', 'aria-pressed': String(k === tab), onclick: () => { tab = k; draw(); read(); } }, l))));
    if (tab === 'actions' && S.agentApp !== undefined) return paint(out, ['a', m.log ?? null], () => (!m.log ? loading() : m.log.length ? [h('p.muted', {}, 'Ce que tes agents ont fait dans l’app à ta place.'), [...m.log].sort((a, b) => b.at - a.at).map((x) => h('div.line-item', {}, h('div', {}, h('strong', {}, [x.agent, x.text].filter(Boolean).join(' ')), h('small', {}, ago(x.at)))))] : empty('agents', 'Rien pour l’instant', 'Quand un agent se sert de l’app comme toi, son action s’écrit ici.')));
    paint(out, ['v', m.list ?? null], () => (!m.list ? loading() : [h('p.muted', {}, 'Une version est gardée à l’ouverture du projet et chaque fois qu’un agent termine.'), m.list.length ? m.list.slice(0, 200).map((x, i) => h('div.line-item', {}, h('div', {}, h('strong', {}, x.label), h('small', {}, ago(x.at))), i === 0 ? h('b.tag.inline.validated', {}, 'Dernière') : button('Restaurer', 'historique', act(async () => {
      if (!await confirmBox('Restaurer cette version ?', `« ${x.label} », ${ago(x.at)}. Les fichiers reprennent leur contenu d’alors. Ceux ajoutés depuis restent, et l’état actuel est sauvegardé d’abord.`, 'Restaurer', false)) return;
      await call('restoreVersion', id, x.sha); toast('Version restaurée'); await read();
    })))) : empty('historique', 'Aucune version', S.tools?.git === false ? 'Installe Git sur ton PC pour garder un historique.' : 'La première arrive bientôt.')]));
  };
  const read = async () => { try { if (tab === 'actions') m.log = await ask('agentLog', id); else m.list = await ask('history', id); draw(); } catch (e) { if (!(tab === 'actions' ? m.log : m.list)) fill(out, h('p.muted', {}, e.message)); } };
  let timer;
  draw(); read();
  return { el: v.el, update: (t, d) => { if (t === 'sync' || (t === 'agentLog' && d.projectId === id && tab === 'actions')) read(); if (t === 'pane' && d.projectId === id && d.state === 'done') { clearTimeout(timer); timer = setTimeout(read, 1500); } }, destroy: () => clearTimeout(timer) };
}

// --- Map -------------------------------------------------------------------------------------------------------------
const NS = 'http://www.w3.org/2000/svg', maps = new Map(), LIMIT = 120;
const svg = (tag, attrs, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, x] of Object.entries(attrs)) if (x !== undefined) e.setAttribute(k, x); e.append(...kids); return e; };
const hueOf = (s) => { let n = 0; for (const c of s) n = (n * 33 + c.charCodeAt(0)) >>> 0; return n % 360; };
let mapView = 'liste'; // a list reads better on a small screen; the drawing shows how it holds together
export function map({ project: id }) {
  const m = maps.get(id) ?? maps.set(id, {}).get(id), head = h('div.map-head'), list = h('div.scroll', {}, h('div.flow')), wrap = h('div.map-wrap'), info = h('div.map-info', { hidden: true });
  const v = page({ title: 'Carte', sub: projectOf(id).name, fixed: [head, list, wrap] });
  const untagged = () => m.list.filter((s) => s.category === 'À trier').length;
  const detail = (s) => { info.hidden = false; fill(info, h('div.row.between', {}, h('strong', {}, s.name), button('', 'x', () => { info.hidden = true; }, 'ghost', { title: 'Fermer' })), h('small', {}, `${s.category} · ${s.lines} lignes`), h('p.muted', {}, s.path), s.uses.length > 0 && h('p', {}, `Utilise : ${s.uses.join(', ')}`)); };
  const groupsOf = (l) => Object.entries(l.reduce((g, s) => { (g[s.category] ??= []).push(s); return g; }, {})).sort((a, b) => (a[0] === 'À trier') - (b[0] === 'À trier') || b[1].length - a[1].length);
  const draw = () => {
    paint(head, [mapView, !!m.list?.length], () => m.list?.length > 0 && h('div.segments', { role: 'group' }, [['liste', 'Liste'], ['dessin', 'Dessin']].map(([k, l]) => h('button', { type: 'button', 'aria-pressed': String(k === mapView), onclick: () => { mapView = k; draw(); } }, l))));
    const drawing = mapView === 'dessin' && m.list?.length > 0;
    list.hidden = drawing; wrap.hidden = !drawing;
    paint(list.firstChild, m.list ?? null, () => (!m.list ? loading() : !m.list.length ? empty('carte', 'La carte est vide', 'Elle se dessine toute seule dès que le projet contient du code Luau.')
      : [untagged() > 0 && h('p.muted', {}, `${untagged()} fichier(s) à trier : demande à un agent d’ajouter « --@systeme Catégorie / Nom » en tête.`), groupsOf(m.list).map(([cat, items]) => h('details.box', { open: true }, h('summary', {}, h('i.dot', { style: { background: cat === 'À trier' ? 'var(--map-none)' : `hsl(${hueOf(cat)} 62% var(--map-l))` } }), h('strong', {}, cat), h('small', {}, String(items.length))), items.map((s) => h('div.line-item', {}, h('div', {}, h('strong', {}, s.name), h('small', {}, [s.path, `${s.lines} lignes`, s.uses.length > 0 && `utilise ${s.uses.join(', ')}`].filter(Boolean).join(' · ')))))))]));
    if (drawing) paint(wrap, m.list, drawMap);
  };
  function drawMap() {
    const systems = m.list, groups = groupsOf(systems.slice(0, LIMIT)), at = new Map(), links = svg('g', {}), nodes = svg('g', {});
    // Each category gets a slice of the circle in proportion to its number of systems.
    const weight = (g) => Math.sqrt(g[1].length) + 0.6, total = groups.reduce((a, g) => a + weight(g), 0);
    let angle = -Math.PI / 2, reach = 0;
    for (const group of groups) {
      const [cat, items] = group, span = (weight(group) / total) * Math.PI * 2, mid = angle + span / 2, color = cat === 'À trier' ? 'var(--map-none)' : `hsl(${hueOf(cat)} 62% var(--map-l))`, cx = Math.cos(mid) * 190, cy = Math.sin(mid) * 190;
      links.append(svg('line', { x1: 0, y1: 0, x2: cx, y2: cy, stroke: color, class: 'branch', 'stroke-width': 2 }));
      const perRing = Math.max(1, Math.floor((span * 330) / 110));
      items.forEach((s, i) => {
        const ring = Math.floor(i / perRing), inRing = Math.min(perRing, items.length - ring * perRing), r = 330 + ring * 100, a = angle + (span * ((i % perRing) + 0.5)) / inRing, x = Math.cos(a) * r, y = Math.sin(a) * r;
        reach = Math.max(reach, r); at.set(s.file, [x, y]);
        links.append(svg('line', { x1: cx, y1: cy, x2: x, y2: y, stroke: color, class: 'twig' }));
        const g = svg('g', { class: 'node', transform: `translate(${x} ${y})`, tabindex: 0, role: 'button', 'aria-label': s.name }, svg('circle', { r: 34, fill: 'transparent' }), svg('circle', { r: 11 + Math.min(16, Math.sqrt(s.lines) / 2), fill: 'var(--box)', stroke: color, 'stroke-width': 2 }), svg('text', { y: 42, 'text-anchor': 'middle' }, s.name.length > 18 ? `${s.name.slice(0, 17)}…` : s.name));
        g.addEventListener('click', () => { if (!moved) detail(s); }); g.addEventListener('keydown', (e) => { if (e.key === 'Enter') detail(s); });
        nodes.append(g);
      });
      nodes.append(svg('g', { transform: `translate(${cx} ${cy})` }, svg('circle', { r: 34, fill: color }), svg('text', { class: 'cat', y: 6, 'text-anchor': 'middle' }, String(items.length)), svg('text', { class: 'cat-name', y: 56, 'text-anchor': 'middle' }, cat)));
      angle += span;
    }
    const files = new Map([...at]);
    for (const s of systems.slice(0, LIMIT)) for (const u of s.uses) { const a = files.get(s.file), b = files.get(u); if (a && b) links.append(svg('path', { d: `M${a[0]} ${a[1]}Q0 0 ${b[0]} ${b[1]}`, class: 'dep' })); }
    const center = svg('g', {}, svg('circle', { r: 62, class: 'heart' }), svg('text', { class: 'title', y: 34, 'text-anchor': 'middle' }, `${systems.length} fichiers`)), logo = cube(id, 56);
    logo.setAttribute('x', -28); logo.setAttribute('y', -46); center.append(logo);
    const el = svg('svg', { class: 'map' }, links, nodes, center), whole = () => { const R = reach + 80, w = wrap.clientWidth || 390, hh = wrap.clientHeight || 600, k = Math.min(w, hh) / (2 * R); return [-w / 2 / k, -hh / 2 / k, w / k, hh / k]; };
    // One finger slides, two zoom. box: the part of the drawing on screen
    let box = m.box ?? whole(), moved = false;
    const fingers = new Map(), set = () => { m.box = box; el.setAttribute('viewBox', box.join(' ')); };
    const zoom = (k, px, py) => { const r = el.getBoundingClientRect(), fx = (px - r.left) / r.width, fy = (py - r.top) / r.height; k = Math.min(12, Math.max(0.08, (box[2] * k) / 1000)) * 1000 / box[2]; box = [box[0] + box[2] * (1 - k) * fx, box[1] + box[3] * (1 - k) * fy, box[2] * k, box[3] * k]; set(); };
    el.addEventListener('wheel', (e) => { e.preventDefault(); zoom(e.deltaY > 0 ? 1.12 : 1 / 1.12, e.clientX, e.clientY); }, { passive: false });
    el.addEventListener('pointerdown', (e) => { if (!fingers.size) moved = false; fingers.set(e.pointerId, [e.clientX, e.clientY]); });
    el.addEventListener('pointermove', (e) => {
      const from = fingers.get(e.pointerId), to = [e.clientX, e.clientY];
      if (!from) return;
      if (!moved && Math.hypot(to[0] - from[0], to[1] - from[1]) < 6) return;
      if (!moved) { moved = true; try { el.setPointerCapture(e.pointerId); } catch { /* gone */ } }
      const k = box[2] / el.clientWidth, share = 1 / fingers.size;
      box = [box[0] - (to[0] - from[0]) * k * share, box[1] - (to[1] - from[1]) * k * share, box[2], box[3]];
      if (fingers.size > 1) { const o = [...fingers].find(([f]) => f !== e.pointerId)[1]; zoom(Math.hypot(from[0] - o[0], from[1] - o[1]) / (Math.hypot(to[0] - o[0], to[1] - o[1]) || 1), (to[0] + o[0]) / 2, (to[1] + o[1]) / 2); } else set();
      fingers.set(e.pointerId, to);
    });
    for (const t of ['pointerup', 'pointercancel']) el.addEventListener(t, (e) => fingers.delete(e.pointerId));
    set();
    return [el, info, h('div.map-tools', {}, button('', 'plus', () => { const r = el.getBoundingClientRect(); zoom(1 / 1.4, r.left + r.width / 2, r.top + r.height / 2); }, '', { title: 'Agrandir' }), button('−', null, () => { const r = el.getBoundingClientRect(); zoom(1.4, r.left + r.width / 2, r.top + r.height / 2); }, '', { 'aria-label': 'Réduire' }), button('', 'max', () => { box = whole(); set(); }, '', { title: 'Tout voir' })), systems.length > LIMIT && h('small.map-legend', {}, `${LIMIT} fichiers affichés sur ${systems.length}`)];
  }
  const read = async () => { try { m.list = await ask('map', id); draw(); } catch (e) { if (!m.list) fill(list.firstChild, h('p.muted', {}, e.message)); } };
  draw(); read();
  return { el: v.el, update: (t, d) => { if (t === 'sync' || (t === 'files' && d.projectId === id)) read(); } };
}
