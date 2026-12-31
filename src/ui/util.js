/** Builds a DOM node. Strings become text nodes, so project data is never parsed as HTML. */
export function h(tag, props = {}, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') Object.assign(el.style, v);
    else if (k === 'class') el.className += ` ${v}`;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  fill(el, ...children);
  return el;
}
/** Replaces the content of a node; empty values are skipped, like in h(). */
export const fill = (el, ...children) => el.replaceChildren(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));

const PATHS = {
  home: 'M3 11l9-8 9 8M5 9.5V21h14V9.5M10 21v-6h4v6', plus: 'M12 5v14M5 12h14', x: 'M6 6l12 12M18 6L6 18', search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM16 16l5 5',
  agents: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z', atelier: 'M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z', assets: 'M12 3l5 8H7zM4 14h7v7H4zM17.5 14a3.5 3.5 0 100 7 3.5 3.5 0 000-7z',
  jeu: 'M7 8h10a5 5 0 015 5v1a3.5 3.5 0 01-6.3 2H8.3A3.5 3.5 0 012 14v-1a5 5 0 015-5zM7 11v4M5 13h4M16 12v.01M18 14v.01', carte: 'M9 4L3 6.5v13L9 17l6 3 6-2.5v-13L15 7zM9 4v13M15 7v13',
  notes: 'M6 3h9l4 4v14H6zM9 10h7M9 14h7M9 18h4', historique: 'M4 5v5h5M4.6 10a8 8 0 11-.6 4M12 8v5l3 2', biblio: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9', reglages: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4',
  play: 'M7 4l13 8-13 8z', stop: 'M6 6h12v12H6z', pause: 'M8 5v14M16 5v14', max: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5', dots: 'M5 11v2M12 11v2M19 11v2', folder: 'M3 6h6l2 2h10v11H3z', check: 'M5 13l4 4L19 7', redo: 'M20 5v5h-5M19.4 10a8 8 0 10.6 4',
  retour: 'M15 5l-7 7 7 7', suite: 'M9 5l7 7-7 7', envoyer: 'M12 20V5M6 11l6-6 6 6', equipe: 'M9 5a3.5 3.5 0 100 7 3.5 3.5 0 000-7zM2.5 20a6.5 6.5 0 0113 0M16 5.3a3.5 3.5 0 010 6.4M18 14.5a6.5 6.5 0 013.5 5.5',
  cloche: 'M6 16v-5a6 6 0 0112 0v5l2 2H4zM10 21h4', camera: 'M4 8h4l2-3h4l2 3h4v11H4zM12 10.5a3 3 0 100 6 3 3 0 000-6z', upload: 'M12 16V4M7 9l5-5 5 5M4 20h16', trash: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14', terminal: 'M4 5l6 6-6 6M12 19h8', broadcast: 'M12 11v.01M8 8a5 5 0 000 7M16 8a5 5 0 010 7M5 5a9 9 0 000 13M19 5a9 9 0 010 13', link: 'M10 14l4-4M9 7l2-2a4 4 0 016 6l-2 2M15 17l-2 2a4 4 0 01-6-6l2-2',
  charte: 'M12 3a9 9 0 100 18c1.5 0 2-1 1.6-2.2-.5-1.5.4-2.8 2-2.8H18a3 3 0 003-3c0-5.5-4-10-9-10zM7.5 12v.01M9.5 7.5v.01M14.5 7.5v.01', miniature: 'M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 5', icone: 'M5 4h14v16H5zM12 8l1.3 2.7 3 .4-2.2 2 .6 3-2.7-1.5L9.3 16l.6-3-2.2-2 3-.4z', image: 'M4 4h16v16H4zM4 16l5-5 4 4 3-3 4 4M15 8v.01', modele: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9', vfx: 'M12 2v5M12 17v5M2 12h5M17 12h5M5 5l3 3M16 16l3 3M19 5l-3 3M8 16l-3 3', interface: 'M3 5h18v14H3zM3 9h18M7 13h6M7 16h4', animation: 'M5 4l9 8-9 8zM17 5v14M20 7v10', son: 'M4 10v4h4l5 4V6L8 10zM16 9a4 4 0 010 6M18.5 6.5a8 8 0 010 11', video: 'M3 6h12v12H3zM15 11l6-4v10l-6-4z',
};
export function icon(name, size = 16) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  const p = document.createElementNS(svg.namespaceURI, 'path');
  p.setAttribute('d', PATHS[name] ?? PATHS.image);
  svg.append(p);
  return svg;
}

export function toast(text, bad = false) {
  const el = h(`div.toast${bad ? '.bad' : ''}`, {}, text);
  const box = document.getElementById('toasts');
  for (const x of [...box.children]) if (x.textContent === text) x.remove(); // said again, not twice
  box.append(el);
  if (box.showPopover && document.querySelector('dialog[open]')) { box.popover = 'manual'; if (box.matches(':popover-open')) box.hidePopover(); box.showPopover(); } // else a dialog hides it
  setTimeout(() => el.remove(), bad ? 9000 : 4000);
}

/** Calls the main process; failures are shown, then rethrown so callers stop. */
export async function call(name, ...args) {
  try { return await window.bwo.call(name, ...args); } catch (e) { toast(e.message, true); throw e; }
}
// call() already told the user.
window.addEventListener('unhandledrejection', (e) => e.preventDefault());

export const button = (label, iconName, onclick, cls = '', props = {}) => h(`button.btn${cls && '.' + cls.replaceAll(' ', '.')}`, { type: 'button', onclick, ...(!label && { title: props.title, 'aria-label': props.title }), ...props }, iconName && icon(iconName), label && h('span', {}, label));

/** Opens a dialog; resolves with the value passed to close(), or undefined when dismissed. */
export function modal(build, cls = '') {
  return new Promise((resolve) => {
    const dlg = h('dialog', { class: cls });
    const close = (v) => { dlg.close(); dlg.remove(); resolve(v); };
    dlg.append(...[build(close)].flat());
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    dlg.addEventListener('mousedown', (e) => {
      const r = dlg.getBoundingClientRect(); // its own padding and scrollbar also report the dialog as target
      if (e.target === dlg && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) close();
    });
    document.getElementById('layer').append(dlg);
    dlg.showModal();
  });
}
export const confirmBox = (title, text, yes, danger = true) => modal((close) => [
  h('h2', {}, title), h('p.muted', {}, text),
  h('div.row.end', {}, button('Annuler', null, () => close(false)), button(yes, null, () => close(true), danger ? 'danger' : 'primary')),
]);
export const promptBox = (title, label, value = '', yes = 'Valider') => modal((close) => {
  const input = h('input', { type: 'text', value, 'aria-label': label });
  return h('form', { onsubmit: (e) => { e.preventDefault(); if (input.value.trim()) close(input.value.trim()); } },
    h('h2', {}, title), h('label', {}, label, input),
    h('div.row.end', {}, button('Annuler', null, () => close()), h('button.btn.primary', { type: 'submit' }, yes)));
});

/** Small menu under a button. items: [label, icon, action] or null for a separator. */
export function menu(anchor, items) {
  document.querySelector('.menu')?.remove();
  const r = anchor.getBoundingClientRect();
  const el = h('div.menu', { role: 'menu' }, items.filter((i) => i !== undefined && i !== false).map((i) => (i ? h('button', { role: 'menuitem', onclick: () => { el.remove(); i[2](); } }, icon(i[1]), i[0]) : h('hr'))));
  document.getElementById('layer').append(el);
  el.style.top = `${Math.max(8, Math.min(r.bottom + 4, innerHeight - el.offsetHeight - 8))}px`;
  el.style.left = `${Math.max(8, Math.min(r.left, innerWidth - el.offsetWidth - 8))}px`;
  el.querySelector('button')?.focus();
  const away = (e) => { if (e.type === 'keydown' ? e.key === 'Escape' : !el.contains(e.target)) { el.remove(); removeEventListener('mousedown', away, true); removeEventListener('keydown', away, true); } };
  setTimeout(() => { addEventListener('mousedown', away, true); addEventListener('keydown', away, true); });
}

export const fileUrl = (projectId, rel, v = '') => `bwo://projet/${projectId}/${rel.split('/').map(encodeURIComponent).join('/')}${v && `?v=${Math.round(v)}`}`;

export function ago(t) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'à l’instant';
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.floor(s / 3600)} h`;
  return new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
}

export const STATES = { idle: 'Prêt', working: 'Au travail', waiting: 'Attend ta réponse', done: 'Terminé', interrupted: 'Interrompu', error: 'Erreur', exited: 'Arrêté', paused: 'En pause', shell: 'Terminal' };

export const weight = (bytes) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} Ko` : `${(bytes / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo`);
/** A shared file, or a note. */
export const sharedRow = (name, iconName, detail, ...actions) => h('div.mate-agent.mate-file', {}, icon(iconName), h('div', {}, h('strong', {}, name), detail && h('small', {}, detail)), actions);

/** Someone's Discord picture. */
export const face = (p, size = 24) => p.avatar && h('img.face', { src: p.avatar, alt: '', width: size, height: size, onerror: (e) => e.target.remove() });

/** The friends on a project, what their agents do and the files they share. action (mate, file) -> its button ; more (mate) -> next to the name */
export const people = (mates, action = () => null, more = () => null) => mates.map((m) => h('section.mate', {}, h('div.row.between', {}, h('h3.who', {}, face(m), m.name), more(m)), !m.panes.length && h('p.muted', {}, 'Aucun agent sur ce projet.'),
  m.panes.map((p) => h('div.mate-agent', { 'data-state': p.state }, h('i.dot'), h('div', {}, h('strong', {}, p.mission || p.name),
    h('small', {}, [p.mission && p.name, p.state === 'waiting' ? 'Attend une réponse' : (p.state === 'working' && p.activity) || STATES[p.state]].filter(Boolean).join(' · '))))),
  m.files.map((f) => sharedRow(f.path.split('/').pop(), f.kind, weight(f.size), action(m, f)))));

/** Saves a text while it is typed, and shows what others change in it. save (text, before) -> the text as kept, their changes included */
export function follow(area, save) {
  let kept = '', timer = null;
  const show = (text) => {
    const { value, selectionStart, selectionEnd } = area, moved = (at) => (value.slice(0, at) === text.slice(0, at) ? at : Math.max(0, at + text.length - value.length));
    area.value = text;
    area.setSelectionRange(moved(selectionStart), moved(selectionEnd));
    kept = area.value;
  };
  const flush = async () => {
    clearTimeout(timer); timer = null;
    if (area.value === kept) return;
    const sent = area.value, before = kept;
    kept = sent;
    try { const now = await save(sent, before); if (area.value === sent) show(now); } catch (e) { kept = before; throw e; } // the next try starts from there again
  };
  area.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(flush, 600); });
  return { show, flush, get kept() { return kept; }, get typing() { return timer !== null || area.value !== kept; } };
}

/** A little isometric block whose colours come from the project id. */
export function cube(seed, size = 40) {
  let n = 0; for (const c of seed) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  const hue = n % 360, tall = 6 + (n >> 9) % 8;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 48 48'); svg.setAttribute('width', size); svg.setAttribute('height', size); svg.setAttribute('aria-hidden', 'true');
  const face = (d, l, s = 62) => { const p = document.createElementNS(svg.namespaceURI, 'path'); p.setAttribute('d', d); p.setAttribute('fill', `hsl(${hue} ${s}% ${l}%)`); svg.append(p); };
  const top = 22 - tall;
  face(`M24 ${top - 10}L42 ${top}L24 ${top + 10}L6 ${top}Z`, 68); face(`M6 ${top}L24 ${top + 10}V44L6 34Z`, 44); face(`M42 ${top}L24 ${top + 10}V44L42 34Z`, 54);
  face(`M24 ${top - 5}L32 ${top - 0.5}L24 ${top + 4}L16 ${top - 0.5}Z`, 82, 80);
  return svg;
}
