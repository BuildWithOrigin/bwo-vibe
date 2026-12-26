import { h, fill, icon, button, call, toast, confirmBox, fileUrl, ago } from './util.js';
import { S, MODES, MODELS, modelOf, accountSelect, select, draw, go } from './app.js';
import { viewer, thumbnail } from './viewer.js';
import * as agentsUI from './agents.js';

const KIND = { miniature: 'Miniatures', icone: 'Icônes', image: 'Images', modele: 'Modèles 3D', vfx: 'Effets VFX', interface: 'Interfaces', charte: 'Charte graphique', animation: 'Animations', son: 'Sons', video: 'Vidéos' };
const STATUS = { draft: 'Brouillon', review: 'À valider', validated: 'Validé', refused: 'À refaire' };
const DEVICES = { Ordinateur: [1280, 720], Téléphone: [844, 390], Tablette: [1180, 820] };
const url = (id, a) => fileUrl(id, a.path, a.mtime);

/** Small picture used in the grids. */
function picture(id, a) {
  if (['miniature', 'icone', 'image'].includes(a.kind)) return h('img', { src: url(id, a), alt: '', loading: 'lazy' });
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

function bigPreview(id, a) {
  const box = h('div.preview');
  let live;
  if (['miniature', 'icone', 'image'].includes(a.kind)) box.append(h('img', { src: url(id, a), alt: a.name }));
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
    live = { destroy: () => ro.disconnect() };
    box.append(stage, h('div.stage-bar', {}, select(Object.fromEntries(Object.keys(DEVICES).map((k) => [k, `${k} ${DEVICES[k].join(' × ')}`])), 'Ordinateur', (v) => { size = DEVICES[v]; fit(); }, 'Appareil')));
  } else live = viewer(box, url(id, a), a.kind);
  return { el: box, destroy: () => live?.destroy() };
}

export function mountAssets(body, p) {
  let list = [], detail = null, dead = false, shared = null; // shared: the files friends can get, null when alone on the project
  const f = S.filters ??= {};
  const mine = f[p.id] ??= { kind: 'tout', review: false, open: null, q: '' };
  const remarks = (S.remarks ??= {})[p.id] ??= {}; // being typed, by asset
  const left = document.getElementById('head-left');

  const load = async () => { const l = await call('assets', p.id); if (dead) return; const same = JSON.stringify(l) === JSON.stringify(list); list = l; if (!same || !body.childElementCount) paint(); };
  const loadTeam = async () => { const t = await call('team', p.id), now = t.shared ? t.files.map((x) => x.path) : null; if (dead || JSON.stringify(now) === JSON.stringify(shared)) return; shared = now; if (body.childElementCount) paint(true); };
  const canShare = (a) => shared && !['interface', 'charte'].includes(a.kind);
  const share = async (a) => { const on = !shared.includes(a.path); await call('chooseShared', p.id, 'files', a.path, on); toast(on ? 'Partagé : tes amis peuvent le récupérer' : 'Tes amis ne peuvent plus le récupérer'); };
  const openAsset = (a) => { mine.open = a?.path ?? null; if (a?.fresh) { call('seenAsset', p.id, a.path); a.fresh = false; } paint(true); };

  function paint(force) {
    const kinds = Object.keys(KIND).filter((k) => list.some((a) => a.kind === k));
    if (mine.kind !== 'tout' && !kinds.includes(mine.kind)) mine.kind = 'tout';
    fill(left, ...[['tout', 'Tout', 'assets'], ...kinds.map((k) => [k, KIND[k], k])].map(([k, l, ic]) => button(l, ic, () => { mine.kind = k; mine.open = null; paint(true); }, `ghost ${mine.kind === k ? 'on' : ''}`.trim(), { title: l })));
    left.querySelector('.on')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    const a = mine.open && list.find((x) => x.path === mine.open);
    if (a) return page(a, force);
    detail?.destroy(); detail = null; mine.open = null;
    const q = mine.q.toLowerCase();
    const waiting = list.filter((x) => x.status === 'review').length;
    if (!waiting) mine.review = false;
    const shown = list.filter((x) => (mine.kind === 'tout' || x.kind === mine.kind) && (!mine.review || x.status === 'review') && (x.path + (x.name ?? '')).toLowerCase().includes(q));
    const scroll = body.querySelector('.scroll')?.scrollTop ?? 0;
    const typing = document.activeElement?.type === 'search' && body.contains(document.activeElement) && [document.activeElement.selectionStart, document.activeElement.selectionEnd];
    const cards = h('div.cards', { class: mine.kind === 'miniature' ? 'wide' : '' });
    const search = h('input', { type: 'search', placeholder: 'Chercher', 'aria-label': 'Chercher un asset', value: mine.q, oninput: (e) => { mine.q = e.target.value; clearTimeout(search.t); search.t = setTimeout(paint, 200); } });
    const LIMIT = 300;
    cards.append(...shown.slice(0, LIMIT).map((x) => card(p.id, x, () => openAsset(x), canShare(x) && button('', shared.includes(x.path) ? 'check' : 'equipe', () => share(x), `attach shared ${shared.includes(x.path) ? 'on' : ''}`.trim(), { title: shared.includes(x.path) ? 'Ne plus partager' : 'Partager avec l’équipe' }))));
    fill(body, h('div.scroll', {}, h('div.row.between.tools', {}, h('span.muted', {}, `${shown.length} asset${shown.length > 1 ? 's' : ''}${shown.length > LIMIT ? `, les ${LIMIT} plus récents sont affichés` : ''}`),
      h('div.row', {}, search, waiting > 0 && button(`À valider (${waiting})`, 'check', () => { mine.review = !mine.review; paint(); }, mine.review ? 'primary' : ''), button('Importer', 'plus', async () => { const r = await call('importFiles', p.id); if (r.length) toast(`${r.length} fichier(s) ajouté(s)`); }), button('Créer', 'atelier', () => go(p.id, 'atelier'), 'primary'))),
    shown.length ? cards : h('div.empty', {}, icon('assets', 48), h('h2', {}, list.length ? 'Rien ne correspond' : 'Aucun asset pour l’instant'), h('p.muted', {}, list.length ? 'Change de filtre ou de recherche.' : 'Crée-en un dans l’Atelier, ou demande-le à un agent. Tout ce qui est fabriqué arrive ici.'))));
    body.querySelector('.scroll').scrollTop = scroll;
    if (typing) { search.focus(); search.setSelectionRange(...typing); }
  }

  function page(a, force) {
    const key = JSON.stringify(a);
    if (detail?.key === key && !force) return;
    detail?.destroy();
    const pv = bigPreview(p.id, a);
    detail = { key, destroy: pv.destroy };
    const group = a.requestId ? list.filter((x) => x.requestId === a.requestId) : [a];
    const remark = h('textarea', { rows: 3, placeholder: 'Ce qu’il faut changer (facultatif)', 'aria-label': 'Remarque', oninput: (e) => { remarks[a.path] = e.target.value; } }, remarks[a.path] ?? '');
    const answer = async (all, yes) => { const left = await call('verdict', p.id, (all ? group.filter((x) => x.status === 'review') : [a]).map((x) => x.path), yes, remark.value.trim()); remark.value = ''; delete remarks[a.path]; toast(left ? `Noté. L’agent aura ta réponse quand tu auras jugé les ${left} autre(s) variante(s).` : yes ? 'Validé' : 'Renvoyé à l’agent'); };
    const pending = group.filter((x) => x.status === 'review').length;
    const image = /\.(png|jpe?g)$/i.test(a.path);
    fill(body, h('div.asset', {}, h('div.asset-view', {}, h('div.row', {}, button('Assets', 'x', () => openAsset(null), 'ghost'), h('h2', {}, a.name || a.path)), pv.el),
      h('aside', {},
        a.status === 'review' ? h('section.request', {}, h('small', {}, `${a.agent ?? 'Un agent'} attend ton avis`), h('p', {}, a.question || 'Est-ce que ça te va ?'), remark,
          h('div.row', {}, button('Accepter', 'check', () => answer(false, true), 'primary'), button('À refaire', 'redo', () => answer(false, false))),
          pending > 1 && h('div', {}, h('div.thumbs', { class: `k-${a.kind}` }, group.map((g) => h('button', { class: g.path === a.path ? 'on' : '', title: `${g.name} — ${STATUS[g.status]}`, onclick: () => openAsset(g) }, picture(p.id, g)))), button(`Tout accepter (${pending})`, 'check', () => answer(true, true)))) :
          h('section', {}, h('p', {}, h('b.tag.inline', { class: a.status }, STATUS[a.status])), a.remark && h('p.muted', {}, `Ta remarque : ${a.remark}`),
            a.status !== 'validated' && button('Valider', 'check', () => call('verdict', p.id, [a.path], true), 'primary'),
            a.agentId && a.status !== 'refused' && h('details', {}, h('summary', {}, 'Demander une modification'), remark, button('Envoyer à l’agent', 'redo', async () => { if (!remark.value.trim()) return toast('Écris ce qu’il faut changer.', true); await answer(false, false); }))),
        h('section.actions', {}, image && !a.robloxId && button('Publier sur Roblox', 'upload', async (e) => {
          if (!await confirmBox('Publier cette image sur Roblox ?', 'Elle est envoyée à la modération et ajoutée aux créations du compte connecté dans Studio.', 'Publier', false)) return;
          const b = e.target.closest('button'); b.disabled = true;
          try { toast(`Publiée : ${await call('publishAsset', p.id, a.path)}`); } finally { b.disabled = false; }
        }, '', { disabled: a.status !== 'validated', title: a.status === 'validated' ? '' : 'Valide d’abord cette image' }),
        a.robloxId && button(a.robloxId, 'link', () => { call('copy', a.robloxId); toast('Identifiant copié'); }),
        ['modele', 'animation'].includes(a.kind) && button('Faire importer dans Studio', 'upload', () => agentsUI.add(p.id, { role: 'artiste3d', prompt: `Importe ${a.path} dans la place Roblox Studio de ce projet : charge d’abord la compétence rbx-import-asset avec get_roblox_skill, puis vérifie le résultat avec une capture.` })),
        a.kind === 'interface' && button('Faire coder l’interface', 'agents', () => agentsUI.add(p.id, { role: 'code', prompt: `Code en Luau l’interface de la maquette ${a.path}, à l’identique. Lis la maquette, ses images et, s’il existe, le fichier .md du même nom. Publie ses images avec publish_image (si une image n’est pas validée, demande à l’utilisateur de la valider dans l’onglet Assets ; ne la redessine pas), puis utilise UDim2 en échelle et vérifie le rendu sur téléphone.` })),
        canShare(a) && button(shared.includes(a.path) ? 'Ne plus partager avec l’équipe' : 'Partager avec l’équipe', 'equipe', () => share(a)),
        button('Exporter', 'link', async () => { if (await call('exportAsset', p.id, a.path)) toast('Fichier exporté'); }), button('Voir dans le dossier', 'folder', () => call('revealAsset', p.id, a.path)),
        button('Supprimer', 'trash', async () => { if (await confirmBox('Supprimer cet asset ?', `${a.path} part à la corbeille de Windows.${a.robloxId ? ' La copie sur Roblox reste en ligne.' : ''}`, 'Supprimer')) { await call('deleteAsset', p.id, a.path); openAsset(null); } }, 'danger')),
        h('section', {}, h('h3', {}, 'Provenance'), h('dl', {}, [['Par', a.agent ?? 'Trouvé dans le projet'], ['Quand', ago(a.createdAt ?? a.mtime)], ['Fichier', a.path], ['Note', a.note]].filter(([, v]) => v).map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])), a.prompt && h('details', {}, h('summary', {}, 'Demande d’origine'), h('p.muted', {}, a.prompt))),
        a.revisions.length > 1 && h('section', {}, h('h3', {}, 'Révisions'), a.revisions.map((r) => h('div.row.between.rev', {}, h('div.row', {}, h('div.rev-pic', { class: `k-${a.kind}` }, picture(p.id, { ...a, path: r.file, mtime: r.at })), h('small', {}, ago(r.at))), r.id === a.current ? h('b.tag.inline.validated', {}, 'Actuelle') : button('Restaurer', 'historique', () => call('restoreRevision', p.id, a.path, r.id))))))));
  }
  load(); loadTeam();
  return { update: (t) => { if (t === 'files') load(); if (t === 'team') loadTeam(); }, destroy: () => { dead = true; detail?.destroy(); } };
}

// --- Workshop --------------------------------------------------------------------------------------------
const PLACEHOLDER = { charte: 'Un jeu de dragons coloré et drôle, pour les 8-14 ans, dans un monde de volcans', miniature: 'Un chevalier minuscule face à un dragon géant au bord d’un volcan, titre « DRAGON RUSH »', icone: 'La tête du dragon, gueule ouverte, fond orange', image: 'Une texture de mousse stylisée qui se répète', modele: 'Un coffre au trésor low-poly en bois avec des ferrures dorées', animation: 'Le coffre s’ouvre avec un petit rebond', vfx: 'Une explosion de confettis avec un éclat blanc au centre', interface: 'Une boutique avec 6 objets, un onglet Robux et un bouton fermer', son: 'Un « ding » doux quand on ramasse une pièce' };

export function mountAtelier(body, p) {
  fill(document.getElementById('head-left'));
  const memo = S.atelier ??= {}, m = memo[p.id] ??= { text: {}, models: {}, refs: [], variants: 1 };
  S.tool ??= 'miniature';
  let list = [], dead = false;
  const results = h('div.scroll'), bar = h('form.composer');
  const load = async () => { list = await call('assets', p.id); if (!dead) paint(); };
  const jobsNow = () => agentsUI.panesOf(p.id).filter((x) => x.job?.kind === S.tool && x.live && ['idle', 'working', 'waiting', 'error', 'interrupted'].includes(x.state));
  const jobText = (j) => (j.state === 'waiting' ? 'Attend ta réponse dans son terminal' : j.activity || 'Démarre… ouvre son terminal s’il pose une question');
  let drawn = new Map(); // job id -> its line of text

  function paint() {
    const jobs = jobsNow();
    drawn = new Map(jobs.map((j) => [j.id, h('small', {}, jobText(j))]));
    const mine = list.filter((a) => a.kind === S.tool).slice(0, 120);
    fill(results, mine.length + jobs.length ? h('div.cards', { class: S.tool === 'miniature' ? 'wide' : '' },
      jobs.map((j) => h('button.card.job', { onclick: () => { agentsUI.showPane(p.id, j); go(p.id, 'agents'); } }, h('div.card-pic', {}, h('i.spin')), h('div.card-text', {}, h('strong', {}, j.job.description), drawn.get(j.id)))),
      mine.map((a) => card(p.id, a, () => { (S.filters ??= {})[p.id] = { kind: 'tout', review: false, q: '', open: a.path }; go(p.id, 'assets'); },
        button('', 'plus', () => { if (m.refs.includes(a.path)) return; m.refs.push(a.path); drawBar(); }, 'attach', { title: 'Utiliser comme référence' }))))
      : h('div.empty', {}, icon(S.tool, 48), h('h2', {}, S.jobs[S.tool].label), h('p.muted', {}, 'Décris ce que tu veux, en bas. Un agent s’en charge et te montre le résultat ici.')));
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
    const pane = await call('runJob', p.id, { kind: S.tool, description: m.text[S.tool] ?? '', variants: m.variants, refs: m.refs, model: m.models[S.tool], account: m.account, mode: m.mode });
    agentsUI.onPane(pane);
    m.text[S.tool] = ''; m.refs = [];
    drawBar(); paint();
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
  const paint = () => { const s = q.value.toLowerCase(); const hits = list.filter((a) => `${a.project} ${a.path}`.toLowerCase().includes(s)).slice(0, 120); fill(out, ...(hits.length ? hits.map((a) => card(a.projectId, { ...a, agent: a.project, fresh: false, status: 'validated' }, async () => { await call('copyFromLibrary', p.id, a.projectId, a.path); toast(`${a.name} ajouté au projet`); })) : [h('p.muted', {}, 'Rien à afficher. Les assets de tes autres projets apparaissent ici.')])); };
  el.append(h('p.muted', {}, 'Clique sur un asset pour le copier dans ce projet.'), q, out);
  call('library', p.id).then((l) => { list = l; paint(); });
  return {};
}
