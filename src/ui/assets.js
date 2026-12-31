import { h, fill, icon, button, call, toast, modal, confirmBox, fileUrl, ago } from './util.js';
import { S, MODES, MODELS, modelOf, accountSelect, select, draw, go } from './app.js';
import { viewer, thumbnail } from './viewer.js';
import * as agentsUI from './agents.js';

const KIND = { miniature: 'Miniatures', icone: 'Icônes', image: 'Images', modele: 'Modèles 3D', vfx: 'Effets VFX', interface: 'Interfaces', charte: 'Charte graphique', animation: 'Animations', son: 'Sons', video: 'Vidéos' };
const STATUS = { draft: 'Brouillon', review: 'À valider', validated: 'Validé', refused: 'À refaire', rejected: 'Refusé' };
const PICTURES = ['miniature', 'icone', 'image'];
/** The answers, by what `verdict` takes: label, icon, what it means, key, words once done. */
const ANSWERS = [[true, 'Accepter', 'check', 'Bon pour le jeu', 'A', 'Accepté'], [false, 'À refaire', 'redo', 'L’agent refait', 'R', 'À refaire'], ['reject', 'Refuser', 'x', 'Idée abandonnée', 'X', 'Refusé']];
const DELETE = [null, 'Supprimer', 'trash', 'À la corbeille', 'Suppr'];
const DONE = (n, how) => (n > 1 ? { true: `${n} créations acceptées`, false: `${n} créations à refaire`, reject: `${n} créations refusées` }[how] : ANSWERS.find((x) => x[0] === how)[5]);
const DEVICES = { Ordinateur: [1280, 720], Téléphone: [844, 390], Tablette: [1180, 820] };
const url = (id, a) => fileUrl(id, a.path, a.mtime);

/** Small picture used in the grids. */
function picture(id, a) {
  if (PICTURES.includes(a.kind)) return h('img', { src: url(id, a), alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' });
  if (a.kind === 'video') return h('video', { src: url(id, a), preload: 'metadata', muted: true });
  const box = h('div.ph', {}, icon(a.kind, 34));
  if (['modele', 'animation', 'vfx'].includes(a.kind) && a.size < 80e6) {
    // Drawn only once visible: a project can hold hundreds of models.
    const io = new IntersectionObserver(async (seen) => {
      if (!seen.some((e) => e.isIntersecting)) return;
      io.disconnect();
      const src = await thumbnail(url(id, a), a.kind);
      if (src) fill(box, h('img', { src, alt: '' }));
    });
    io.observe(box);
  }
  return box;
}

function card(id, a, onclick, extra) {
  return h('div.card', { class: `k-${a.kind}` }, h('button.card-main', { onclick }, h('div.card-pic', {}, picture(id, a)),
    h('div.card-text', {}, h('strong', { title: a.path }, a.name || a.path), h('small', {}, icon(a.kind, 12), a.agent ?? ago(a.mtime)))),
  a.fresh && h('b.tag.new', {}, 'Nouveau'), a.status !== 'draft' && a.status !== 'validated' && h('b.tag', { class: a.status }, STATUS[a.status]), a.robloxId && h('b.tag.roblox', {}, 'Sur Roblox'), extra);
}

/** A picture at its real size, over the whole window: wheel or buttons to zoom, drag to move. */
function zoom(src, name) {
  return modal((close) => {
    const img = h('img', { src, alt: name, draggable: 'false' }), area = h('div.zoom-area', { tabindex: '0' }, img), level = h('output');
    let k = 1, x = 0, y = 0;
    const fitted = () => Math.min(1, area.clientWidth / img.naturalWidth, area.clientHeight / img.naturalHeight);
    const show = () => {
      // Never lost out of sight: the picture stays centred when it is smaller than the window, else its edges stop at the window's.
      const edge = (v, size, room) => (size <= room ? 0 : Math.max((room - size) / 2, Math.min((size - room) / 2, v)));
      x = edge(x, img.naturalWidth * k, area.clientWidth); y = edge(y, img.naturalHeight * k, area.clientHeight);
      img.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px) scale(${k})`;
      level.textContent = `${Math.round(k * 100)} %`;
    };
    /** Keeps the point (px, py), counted from the centre, where it is. */
    const to = (next, px = 0, py = 0) => { next = Math.max(Math.min(fitted(), 0.1), Math.min(16, next)); x = px - (px - x) * (next / k); y = py - (py - y) * (next / k); k = next; show(); };
    const at = (e) => { const r = area.getBoundingClientRect(); return [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2]; };
    img.addEventListener('load', () => { k = 1; show(); });
    area.addEventListener('wheel', (e) => { e.preventDefault(); to(k * Math.exp(-Math.sign(e.deltaY) * Math.min(100, Math.abs(e.deltaY)) * 0.002), ...at(e)); }, { passive: false });
    area.addEventListener('dblclick', (e) => to(k === 1 ? fitted() : 1, ...at(e)));
    area.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      area.setPointerCapture(e.pointerId);
      const from = [e.clientX - x, e.clientY - y], move = (m) => { x = m.clientX - from[0]; y = m.clientY - from[1]; show(); };
      area.addEventListener('pointermove', move);
      area.addEventListener('lostpointercapture', () => area.removeEventListener('pointermove', move), { once: true });
    });
    area.addEventListener('keydown', (e) => {
      const go = { '+': () => to(k * 1.25), '-': () => to(k / 1.25), 0: () => to(fitted()), 1: () => to(1), ArrowLeft: () => { x += 80; show(); }, ArrowRight: () => { x -= 80; show(); }, ArrowUp: () => { y += 80; show(); }, ArrowDown: () => { y -= 80; show(); } }[e.key];
      if (go && !e.ctrlKey) { e.preventDefault(); go(); }
    });
    const ro = new ResizeObserver(() => (area.isConnected ? img.naturalWidth && show() : ro.disconnect())); ro.observe(area);
    return [h('div.row.between', {}, h('h2', {}, name), h('div.row', {}, h('small', {}, 'Molette : zoom · Glisser : déplacer'), button('−', null, () => to(k / 1.25), '', { title: 'Réduire' }), level, button('+', null, () => to(k * 1.25), '', { title: 'Agrandir' }), button('Ajuster', null, () => to(fitted())), button('Taille réelle', null, () => to(1)), button('Fermer', 'x', () => close()))), area];
  }, 'zoom');
}

/** The remark that goes with « À refaire », asked from the grid. Undefined when given up. */
const askRemark = (a) => modal((close) => {
  const text = h('textarea', { rows: 4, placeholder: 'Ce qu’il faut changer (facultatif)', 'aria-label': 'Remarque', autofocus: true, onkeydown: (e) => { if (e.ctrlKey && e.key === 'Enter') close(text.value.trim()); } });
  return h('form', { onsubmit: (e) => { e.preventDefault(); close(text.value.trim()); } }, h('h2', {}, `Refaire « ${a.name || a.path} »`), text, h('div.row.end', {}, button('Annuler', null, () => close()), h('button.btn.primary', { type: 'submit' }, 'Renvoyer à l’agent')));
});
const askDelete = (a) => confirmBox('Supprimer cet asset ?', `${a.path} part à la corbeille de Windows.${a.robloxId ? ' La copie sur Roblox reste en ligne.' : ''}${a.status === 'review' ? ' L’agent est prévenu.' : ''}`, 'Supprimer');

/** Puts these nodes in `parent`, touching only what changed: a node taken out and put back loses its scroll, its focus and the click under way. */
function arrange(parent, nodes) {
  const keep = new Set(nodes);
  for (const c of [...parent.children]) if (!keep.has(c)) c.remove();
  nodes.forEach((n, i) => { if (parent.children[i] !== n) parent.insertBefore(n, parent.children[i] ?? null); });
}
/** Draws `el` again without losing where it was scrolled, what was unfolded, nor the field being written in. */
function redraw(el, ...children) {
  const top = el.scrollTop, open = new Set([...el.querySelectorAll('details[open] > summary')].map((x) => x.textContent)), field = document.activeElement, at = el.contains(field) && field.tagName === 'TEXTAREA' && [field.selectionStart, field.selectionEnd];
  fill(el, ...children);
  for (const d of el.querySelectorAll('details')) if (open.has(d.firstChild.textContent)) d.open = true;
  el.scrollTop = top;
  if (at && field.isConnected) { field.focus({ preventScroll: true }); field.setSelectionRange(...at); }
}

function bigPreview(id, a) {
  const box = h('div.preview');
  let live;
  if (PICTURES.includes(a.kind)) box.append(h('button.zoomable', { title: 'Voir en taille réelle', onclick: () => zoom(url(id, a), a.name || a.path) }, h('img', { src: url(id, a), alt: a.name, draggable: 'false' })));
  else if (a.kind === 'video') box.append(h('video', { src: url(id, a), controls: true }));
  else if (a.kind === 'son') box.append(icon('son', 72), h('audio', { src: url(id, a), controls: true }));
  else if (['interface', 'charte'].includes(a.kind)) {
    const frame = h('iframe', { sandbox: 'allow-scripts', src: url(id, a), title: a.name }), screen = h('div.screen', {}, frame), stage = h('div.stage', {}, screen);
    let size = DEVICES.Ordinateur;
    const fit = () => {
      const k = Math.min((stage.clientWidth - 24) / size[0], (stage.clientHeight - 24) / size[1]);
      Object.assign(frame.style, { width: `${size[0]}px`, height: `${size[1]}px`, transform: `scale(${k})` });
      Object.assign(screen.style, { width: `${size[0] * k}px`, height: `${size[1] * k}px` });
    };
    const ro = new ResizeObserver(fit); ro.observe(stage);
    stage.addEventListener('mouseleave', () => { if (document.activeElement === frame) frame.blur(); }); // the page no longer keeps the keys for itself
    live = { destroy: () => ro.disconnect() };
    box.append(stage, h('div.stage-bar', {}, select(Object.fromEntries(Object.keys(DEVICES).map((k) => [k, `${k} ${DEVICES[k].join(' × ')}`])), 'Ordinateur', (v) => { size = DEVICES[v]; fit(); }, 'Appareil')));
  } else live = viewer(box, url(id, a), a.kind);
  return { el: box, destroy: () => live?.destroy() };
}

/** What waits for an answer, the variants of a same request side by side. */
function queueOf(list) {
  const waiting = list.filter((a) => a.status === 'review');
  return [...new Set(waiting.flatMap((a) => (a.requestId ? waiting.filter((x) => x.requestId === a.requestId) : [a])))];
}

export function mountAssets(body, p) {
  let list = [], detail = null, grid = null, dead = false, shared = null; // shared: the files friends can get, null when alone on the project
  let busy = false, moved = 0, asked = 0, loaded = false; // moved: when the page last went to another creation by itself
  const f = S.filters ??= {};
  const mine = f[p.id] ??= { kind: 'tout', open: null, q: '' };
  mine.status ??= '';
  const remarks = (S.remarks ??= {})[p.id] ??= {}; // being typed, by asset
  const left = document.getElementById('head-left');
  const cardsKept = new Map(); // path -> { key, el }
  const round = new Map(); // « À valider » : path -> the creation, in the order first shown. The judged ones keep their place, so nothing moves under the mouse

  /** Reads the list again. Answers may come back in another order than asked: the last asked wins. */
  async function read() { const n = ++asked, l = await call('assets', p.id); if (n !== asked || dead) return false; const same = loaded && JSON.stringify(l) === JSON.stringify(list); list = l; loaded = true; return !same; }
  const load = async () => { if (await read() && !busy) paint(); };
  const loadTeam = async () => { const t = await call('team', p.id), now = t.shared ? t.files.map((x) => x.path) : null; if (dead || JSON.stringify(now) === JSON.stringify(shared)) return; shared = now; if (loaded && !busy) paint(); };
  const canShare = (a) => shared && !['interface', 'charte'].includes(a.kind);
  const share = async (a) => { const on = !shared.includes(a.path); await call('chooseShared', p.id, 'files', a.path, on); toast(on ? 'Partagé : tes amis peuvent le récupérer' : 'Tes amis ne peuvent plus le récupérer'); };
  const openAsset = (a) => { mine.open = a?.path ?? null; if (a?.fresh) { call('seenAsset', p.id, a.path); a.fresh = false; } paint(); };

  /** Answers for these creations (how: see ANSWERS, null deletes), then shows the next one that waits if one of them was on screen. */
  async function judge(items, how, remark = '') {
    if (busy || !items.length || Date.now() - moved < 400) return; // the second click of a double click is not for the next one
    if (how === null && !await askDelete(items[0])) return;
    if (busy || dead) return;
    busy = true; paint();
    const paths = new Set(items.map((a) => a.path)), before = queueOf(list), at = before.findIndex((a) => paths.has(a.path));
    const wasReview = items.some((a) => a.status === 'review'), follows = paths.has(mine.open);
    try {
      const waits = how === null ? await call('deleteAsset', p.id, items[0].path) : await call('verdict', p.id, [...paths], how, remark, Object.fromEntries(items.map((a) => [a.path, a.current]))); // what is on screen: refused if it has changed since
      for (const x of paths) delete remarks[x];
      if (follows || waits) toast((how === null ? 'Supprimé' : DONE(paths.size, how)) + (waits ? ` · encore ${waits} variante${waits > 1 ? 's' : ''} avant de répondre à l’agent` : ''));
      await read();
      moved = Date.now();
      if (detail && paths.has(detail.path)) detail.remark.value = '';
      if (dead || !follows || !paths.has(mine.open)) return;
      if (!wasReview) { if (how === null) mine.open = null; return; }
      const still = new Set(queueOf(list).map((a) => a.path)), rest = [...before.slice(at), ...before.slice(0, at)].filter((a) => !paths.has(a.path) && still.has(a.path));
      const next = (items[0].requestId && rest.find((a) => a.requestId === items[0].requestId)) || rest[0] || queueOf(list)[0]; // the agent waits for all the variants
      mine.open = next?.path ?? null;
      const a = list.find((x) => x.path === mine.open);
      if (a?.fresh) { call('seenAsset', p.id, a.path); a.fresh = false; }
      if (!next) toast('Tout est jugé, bravo !');
    } catch { await read().catch(() => {}); /* call() said why */ } finally { busy = false; if (!dead) paint(); }
  }

  function paint() {
    if (!loaded || dead) return;
    const kinds = Object.keys(KIND).filter((k) => list.some((a) => a.kind === k));
    if (mine.kind !== 'tout' && !kinds.includes(mine.kind)) mine.kind = 'tout';
    const tabs = JSON.stringify([mine.kind, kinds]);
    if (left.key !== tabs || !left.childElementCount) {
      left.key = tabs;
      fill(left, ...[['tout', 'Tout', 'assets'], ...kinds.map((k) => [k, KIND[k], k])].map(([k, l, ic]) => button(l, ic, () => { mine.kind = k; mine.open = null; mine.scroll = 0; round.clear(); if (grid) grid.el.scrollTop = 0; paint(); }, `ghost ${mine.kind === k ? 'on' : ''}`.trim(), { title: l })));
      left.querySelector('.on')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    }
    const a = mine.open && list.find((x) => x.path === mine.open);
    if (a) return page(a);
    detail?.destroy(); detail = null; mine.open = null;
    const count = (st) => list.filter((x) => x.status === st).length, waiting = count('review');
    if (mine.status && !count(mine.status)) mine.status = '';
    const q = mine.q.toLowerCase(), quick = mine.status === 'review';
    if (!quick) round.clear();
    else {
      for (const [k, x] of round) if (!x.gone) round.set(k, list.find((y) => y.path === k) ?? { ...x, gone: true });
      for (const x of list) if (x.status === 'review') round.set(x.path, x);
    }
    const shown = (quick ? [...round.values()] : list).filter((x) => (mine.kind === 'tout' || x.kind === mine.kind) && (quick || !mine.status || x.status === mine.status) && (x.path + (x.name ?? '')).toLowerCase().includes(q));
    const LIMIT = 300;
    if (!grid) {
      const search = h('input', { type: 'search', placeholder: 'Chercher', 'aria-label': 'Chercher un asset', value: mine.q, oninput: (e) => { mine.q = e.target.value; clearTimeout(search.t); search.t = setTimeout(() => { mine.scroll = 0; grid && (grid.el.scrollTop = 0); paint(); }, 200); } });
      grid = { count: h('span.muted'), status: h('div.row'), cards: h('div.cards'), none: h('div.empty', {}, icon('assets', 48), h('h2'), h('p.muted')) };
      grid.el = h('div.scroll', { onscroll: () => { if (grid?.el.isConnected) mine.scroll = grid.el.scrollTop; } }, h('div.row.between.tools', {}, grid.count, h('div.row', {}, search, grid.status, button('Importer', 'plus', async () => { const r = await call('importFiles', p.id); if (r.length) toast(`${r.length} fichier(s) ajouté(s)`); }), button('Créer', 'atelier', () => go(p.id, 'atelier'), 'primary'))), grid.cards, grid.none);
    }
    grid.count.textContent = quick ? `${shown.filter((x) => x.status === 'review' && !x.gone).length} à valider` : `${shown.length} asset${shown.length > 1 ? 's' : ''}${shown.length > LIMIT ? `, les ${LIMIT} plus récents sont affichés` : ''}`;
    const states = Object.keys(STATUS).filter((k) => count(k)), skey = JSON.stringify([mine.status, states.map((k) => count(k))]);
    if (grid.skey !== skey) {
      grid.skey = skey;
      const set = (v) => { mine.status = v; mine.scroll = 0; round.clear(); grid.el.scrollTop = 0; paint(); };
      fill(grid.status, states.length > 1 && select({ '': 'Tous les états', ...Object.fromEntries(states.map((k) => [k, `${STATUS[k]} (${count(k)})`])) }, mine.status, set, 'État'),
        waiting > 0 && button(`À valider (${waiting})`, 'check', () => set(mine.status === 'review' ? '' : 'review'), mine.status === 'review' ? 'primary' : ''));
    }
    grid.cards.className = `cards${mine.kind === 'miniature' ? ' wide' : ''}`;
    arrange(grid.cards, shown.slice(0, LIMIT).map((x) => {
      const on = canShare(x) && !x.gone ? shared.includes(x.path) : null, key = JSON.stringify([x, on, quick]), kept = cardsKept.get(x.path);
      if (kept?.key === key) return kept.el;
      const extra = [on !== null && button('', on ? 'check' : 'equipe', () => share(x), `attach shared ${on ? 'on' : ''}`.trim(), { title: on ? 'Ne plus partager' : 'Partager avec l’équipe' }),
        quick && (x.gone || x.status !== 'review' ? h('div.quick.judged', {}, x.gone ? 'Supprimé' : STATUS[x.status]) : h('div.quick', {}, [...ANSWERS, DELETE].map(([how, label, ic, why]) => button('', ic, async () => { const remark = how === false ? await askRemark(x) : ''; if (remark !== undefined) judge([x], how, remark); }, how === true ? 'yes' : how === null ? 'danger' : '', { title: `${label} : ${why}` }))))];
      const el = card(p.id, x, () => { const now = list.find((y) => y.path === x.path); if (now && !busy) openAsset(now); }, extra);
      if (kept && kept.pic === `${x.mtime} ${x.kind}`) el.querySelector('.card-pic').replaceWith(kept.el.querySelector('.card-pic')); // already drawn
      if (quick && (x.gone || x.status !== 'review')) el.classList.add('past');
      cardsKept.set(x.path, { key, el, pic: `${x.mtime} ${x.kind}` });
      return el;
    }));
    grid.cards.hidden = !shown.length; grid.none.hidden = !!shown.length;
    grid.none.querySelector('h2').textContent = list.length ? 'Rien ne correspond' : 'Aucun asset pour l’instant';
    grid.none.querySelector('p').textContent = list.length ? 'Change de filtre ou de recherche.' : 'Crée-en un dans l’Atelier, ou demande-le à un agent. Tout ce qui est fabriqué arrive ici.';
    if (!grid.el.isConnected) { const top = mine.scroll ?? 0; fill(body, grid.el); grid.el.scrollTop = top; }
  }

  /** One creation. Kept as it is on screen while it is the same: only what changed is drawn again. */
  function page(a) {
    if (detail?.path !== a.path) {
      detail?.destroy();
      const remark = h('textarea', { rows: 2, placeholder: 'Ce qu’il faut changer (facultatif)', 'aria-label': 'Remarque', oninput: (e) => { remarks[a.path] = e.target.value; }, onkeydown: (e) => { if (e.ctrlKey && e.key === 'Enter' && detail?.redo) { e.preventDefault(); detail.redo(); } } }, remarks[a.path] ?? '');
      detail = { path: a.path, remark, head: h('div.row.asset-head'), view: h('div.asset-view'), info: h('div.asset-info'), answer: h('section.answer'), destroy: () => detail.pv?.destroy() };
      fill(body, h('div.asset', {}, detail.view, h('aside', {}, detail.info, detail.answer)));
    }
    const d = detail, content = `${a.mtime} ${a.size} ${a.kind}`;
    if (d.content !== content) { // the picture, model or page itself: not touched as long as the file is the same, wherever the user is in it
      d.pv?.destroy(); d.content = content; d.pv = bigPreview(p.id, a);
      fill(d.view, d.head, d.pv.el);
    }
    const now = () => list.find((x) => x.path === a.path) ?? a;
    const queue = queueOf(list), at = queue.findIndex((x) => x.path === a.path), group = a.requestId ? list.filter((x) => x.requestId === a.requestId) : [a], open = group.filter((x) => x.status === 'review'), review = a.status === 'review';
    const key = JSON.stringify([a, group.map((x) => [x.path, x.status, x.mtime]), queue.map((x) => x.path), shared?.includes(a.path), !shared, busy]);
    if (d.key === key) return;
    d.key = key;
    const step = (by) => { const to = at < 0 ? queue[by > 0 ? 0 : queue.length - 1] : queue[(at + by + queue.length) % queue.length]; if (to && to.path !== a.path && !busy) openAsset(to); };
    const answer = (how, items = [now()]) => judge(items, how, d.remark.value.trim());
    d.redo = () => (review || d.remark.value.trim() ? answer(false) : toast('Écris ce qu’il faut changer.', true));
    d.keys = { ArrowLeft: () => step(-1), ArrowRight: () => step(1), Escape: () => openAsset(null), Delete: () => answer(null), ...(review && { a: () => answer(true), r: () => answer(false), x: () => answer('reject') }) };
    const alone = !queue.length || (queue.length === 1 && at === 0);
    fill(d.head, button('Assets', 'retour', () => openAsset(null), 'ghost', { title: 'Revenir à la grille (Échap)' }), h('h2', { title: a.path }, a.name || a.path),
      queue.length > 0 && h('div.row.tight.steps-nav', {}, button('', 'retour', () => step(-1), 'ghost', { title: 'Précédent à valider (←)', disabled: alone }), h('span', { role: 'status' }, at < 0 ? `${queue.length} à valider` : `${at + 1} sur ${queue.length} à valider`), button('', 'suite', () => step(1), 'ghost', { title: 'Suivant à valider (→)', disabled: alone })));
    const image = /\.(png|jpe?g)$/i.test(a.path);
    redraw(d.info,
      review ? h('section.request', {}, h('small', {}, `${a.agent ?? 'Un agent'} attend ton avis`), h('p.said', {}, a.question || 'Est-ce que ça te va ?'), variants()) :
        h('section', {}, h('p', {}, h('b.tag.inline', { class: a.status }, STATUS[a.status])), a.remark && h('p.muted.said', {}, `Ta remarque : ${a.remark}`),
          a.status === 'rejected' && h('p.muted', {}, 'Idée abandonnée : l’agent ne la refera pas. Tu peux encore la valider ou la supprimer.'), variants(),
          h('div.row', {}, (a.status !== 'validated' || a.by?.id) && button(a.status === 'validated' ? 'Confirmer moi-même' : 'Valider', 'check', () => answer(true), 'primary', { disabled: busy }), ['draft', 'refused'].includes(a.status) && a.agentId && button('Refuser', 'x', () => answer('reject'), '', { disabled: busy, title: 'Abandonner cette idée : l’agent ne la refera pas' })),
          a.agentId && a.status !== 'refused' && h('details', {}, h('summary', {}, 'Demander une modification'), d.remark, button('Envoyer à l’agent', 'redo', d.redo, '', { disabled: busy }))),
      h('section.actions', {}, image && !a.robloxId && button('Publier sur Roblox', 'upload', async (e) => {
        const b = e.currentTarget;
        if (!await confirmBox('Publier cette image sur Roblox ?', 'Elle est envoyée à la modération et ajoutée aux créations du compte connecté dans Studio.', 'Publier', false)) return;
        b.disabled = true;
        try { toast(`Publiée : ${await call('publishAsset', p.id, a.path)}`); } finally { b.disabled = false; }
      }, '', { disabled: a.status !== 'validated', title: a.status === 'validated' ? '' : 'Valide d’abord cette image' }),
      a.robloxId && button(a.robloxId, 'link', () => { call('copy', a.robloxId); toast('Identifiant copié'); }),
      ['modele', 'animation'].includes(a.kind) && button('Faire importer dans Studio', 'upload', () => agentsUI.add(p.id, { role: 'artiste3d', prompt: `Importe ${a.path} dans la place Roblox Studio de ce projet : charge d’abord la compétence rbx-import-asset avec get_roblox_skill, puis vérifie le résultat avec une capture.` })),
      a.kind === 'interface' && button('Faire coder l’interface', 'agents', () => agentsUI.add(p.id, { role: 'code', prompt: `Code en Luau l’interface de la maquette ${a.path}, à l’identique. Lis la maquette, ses images et, s’il existe, le fichier .md du même nom. Publie ses images avec publish_image (si une image n’est pas validée, demande à l’utilisateur de la valider dans l’onglet Assets ; ne la redessine pas), puis utilise UDim2 en échelle et vérifie le rendu sur téléphone.` })),
      canShare(a) && button(shared.includes(a.path) ? 'Ne plus partager avec l’équipe' : 'Partager avec l’équipe', 'equipe', () => share(a)),
      button('Exporter', 'link', async () => { if (await call('exportAsset', p.id, a.path)) toast('Fichier exporté'); }), button('Voir dans le dossier', 'folder', () => call('revealAsset', p.id, a.path)),
      !review && button('Supprimer', 'trash', () => answer(null), 'danger', { disabled: busy })),
      h('section', {}, h('h3', {}, 'Provenance'), h('dl', {}, [['Par', a.agent ?? 'Trouvé dans le projet'], ['Jugé par', a.by?.name], ['Quand', ago(a.createdAt ?? a.mtime)], ['Fichier', a.path], ['Note', a.note]].filter(([, v]) => v).map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])), a.prompt && h('details', {}, h('summary', {}, 'Demande d’origine'), h('p.muted', {}, a.prompt))),
      a.revisions.length > 1 && h('section', {}, h('h3', {}, 'Révisions'), a.revisions.map((r) => h('div.row.between.rev', {}, h('div.row', {}, h('div.rev-pic', { class: `k-${a.kind}` }, picture(p.id, { ...a, path: r.file, mtime: r.at })), h('small', {}, ago(r.at))), r.id === a.current ? h('b.tag.inline.validated', {}, 'Actuelle') : button('Restaurer', 'historique', () => call('restoreRevision', p.id, a.path, r.id))))));
    d.answer.hidden = !review;
    if (review) redraw(d.answer, d.remark, h('div.answers', {}, [...ANSWERS, DELETE].map(([how, label, ic, why, k]) => h('button.btn', { class: how === true ? 'primary' : how === null ? 'danger' : '', type: 'button', disabled: busy, title: `${label} (touche ${k})`, onclick: () => answer(how) }, icon(ic), h('span', {}, label, h('small', {}, why))))),
      open.length > 1 && h('div.answers.lot', {}, button(`Tout accepter (${open.length})`, 'check', () => answer(true, open), '', { disabled: busy }), button(`Tout refuser (${open.length})`, 'x', () => answer('reject', open), '', { disabled: busy })));

    function variants() {
      return group.length > 1 && h('div.thumbs', { class: `k-${a.kind}` }, group.map((g) => h('button', { class: `${g.path === a.path ? 'on' : ''} ${g.status}`, title: `${g.name} — ${STATUS[g.status]}`, 'aria-label': `${g.name} — ${STATUS[g.status]}`, onclick: () => { if (!busy && g.path !== a.path) openAsset(list.find((x) => x.path === g.path)); } }, picture(p.id, g), g.status !== 'review' && icon({ validated: 'check', refused: 'redo', rejected: 'x' }[g.status] ?? 'dots', 14))));
    }
  }

  // Keys answer only when nothing else wants them.
  const onKey = (e) => {
    if (!detail || mine.open === null || e.ctrlKey || e.altKey || e.metaKey || e.repeat || e.defaultPrevented || document.querySelector('dialog[open], .menu')) return;
    if (e.target.closest?.('input, textarea, select, audio, video, .panel')) { if (e.key === 'Escape' && e.target === detail.remark) e.target.blur(); return; }
    const go1 = detail.keys?.[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (go1) { e.preventDefault(); go1(); }
  };
  addEventListener('keydown', onKey);
  load(); loadTeam();
  return { update: (t) => { if (t === 'files') load(); if (t === 'team') loadTeam(); }, destroy: () => { dead = true; removeEventListener('keydown', onKey); detail?.destroy(); left.key = null; } };
}

// --- Workshop --------------------------------------------------------------------------------------------
const PLACEHOLDER = { charte: 'Un jeu de dragons coloré et drôle, pour les 8-14 ans, dans un monde de volcans', miniature: 'Un chevalier minuscule face à un dragon géant au bord d’un volcan, titre « DRAGON RUSH »', icone: 'La tête du dragon, gueule ouverte, fond orange', image: 'Une texture de mousse stylisée qui se répète', modele: 'Un coffre au trésor low-poly en bois avec des ferrures dorées', animation: 'Le coffre s’ouvre avec un petit rebond', vfx: 'Une explosion de confettis avec un éclat blanc au centre', interface: 'Une boutique avec 6 objets, un onglet Robux et un bouton fermer', son: 'Un « ding » doux quand on ramasse une pièce' };

export function mountAtelier(body, p) {
  fill(document.getElementById('head-left'));
  const memo = S.atelier ??= {}, m = memo[p.id] ??= { text: {}, models: {}, refs: [], variants: 1 };
  S.tool ??= 'miniature';
  let list = [], dead = false, sending = false;
  const kept = new Map(); // path -> { key, el }: a card is made again only when its asset changes
  const results = h('div.scroll'), bar = h('form.composer');
  const load = async () => { list = await call('assets', p.id); if (!dead) paint(); };
  const jobsNow = () => agentsUI.panesOf(p.id).filter((x) => x.job?.kind === S.tool && x.live && ['idle', 'working', 'waiting', 'error', 'interrupted'].includes(x.state));
  const jobText = (j) => (j.state === 'waiting' ? 'Attend ta réponse dans son terminal' : j.activity || 'Démarre… ouvre son terminal s’il pose une question');
  let drawn = new Map(); // job id -> its line of text

  function paint() {
    const jobs = jobsNow();
    drawn = new Map(jobs.map((j) => [j.id, h('small', {}, jobText(j))]));
    const mine = list.filter((a) => a.kind === S.tool).slice(0, 120);
    const cards = results.firstChild?.matches?.('.cards') ? results.firstChild : h('div.cards', { class: S.tool === 'miniature' ? 'wide' : '' });
    if (!(mine.length + jobs.length)) return fill(results, h('div.empty', {}, icon(S.tool, 48), h('h2', {}, S.jobs[S.tool].label), h('p.muted', {}, 'Décris ce que tu veux, en bas. Un agent s’en charge et te montre le résultat ici.')));
    if (cards.parentNode !== results) fill(results, cards);
    arrange(cards, [...jobs.map((j) => h('button.card.job', { onclick: () => { agentsUI.showPane(p.id, j); go(p.id, 'agents'); } }, h('div.card-pic', {}, h('i.spin')), h('div.card-text', {}, h('strong', {}, j.job.description), drawn.get(j.id)))),
      ...mine.map((a) => { const key = JSON.stringify(a), was = kept.get(a.path); if (was?.key === key) return was.el; const el = card(p.id, a, () => { (S.filters ??= {})[p.id] = { kind: 'tout', status: '', q: '', open: a.path }; go(p.id, 'assets'); },
        button('', 'plus', () => { if (m.refs.includes(a.path)) return; m.refs.push(a.path); drawBar(); }, 'attach', { title: 'Utiliser comme référence' })); kept.set(a.path, { key, el }); return el; })]);
  }
  function onJob() {
    const jobs = jobsNow();
    if (jobs.map((j) => j.id).join() !== [...drawn.keys()].join()) return paint();
    for (const j of jobs) drawn.get(j.id).textContent = jobText(j);
  }
  function drawBar() {
    const text = h('textarea', { rows: 2, placeholder: `Ex. : ${PLACEHOLDER[S.tool]}`, 'aria-label': 'Description', oninput: (e) => { m.text[S.tool] = e.target.value; }, onkeydown: (e) => { if (e.ctrlKey && e.key === 'Enter') { e.preventDefault(); bar.requestSubmit(); } } });
    text.value = m.text[S.tool] ?? '';
    const model = () => m.models[S.tool] ?? modelOf(S.jobs[S.tool].role), account = accountSelect(m.account, (v) => { m.account = v; }, { hidden: model() === 'chatgpt' });
    fill(bar, ...[m.refs.length > 0 && h('div.row', {}, m.refs.map((r) => h('span.chip', { title: r }, r.split(/[\\/]/).pop(), button('', 'x', () => { m.refs = m.refs.filter((x) => x !== r); drawBar(); }, 'ghost tiny', { title: 'Retirer' })))), text,
      h('div.row.between', {}, h('div.row', {}, select({ 1: '1 version', 2: '2 variantes', 3: '3 variantes', 4: '4 variantes', 6: '6 variantes' }, String(m.variants), (v) => { m.variants = +v; }, 'Variantes'), select(MODELS, model(), (v) => { m.models[S.tool] = v; account.hidden = !S.accounts.length || v === 'chatgpt'; }, 'Modèle'), account, select(MODES, m.mode ?? S.settings.mode, (v) => { m.mode = v; }, 'Permissions')),
        h('button.btn.primary', { type: 'submit' }, icon('atelier'), 'Créer'))].filter(Boolean));
  }
  bar.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (sending) return; // a second press would start a second agent
    sending = true; bar.querySelector('[type=submit]').disabled = true;
    let pane;
    try { pane = await call('runJob', p.id, { kind: S.tool, description: m.text[S.tool] ?? '', variants: m.variants, refs: m.refs, model: m.models[S.tool], account: m.account, mode: m.mode }); } finally { sending = false; if (!dead) bar.querySelector('[type=submit]').disabled = false; }
    agentsUI.onPane(pane);
    m.text[pane.job?.kind ?? S.tool] = ''; m.refs = [];
    if (!dead) { drawBar(); paint(); }
  });
  bar.addEventListener('dragover', (e) => e.preventDefault());
  bar.addEventListener('drop', (e) => { e.preventDefault(); m.refs.push(...[...e.dataTransfer.files].map((f) => window.bwo.pathOf(f)).filter((x) => x && !m.refs.includes(x))); drawBar(); });
  body.append(h('div.atelier', {}, h('nav.rail', {}, Object.entries(S.jobs).map(([k, j]) => h('button', { class: S.tool === k ? 'on' : '', onclick: () => { S.tool = k; draw(); } }, icon(k, 20), h('span', {}, j.label)))), h('div.atelier-main', {}, results, bar)));
  drawBar();
  load();
  return { update: (t) => { if (t === 'files') load(); if (t === 'pane') onJob(); }, destroy: () => { dead = true; } };
}

// --- Library: assets of the other projects -----------------------------------------------------------------
export function mountLibrary(el, p) {
  const q = h('input', { type: 'search', placeholder: 'Chercher dans tes autres projets', 'aria-label': 'Chercher dans la bibliothèque', oninput: () => paint() });
  const out = h('div.cards.small');
  let list = [];
  const paint = () => { const s = q.value.toLowerCase(); const hits = list.filter((a) => `${a.project} ${a.path}`.toLowerCase().includes(s)).slice(0, 120); fill(out, ...(hits.length ? hits.map((a) => card(a.projectId, { ...a, agent: a.project, fresh: false, status: 'validated' }, async (e) => { const b = e.currentTarget; b.disabled = true; try { await call('copyFromLibrary', p.id, a.projectId, a.path); toast(`${a.name} ajouté au projet`); } finally { b.disabled = false; } })) : [h('p.muted', {}, 'Rien à afficher. Les assets de tes autres projets apparaissent ici.')])); };
  el.append(h('p.muted', {}, 'Clique sur un asset pour le copier dans ce projet.'), q, out);
  call('library', p.id).then((l) => { list = l; paint(); });
  return {};
}
