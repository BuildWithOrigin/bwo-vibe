import { h, fill, icon, button, call, toast, confirmBox, promptBox, cube, ago } from './util.js';
import { S, go } from './app.js';

// --- My game: Studio, code sync, tests, publishing ---------------------------------------------------------
export function mountGame(body, p) {
  fill(document.getElementById('head-left'));
  let g = null, dead = false, timer, log = '';
  const root = h('div.scroll.game');
  body.append(root);
  const refresh = async () => { clearTimeout(timer); try { g = await window.bwo.call('game', p.id); } catch { /* next round */ } if (dead) return; paint(); timer = setTimeout(refresh, 5000); };
  const act = (fn) => async (e) => { const b = e.target.closest('button'); b.disabled = true; try { await fn(); await refresh(); } finally { b.disabled = false; } };
  let shown = '';
  function paint() {
    const key = JSON.stringify(g) + log;
    if (!g || key === shown) return;
    shown = key;
    const on = g.rojo.state === 'on', playing = g.linked?.mode === 'Play';
    const others = g.studios.filter((s) => s.key !== g.linked?.key);
    fill(root, 
      h('section.box', {}, h('div.row.between', {}, h('h2', {}, h('i.dot', { class: g.linked ? 'ok' : '' }), 'Roblox Studio'), h('div.row', {}, button('Ouvrir dans Studio', 'jeu', act(async () => {
          // Once published, the game lives on Roblox: the local file may be older.
          if (g.place?.startsWith('place:') && !await confirmBox('Ouvrir la copie locale ?', 'Ce jeu est déjà publié. Ce bouton ouvre le fichier du dossier build, qui peut être plus ancien : ne le publie pas par-dessus ton jeu. Pour la version en ligne, ouvre-la depuis l’accueil de Roblox Studio.', 'Ouvrir la copie', false)) return;
          toast(`Ouverture de ${await call('openPlace', p.id)}`);
        }), g.linked ? '' : 'primary'))),
        g.linked ? h('p', {}, 'Relié à ', h('strong', {}, g.linked.name), playing ? ' · test en cours' : '', g.holder && ` · piloté par ${g.holder.name}`)
          : h('p.muted', {}, g.place ? 'La place reliée n’est pas ouverte dans Studio. Si tu viens de la publier, relie-la à nouveau ci-dessous.' : S.tools.studio ? 'Aucune place ouverte ne porte le nom de ce projet. Ouvre-la, ou choisis-la ci-dessous.' : 'Roblox Studio n’est pas installé.'),
        !g.linked && !g.studios.length && S.tools.studio && h('p.muted', {}, 'Studio est ouvert mais invisible ici ? Active « Enable Studio as MCP server » dans Assistant › … › Manage MCP Servers. ', h('button.link', { onclick: () => call('link', 'mcp') }, 'Voir l’aide de Roblox')),
        others.length > 0 && h('div.list', {}, h('small.muted', {}, 'Autres places ouvertes'), others.map((s) => h('div.row.between', {}, h('span', {}, s.name), button('Relier à ce projet', 'link', act(async () => { if (await confirmBox('Relier cette place ?', `Les agents de « ${p.name} » pourront modifier « ${s.name} ».`, 'Relier', false)) await call('linkPlace', p.id, s.key); }))))),
        g.place && button('Ne plus relier de place', 'x', act(() => call('linkPlace', p.id, null)), 'ghost'), g.holder && button(`Libérer Studio (${g.holder.name})`, 'x', act(() => call('freeStudio', p.id)), 'ghost')),
      h('section.box', {}, h('div.row.between', {}, h('h2', {}, h('i.dot', { class: on ? 'ok' : '' }), 'Code vers Studio'), on || g.rojo.state === 'starting' ? button('Arrêter', 'stop', act(() => call('rojoStop', p.id))) : button('Démarrer la synchro', 'play', act(() => call('rojoStart', p.id)), 'primary', { disabled: !S.tools.rojo })),
        on ? h('p', {}, 'La synchro tourne sur le port ', h('strong', {}, String(g.rojo.port)), '. Dans Studio : onglet Plugins › Rojo, port ', String(g.rojo.port), ', puis Connect.') : h('p.muted', {}, S.tools.rojo ? 'Envoie en continu les fichiers du projet dans la place ouverte, grâce à Rojo.' : 'Rojo n’est pas installé.'),
        g.rojo.state === 'error' && h('pre.bad', {}, g.rojo.log || 'Rojo s’est arrêté.')),
      h('section.box', {}, h('h2', {}, 'Tester'), h('div.row', {}, button(playing ? 'Arrêter le test' : 'Lancer le test', playing ? 'stop' : 'play', act(() => call('play', p.id, !playing)), 'primary', { disabled: !g.linked }), button('Capturer l’écran', 'camera', act(async () => { await call('capture', p.id); toast('Capture ajoutée aux Assets'); }), '', { disabled: !g.linked }), button('Lire la console', 'terminal', act(async () => { log = await call('console', p.id) || 'Console vide.'; }), '', { disabled: !g.linked })), log && h('pre', {}, log)),
      h('section.box', {}, h('h2', {}, 'Publier'), h('ol', {}, h('li', {}, 'Dans Studio : File › Publish to Roblox. BWO Vibe ne publie jamais le jeu à ta place.'), h('li', {}, 'Ajoute ensuite ta miniature et ton icône sur la page du jeu. ', h('button.link', { onclick: () => { (S.filters ??= {})[p.id] = { kind: 'miniature', review: false, open: null, q: '' }; go(p.id, 'assets'); } }, 'Voir les miniatures'))), button('Ouvrir le tableau de bord Roblox', 'link', () => call('link', 'creator'))),
    );
  }
  root.append(h('p.muted', {}, 'Recherche de Roblox Studio…'));
  refresh();
  return { update: (t) => { if (t === 'game' || t === 'holder') refresh(); }, destroy: () => { dead = true; clearTimeout(timer); } };
}

// --- Map ------------------------------------------------------------------------------------------------------
const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v !== undefined) e.setAttribute(k, v); e.append(...kids); return e; };
const hueOf = (s) => { let n = 0; for (const c of s) n = (n * 33 + c.charCodeAt(0)) >>> 0; return n % 360; };

export function mountMap(body, p) {
  fill(document.getElementById('head-left'));
  let dead = false, key = '', box = null;
  const load = async () => {
    const systems = await call('map', p.id);
    if (dead || JSON.stringify(systems) === key) return;
    key = JSON.stringify(systems);
    paint(systems);
  };
  function paint(systems) {
    if (!systems.length) { fill(body, h('div.empty', {}, icon('carte', 48), h('h2', {}, 'La carte est vide'), h('p.muted', {}, 'Elle se dessine toute seule dès que le projet contient du code Luau.'))); return; }
    const LIMIT = 120, kept = systems.slice(0, LIMIT);
    const groups = Object.entries(Object.groupBy(kept, (s) => s.category)).sort((a, b) => (a[0] === 'À trier') - (b[0] === 'À trier') || b[1].length - a[1].length);
    const at = new Map(), links = svg('g', {}), nodes = svg('g', {}), info = h('div.map-info', { hidden: true });
    // Each category gets a slice of the circle in proportion to its number of systems.
    const weight = (g) => Math.sqrt(g[1].length) + 0.6, total = groups.reduce((a, g) => a + weight(g), 0);
    let angle = -Math.PI / 2, reach = 0;
    for (const group of groups) {
      const [cat, items] = group, span = (weight(group) / total) * Math.PI * 2, mid = angle + span / 2, hue = cat === 'À trier' ? null : hueOf(cat);
      const color = hue === null ? 'var(--map-none)' : `hsl(${hue} 62% var(--map-l))`, cx = Math.cos(mid) * 190, cy = Math.sin(mid) * 190;
      links.append(svg('line', { x1: 0, y1: 0, x2: cx, y2: cy, stroke: color, class: 'branch', 'stroke-width': 2 }));
      const perRing = Math.max(1, Math.floor((span * 330) / 96));
      items.forEach((s, i) => {
        const ring = Math.floor(i / perRing), inRing = Math.min(perRing, items.length - ring * perRing), r = 320 + ring * 92;
        const a = angle + (span * ((i % perRing) + 0.5)) / inRing, x = Math.cos(a) * r, y = Math.sin(a) * r;
        reach = Math.max(reach, r); at.set(s.file, [x, y]);
        links.append(svg('line', { x1: cx, y1: cy, x2: x, y2: y, stroke: color, class: 'twig' }));
        const g = svg('g', { class: 'node', transform: `translate(${x} ${y})`, tabindex: 0, role: 'button', 'aria-label': s.name }, svg('circle', { r: 9 + Math.min(16, Math.sqrt(s.lines) / 2), fill: 'var(--box)', stroke: color, 'stroke-width': 2 }), svg('text', { y: 38, 'text-anchor': 'middle' }, s.name.length > 18 ? `${s.name.slice(0, 17)}…` : s.name));
        const show = () => { info.hidden = false; fill(info, h('strong', {}, s.name), h('small', {}, s.category), h('p.muted', {}, `${s.path} · ${s.lines} lignes`), s.uses.length > 0 && h('p', {}, `Utilise : ${s.uses.join(', ')}`), button('Voir le fichier', 'folder', () => call('revealAsset', p.id, s.path))); };
        g.addEventListener('click', show); g.addEventListener('keydown', (e) => { if (e.key === 'Enter') show(); });
        nodes.append(g);
      });
      nodes.append(svg('g', { transform: `translate(${cx} ${cy})` }, svg('circle', { r: 34, fill: color }), svg('text', { class: 'cat', y: 5, 'text-anchor': 'middle' }, String(items.length)), svg('text', { class: 'cat-name', y: 54, 'text-anchor': 'middle' }, cat)));
      angle += span;
    }
    for (const s of kept) for (const u of s.uses) { const a = at.get(s.file), b = at.get(u); if (a && b) links.append(svg('path', { d: `M${a[0]} ${a[1]}Q0 0 ${b[0]} ${b[1]}`, class: 'dep' })); }
    const center = svg('g', {}, svg('circle', { r: 62, class: 'heart' }), svg('text', { class: 'title', y: 34, 'text-anchor': 'middle' }, `${systems.length} fichiers`));
    const logo = cube(p.id, 56); logo.setAttribute('x', -28); logo.setAttribute('y', -46); center.append(logo);
    const R = reach + 90;
    box ??= [-R * 1.4, -R, R * 2.8, R * 2];
    const map = svg('svg', { class: 'map', viewBox: box.join(' ') }, links, nodes, center);
    const set = () => map.setAttribute('viewBox', box.join(' '));
    map.addEventListener('wheel', (e) => { e.preventDefault(); const k = e.deltaY > 0 ? 1.12 : 1 / 1.12, r = map.getBoundingClientRect(), fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height; box = [box[0] + box[2] * (1 - k) * fx, box[1] + box[3] * (1 - k) * fy, box[2] * k, box[3] * k]; set(); }, { passive: false });
    map.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.node')) return;
      map.setPointerCapture(e.pointerId);
      const start = [e.clientX, e.clientY, ...box], k = Math.max(box[2] / map.clientWidth, box[3] / map.clientHeight);
      const move = (m) => { box = [start[2] - (m.clientX - start[0]) * k, start[3] - (m.clientY - start[1]) * k, box[2], box[3]]; set(); };
      map.addEventListener('pointermove', move);
      map.addEventListener('pointerup', () => map.removeEventListener('pointermove', move), { once: true });
    });
    const untagged = systems.filter((s) => s.category === 'À trier').length;
    fill(body, h('div.map-wrap', {}, map, info, h('div.map-legend', {}, button('Recentrer', 'max', () => { box = null; paint(systems); }), systems.length > LIMIT && h('small', {}, `${LIMIT} fichiers affichés sur ${systems.length}`), untagged > 0 && h('small', {}, `${untagged} à trier : demande à un agent d’ajouter « --@systeme Catégorie / Nom » en tête de ces fichiers.`))));
  }
  load();
  return { update: (t) => { if (t === 'files') load(); }, destroy: () => { dead = true; } };
}

// --- Notes ------------------------------------------------------------------------------------------------------
export function mountNotes(el, p) {
  const area = h('textarea.note', { 'aria-label': 'Contenu de la note', placeholder: 'Écris ici. Tes agents peuvent lire ces notes dans le dossier notes/.' }), tabs = h('div.row');
  let current = null, timer, disk = '', shown = '';
  // A pending edit is written before anything replaces the text on screen.
  const flush = async () => { clearTimeout(timer); timer = null; if (current && area.value !== disk) { disk = area.value; await call('writeNote', p.id, current, disk); } };
  const open = async (name) => { await flush(); current = name; area.value = disk = await call('readNote', p.id, name); area.disabled = false; list(); };
  const list = async () => {
    const names = await call('notes', p.id);
    if (!names.includes(current)) { current = null; area.value = disk = ''; area.disabled = true; if (names.length) return open(names[0]); }
    shown = names.join('/');
    fill(tabs, ...names.map((n) => button(n.replace(/\.md$/, ''), null, () => open(n), `ghost ${n === current ? 'on' : ''}`.trim())), button('', 'plus', async () => {
      const n = await promptBox('Nouvelle note', 'Titre'); if (!n) return;
      const file = `${n.replace(/[\\/:*?"<>|]/g, ' ').trim().slice(0, 80)}.md`;
      open(await call('createNote', p.id, file));
    }, 'ghost', { title: 'Nouvelle note' }));
  };
  area.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(flush, 600); });
  el.append(tabs, area);
  list();
  return {
    // An agent may rewrite the open note: follow it unless the user is typing.
    update: async (t) => {
      if (t !== 'files' || timer) return;
      const names = await window.bwo.call('notes', p.id).catch(() => null);
      if (names && !timer && names.join('/') !== shown) await list();
      if (!current) return;
      const text = await window.bwo.call('readNote', p.id, current).catch(() => null); if (text === null) return list(); if (!timer && text !== disk && area.value === disk) area.value = disk = text;
    },
    destroy: flush,
  };
}

// --- History ----------------------------------------------------------------------------------------------------
export function mountHistory(el, p) {
  const out = h('div.list');
  const load = async () => {
    const versions = await call('history', p.id);
    fill(out, ...(versions.length ? versions.map((v, i) => h('div.row.between.version', {}, h('div', {}, h('strong', {}, v.label), h('small.muted', {}, ago(v.at))), i === 0 ? h('b.tag.inline.validated', {}, 'Dernière') : button('Restaurer', 'historique', async () => {
      if (!await confirmBox('Restaurer cette version ?', 'Les fichiers de cette version reprennent leur contenu d’alors. Ceux ajoutés depuis restent en place, et l’état actuel est sauvegardé d’abord.', 'Restaurer', false)) return;
      await call('restore', p.id, v.sha); toast('Version restaurée'); load();
    }))) : [h('p.muted', {}, S.tools.git ? 'Aucune version pour l’instant.' : 'Installe Git pour garder un historique.')]));
  };
  el.append(h('p.muted', {}, 'Une version est gardée à l’ouverture du projet et chaque fois qu’un agent termine. N’en font pas partie : les places Studio (build/), les fichiers ignorés par ton .gitignore et les dossiers qui ont leur propre dépôt Git.'),
    button('Sauvegarder maintenant', 'check', async () => { const name = await promptBox('Sauvegarder', 'Nom de la version', 'Sauvegarde manuelle'); if (name) { toast(await call('snapshot', p.id, name) ? 'Version sauvegardée' : 'Rien n’a changé depuis la dernière version'); load(); } }, '', { disabled: !S.tools.git }), out);
  load();
  return { update: (t, d) => { if (t === 'pane' && d.state === 'done') setTimeout(load, 1500); } };
}
