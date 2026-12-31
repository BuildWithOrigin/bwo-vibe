// The workshop: ordering a creation, what is being made, and what came out.
import { h, fill, icon, button, toast, act, choice, paint } from './ui.js';
import { S, can, projectOf } from './state.js';
import { call } from './net.js';
import { go, page } from './shell.js';
import { engine, enter, stateOf } from './agents.js';
import { card, grid, listOf, readAssets } from './assets.js';

const HINT = { charte: 'Un jeu de dragons coloré et drôle, pour les 8-14 ans, dans un monde de volcans', miniature: 'Un chevalier minuscule face à un dragon géant au bord d’un volcan, titre « DRAGON RUSH »', icone: 'La tête du dragon, gueule ouverte, fond orange', image: 'Une texture de mousse stylisée qui se répète', modele: 'Un coffre au trésor low-poly en bois avec des ferrures dorées', animation: 'Le coffre s’ouvre avec un petit rebond', vfx: 'Une explosion de confettis avec un éclat blanc au centre', interface: 'Une boutique avec 6 objets, un onglet Robux et un bouton fermer', son: 'Un « ding » doux quand on ramasse une pièce' };
const PHOTOS = 4, order = { kind: 'miniature', texts: {}, variants: '1', photos: [], more: false }; // kept from one visit to the next
/** A phone's photo weighs several MB: too much for the relay, and for nothing. */
async function lighter(file) {
  const image = await createImageBitmap(file), k = Math.min(1, 1600 / Math.max(image.width, image.height)), c = document.createElement('canvas');
  c.width = Math.round(image.width * k); c.height = Math.round(image.height * k);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(image, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85);
}

export function workshop({ project: id }) {
  const chips = h('div.chips'), shots = h('div.shots'), choices = h('div.choices'), jobs = h('section'), results = h('section'), title = h('h2');
  const text = h('textarea', { rows: 3, 'aria-label': 'Description', oninput: () => { order.texts[order.kind] = text.value; } });
  const pick = h('input', { type: 'file', accept: 'image/*', multiple: true, 'aria-label': 'Ajouter des photos', onchange: async () => {
    for (const f of [...pick.files].slice(0, PHOTOS - order.photos.length)) try { order.photos.push(await lighter(f)); } catch { toast(`Photo illisible : ${f.name}`, true); }
    pick.value = ''; photos();
  } });
  const add = h('label.btn.file', {}, icon('camera'), h('span', {}, 'Photo'), pick), send = h('button.btn.primary', { type: 'submit' }, icon('atelier'), 'Créer');
  const cards = grid((a) => card(id, a, () => go({ project: id, asset: a.path })));
  results.append(title, ...cards.el);
  const form = h('form.composer', { onsubmit: async (e) => {
    e.preventDefault();
    const description = (order.texts[order.kind] ?? '').trim();
    if (!description) return toast('Décris ce que tu veux.', true);
    if (send.disabled) return;
    send.disabled = true;
    try {
      const refs = [];
      for (const p of order.photos) refs.push(await call('photo', id, p.split(',')[1]));
      const pane = await call('make', id, order.kind, description, { variants: +order.variants, model: order.model, account: order.account, refs, ...(can() && { mode: order.mode }) });
      order.texts[order.kind] = text.value = ''; order.photos = [];
      if (!can()) return enter(id, pane);
      const p = projectOf(id);
      if (!p.panes.some((x) => x.id === pane.id)) p.panes.push(pane);
      photos(); draw(); toast('C’est parti : le résultat arrivera ici.');
    } catch { /* shown */ } finally { send.disabled = false; }
  } }, text, shots, choices, h('div.row.between', {}, h('div.row', {}, add, button('Options', 'reglages', () => { order.more = !order.more; options(); }, 'ghost')), send));
  const v = page({ title: 'Atelier', sub: projectOf(id).name, body: [chips, form, jobs, results] });
  const photos = () => {
    fill(shots, order.photos.map((src, i) => h('button', { type: 'button', 'aria-label': `Retirer la photo ${i + 1}`, onclick: () => { order.photos.splice(i, 1); photos(); } }, h('img', { src, alt: '' }), icon('x', 14))));
    shots.hidden = !order.photos.length; add.hidden = order.photos.length >= PHOTOS;
  };
  const options = () => { choices.hidden = !order.more; fill(choices, choice(['1', '2', '3', '4', '6'].map((n) => [n, n === '1' ? '1 version' : `${n} variantes`]), order.variants, (x) => { order.variants = x; }, 'Variantes'), ...engine(order, S.jobs[order.kind].role, options)); };
  const kind = () => {
    paint(chips, order.kind, () => Object.entries(S.jobs).map(([k, j]) => h('button.chip-b', { type: 'button', 'aria-pressed': String(k === order.kind), onclick: () => { order.kind = k; kind(); draw(); chips.querySelector('[aria-pressed=true]')?.scrollIntoView({ inline: 'center', block: 'nearest' }); } }, icon(k, 15), j.label)));
    text.placeholder = `Ex. : ${HINT[order.kind] ?? ''}`; text.value = order.texts[order.kind] ?? '';
    options();
  };
  const draw = () => {
    const now = projectOf(id)?.panes.filter((x) => x.job && x.live && ['idle', 'working', 'waiting', 'error', 'interrupted'].includes(x.state)) ?? [];
    jobs.hidden = !now.length;
    paint(jobs, now, () => [h('h2', {}, 'En cours'), now.map((x) => h('button.agent', { type: 'button', 'data-state': x.state, onclick: () => go({ project: id, pane: x.id }) }, h('i.spin'), h('span', {}, h('strong', {}, x.job.description), h('small', {}, [S.jobs[x.job.kind]?.label, x.state === 'waiting' ? 'Attend ta réponse dans son terminal' : stateOf(x)].filter(Boolean).join(' · '))), icon('suite')))]);
    const made = listOf(id).filter((a) => a.kind === order.kind);
    results.hidden = !made.length;
    title.textContent = `Résultats (${made.length})`;
    cards.el[0].classList.toggle('wide', order.kind === 'miniature');
    cards.show(made);
  };
  const read = () => { if (can()) readAssets(id).then(draw, () => {}); };
  photos(); kind(); draw(); read();
  return { el: v.el, update: (t, d) => { if (['pane', 'paneGone', 'sync'].includes(t)) draw(); if (t === 'sync' || (['files', 'reviews'].includes(t) && d.projectId === id)) read(); }, destroy: () => cards.stop() };
}
