import { h, fill, icon, button, call, toast, modal, confirmBox, promptBox, menu, cube, ago, fileUrl, face } from './util.js';
import * as agentsUI from './agents.js';
import { mountAssets, mountAtelier, mountLibrary } from './assets.js';
import { mountGame, mountMap, mountNotes, mountTeam, mountHistory } from './game.js';
import { thumbnail } from './viewer.js';
import { MODELS } from './models.js';
import { NEWS } from './news.js';
import { mountGuide } from './guide.js';

export const S = { projects: [], presets: [], accounts: [], settings: {}, tools: {}, roles: {}, jobs: {}, open: [], current: null, section: 'agents', panel: null, holders: {}, reviews: {}, update: { state: 'aucune' }, profile: { user: null, invitations: [] } };
const SECTIONS = { agents: ['Agents', 'agents'], atelier: ['Atelier', 'atelier'], assets: ['Assets', 'assets'], jeu: ['Mon jeu', 'jeu'], carte: ['Carte', 'carte'] };
const PANELS = { biblio: ['Bibliothèque', 'biblio', mountLibrary], notes: ['Notes', 'notes', mountNotes], equipe: ['Équipe', 'equipe', mountTeam], historique: ['Historique', 'historique', mountHistory] };
const MOUNT = { agents: agentsUI.mount, atelier: mountAtelier, assets: mountAssets, jeu: mountGame, carte: mountMap };
export const MODES = { '': 'Mes réglages habituels', manual: 'Demander à chaque fois', acceptEdits: 'Modifier les fichiers sans demander', auto: 'Automatique (l’IA juge)', plan: 'Plan d’abord', bypassPermissions: 'Ne rien demander (risqué)' };
export { MODELS };
export const BY_ROLE = 'role'; // in a list of models: each role keeps the one set for it
export const modelOf = (role) => (S.roles[role]?.visual ? S.settings.visualModel : S.settings.model);
/** A list of the Claude accounts, once there are several. */
export const accountSelect = (value, onchange, props = {}) => { const el = select({ '': 'Compte principal', ...Object.fromEntries(S.accounts.map((a) => [a.id, a.name])) }, value ?? S.settings.account, onchange, props.label ?? 'Compte Claude'); el.hidden = !S.accounts.length || !!props.hidden; return el; };
export const maker = (model) => (model === 'chatgpt' ? 'ChatGPT' : 'Claude');
const THEMES = { auto: 'Comme Windows', clair: 'Clair', sombre: 'Sombre' };
const brand = (cls = '') => h('span.brand', { class: cls }, 'BWO Vibe', h('i', {}, '.'));
export const select = (options, value, onchange, label) => h('select', { onchange: (e) => onchange(e.target.value), 'aria-label': label }, Object.entries(options).map(([k, v]) => h('option', { value: k, selected: k === value }, v)));

let view = null, panelView = null; // what is mounted: { update?(type, payload), destroy?() }
const $app = document.getElementById('app');
const topbar = h('header.topbar'), main = h('main'), aside = h('aside.panel', { hidden: true });
$app.append(topbar, main, aside);
const project = () => S.projects.find((p) => p.id === S.current);

/** The download of an update, redrawn alone: the tabs next to it stay in place. */
const loading = h('div.loading', { role: 'status' });
function drawLoading() {
  const { state, version, percent } = S.update;
  loading.hidden = state !== 'telechargement';
  if (!loading.hidden) fill(loading, h('small', {}, `Mise à jour ${version} : ${percent} %`), h('progress', { max: 100, value: percent, 'aria-label': 'Téléchargement de la mise à jour' }));
}

let installSoon = false; // asked for during the download
function installUpdate() {
  if (S.update.state === 'prete') return call('installUpdate');
  installSoon = true;
  drawTopbar();
}
function onUpdate(u) {
  S.update = u;
  const asked = installSoon && u.state !== 'telechargement';
  if (asked) installSoon = false;
  drawLoading(); drawTopbar();
  if (asked && u.state === 'prete') return installUpdate();
  if (asked) toast('Le téléchargement a échoué. BWO Vibe réessaie dans quelques minutes.', true);
}

let topKey = '';
function drawTopbar() {
  // Rebuilt only when needed: a tab replaced under the mouse misses its click.
  const key = JSON.stringify([S.profile.user, S.current, S.panel, S.update.state, installSoon, S.open.map((id) => { const panes = agentsUI.panesOf(id); return [id, S.projects.find((x) => x.id === id).name, panes.some((x) => x.state === 'working'), panes.filter((x) => x.state === 'waiting').length + (S.reviews[id] ?? 0)]; })]);
  if (key === topKey) return;
  topKey = key;
  const tabs = S.open.map((id) => {
    const p = S.projects.find((x) => x.id === id);
    const panes = agentsUI.panesOf(id);
    const waiting = panes.filter((x) => x.state === 'waiting').length + (S.reviews[id] ?? 0);
    return h('div.tab', { class: id === S.current ? 'on' : '' },
      h('button', { onclick: () => go(id) }, cube(id, 22), h('span', {}, p.name), panes.some((x) => x.state === 'working') && h('i.pulse', { title: 'Un agent travaille' }), waiting > 0 && h('b.count', { title: 'En attente de toi' }, String(waiting))),
      button('', 'x', () => shut(id), 'ghost tiny', { title: `Fermer ${p.name}` }));
  });
  const { user } = S.profile;
  fill(topbar, 
    user && h('div.tabs', {}, h('div.tab', { class: S.current ? '' : 'on' }, h('button', { onclick: () => go(null) }, icon('home'), h('span', {}, 'Accueil'))), tabs, button('', 'plus', newProject, 'ghost', { title: 'Nouveau projet' })),
    h('div.drag'), loading,
    S.update.state !== 'aucune' && button(installSoon ? 'Bientôt installée' : 'Mettre à jour', 'upload', installUpdate, 'primary', { disabled: installSoon, title: installSoon ? 'L’app redémarre dès la fin du téléchargement' : `Installer la version ${S.update.version} et redémarrer` }),
    user && h('button.search', { onclick: palette }, icon('search'), h('span', {}, 'Aller à…'), h('kbd', {}, 'Ctrl K')),
    user && S.current && h('div.row.tight', {}, Object.entries(PANELS).map(([k, [label, ic]]) => button(label, ic, () => togglePanel(k), `ghost ${S.panel === k ? 'on' : ''}`.trim(), { title: label }))),
    user && button('', 'reglages', settings, 'ghost', { title: 'Réglages' }),
  );
}

export function draw() {
  view?.destroy?.(); view = null;
  drawTopbar();
  const p = S.profile.user && project();
  if (!p) { aside.hidden = true; panelView?.destroy?.(); panelView = null; S.panel = null; view = S.profile.user ? home() : welcome(); return; }
  const body = h('div.body');
  fill(main, h('div.head', {},
    h('div.head-left', { id: 'head-left' }),
    h('nav.sections', {}, Object.entries(SECTIONS).map(([k, [label, ic]]) => h('button', { class: S.section === k ? 'on' : '', 'aria-current': S.section === k ? 'page' : null, onclick: () => go(p.id, k) }, icon(ic), h('span', {}, label), k === 'assets' && S.reviews[p.id] > 0 && h('b.count', {}, String(S.reviews[p.id]))))),
    h('div.head-right', { id: 'head-right' }, agentsUI.headActions(p))), body);
  view = MOUNT[S.section](body, p) ?? {};
}

export function go(id, section = S.section) {
  if (id && !S.open.includes(id)) return openProject(id, section);
  if (id !== S.current) closePanel();
  S.current = id; S.section = section;
  draw();
}

/** Opens a project's tab, without going to it. */
async function join(id) {
  const { panes, holder } = await call('openProject', id);
  if (!S.projects.some((p) => p.id === id)) S.projects = await call('projects'); // just made from a phone
  if (S.open.includes(id)) return; // opened here and from a phone at once
  S.holders[id] = holder;
  agentsUI.load(id, panes);
  S.open.push(id);
  countReviews(id);
  drawTopbar();
}
async function openProject(id, section = 'agents') {
  await join(id);
  go(id, section);
}

async function shut(id) {
  const busy = agentsUI.panesOf(id).filter((p) => p.live).length;
  if (busy && !await confirmBox('Fermer ce projet ?', `${busy} agent(s) ou terminal(aux) vont s’arrêter. Les conversations pourront être reprises.`, 'Fermer')) return;
  await call('closeProject', id);
  agentsUI.unload(id);
  S.open = S.open.filter((x) => x !== id);
  if (S.current === id) { S.current = S.open.at(-1) ?? null; closePanel(); }
  draw();
}

function closePanel() { S.panel = null; aside.hidden = true; panelView?.destroy?.(); panelView = null; }
function togglePanel(k) {
  const same = S.panel === k;
  closePanel();
  if (!same) {
    S.panel = k; aside.hidden = false;
    const body = h('div.panel-body');
    fill(aside, h('div.row.between', {}, h('h2', {}, PANELS[k][0]), button('', 'x', () => togglePanel(k), 'ghost', { title: 'Fermer le panneau' })), body);
    panelView = PANELS[k][2](body, project()) ?? {};
  }
  drawTopbar();
}

async function countReviews(id) {
  const n = (await window.bwo.call('assets', id).catch(() => [])).filter((a) => a.status === 'review').length;
  if (S.reviews[id] === n) return;
  S.reviews[id] = n;
  drawTopbar();
  const nav = main.querySelector('.sections button:nth-child(3)');
  if (nav && S.current === id) { nav.querySelector('.count')?.remove(); if (n) nav.append(h('b.count', {}, String(n))); }
}

// --- Account --------------------------------------------------------------------------------------
/** Before anything else: the account, made with Discord. */
function welcome() {
  const state = h('p.muted', { role: 'status' });
  const go1 = button('Continuer avec Discord', 'link', async () => { await call('connect'); state.textContent = 'Accepte dans ton navigateur, puis reviens ici. Rien ne s’ouvre, ou tu as annulé ? Clique à nouveau.'; }, 'primary big');
  fill(main, h('div.empty', {}, brand('big'), h('h2', {}, 'Connecte-toi avec Discord'),
    h('p', {}, 'Ton compte BWO Vibe se crée tout seul, avec ton pseudo et ta photo Discord. Il sert à faire des jeux avec tes amis.'),
    go1, state, h('p', {}, h('small', {}, 'Discord te demandera aussi l’autorisation d’ajouter ton compte à des serveurs, pour une prochaine fonction. BWO Vibe ne voit ni ton e-mail, ni tes messages, ni ton mot de passe.'))));
  return {};
}
let newsShown = false;
async function start() {
  Object.assign(S, await call('init'));
  drawLoading();
  draw();
  if (S.newsAfter === undefined || newsShown || !S.profile.user) return;
  newsShown = true;
  news(NEWS.slice(0, Math.max(1, NEWS.findIndex((n) => n.version === S.newsAfter))));
}
function onProfile(d) {
  const { user, invitations } = S.profile;
  S.profile = d;
  if (user?.id !== d.user?.id) { document.querySelectorAll('dialog').forEach((x) => x.remove()); return start(); }
  if (S.current || JSON.stringify([user, invitations]) === JSON.stringify([d.user, d.invitations])) return;
  draw();
}
/** An invitation: a new project follows it, or one that exists, from its Team panel. */
const invitation = (i) => h('div.row.between', {}, h('div.who', {}, face(i, 32), h('div', {}, h('strong', {}, i.joined ? `Tu fais partie de l’équipe de « ${i.name} »` : `${i.from} t’invite à faire « ${i.name} »`), h('small.muted', {}, ' Un projet est créé ici pour le suivre. Tu as déjà le jeu ? Rejoins-le depuis le panneau Équipe de ton projet.'))),
  h('div.row', {}, button('Refuser', 'x', () => call('refuseInvitation', i.id), 'ghost'), button('Accepter', 'check', async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try {
      const p = await call('createProject', i.name);
      await openProject(p.id);
      await call('joinTeam', p.id, i.id);
      if (S.panel !== 'equipe') togglePanel('equipe');
    } finally { b.disabled = false; }
  }, 'primary')));

/** In the settings. */
const account = (close) => h('div', {}, h('h3', {}, 'Compte'), h('div.accounts', {}, h('div.who', {}, face(S.profile.user, 40), h('div', {}, h('strong', {}, S.profile.user.name), h('small', {}, `@${S.profile.user.handle}`))),
  h('div.row', {}, button('Se déconnecter', null, async () => { if (await confirmBox('Se déconnecter ?', 'Les projets ouverts se ferment. Tes jeux, tes agents et tes équipes restent là pour ta prochaine connexion.', 'Se déconnecter', false)) { await call('disconnect'); close(); } }),
    button('Supprimer mon compte', 'trash', async () => { if (await confirmBox('Supprimer ton compte ?', 'Ton pseudo, ta photo et l’accès à Discord sont effacés du serveur, et tu quittes toutes tes équipes : celles que tu partages s’arrêtent pour tout le monde. Tes jeux restent sur ton PC.', 'Supprimer')) { await call('eraseAccount'); close(); } }, 'ghost'))));

// --- Home ---------------------------------------------------------------------------------------
let guided = false; // the guide was skipped or is over
function home() {
  if (!S.projects.length && !guided && !S.profile.invitations.length) return mountGuide(main, { brand, addProject, skip: () => { guided = true; draw(); }, start: async (name, text) => {
    const p = await call('createProject', name);
    S.projects = await call('projects');
    await openProject(p.id);
    if (text) agentsUI.add(p.id, { role: 'general', prompt: text });
  } });
  const models = [S.settings.model, S.settings.visualModel]; // each maker's tool is asked for only when it is needed
  const missing = [
    !S.tools.claude && models.some((m) => m !== 'chatgpt') && ['Claude Code', 'Pour les agents Claude : code et 3D.', 'claude'], !S.tools.codex && models.includes('chatgpt') && ['Codex', 'Pour les agents ChatGPT : images, interfaces et charte graphique.', 'codex'], !S.tools.studio && ['Roblox Studio', 'Pour tester et publier tes jeux.', 'studio'],
    !S.tools.rojo && ['Rojo', 'Envoie le code dans Studio.', 'rojo'], !S.tools.blender && ['Blender', 'Pour les modèles 3D et les rendus.', 'blender'], !S.tools.git && ['Git', 'Pour revenir en arrière.', 'git'],
  ].filter(Boolean);
  const web = (label, key) => h('button.link', { onclick: () => call('link', key) }, label);
  fill(main, h('div.home', {},
    h('div.row.between', {}, brand('big'), h('div.row.links', {}, web('Documentation', 'doc'), h('button.link', { onclick: () => news(NEWS) }, 'Nouveautés'), web('buildwithorigin.fr', 'site'), h('button.link.who', { onclick: settings, title: 'Ton compte' }, face(S.profile.user), S.profile.user.name))),
    S.profile.invitations.length > 0 && h('section.notice', {}, S.profile.invitations.map(invitation)),
    h('div.row.between', {}, h('h2', {}, 'Projets'), h('div.row', {}, button('Ouvrir un dossier', 'folder', addProject), button('Nouveau projet', 'plus', newProject, 'primary'))),
    missing.length > 0 && h('section.notice', {}, h('h2', {}, 'Il manque des outils'), missing.map(([n, why, key]) => h('div.row.between', {}, h('div', {}, h('strong', {}, n), h('span.muted', {}, ` ${why}`)), button('Installer', 'upload', async (e) => { const b = e.currentTarget; b.disabled = true; try { S.tools = await call('installTool', key); draw(); } finally { b.disabled = false; } }))), button('Vérifier à nouveau', 'redo', async () => { S.tools = await call('detectTools'); draw(); })),
    S.tools.rojo && !S.tools.rojoPlugin && h('section.notice', {}, h('div.row.between', {}, h('div', {}, h('strong', {}, 'Plugin Rojo absent de Studio'), h('span.muted', {}, ' Il reçoit le code dans Studio.')), button('Installer le plugin', 'plus', async () => { S.tools = await call('installRojoPlugin'); toast('Plugin installé. Redémarre Roblox Studio.'); draw(); }))),
    S.projects.length ? h('div.projects', {}, S.projects.map((p) => h('div.project', { class: p.missing ? 'missing' : '' },
      h('button.project-main', { onclick: () => (p.missing ? toast('Ce dossier a été déplacé ou supprimé.', true) : go(p.id, 'agents')) }, cube(p.id, 52), h('div', {}, h('strong', {}, p.name), h('small', { title: p.dir }, p.missing ? 'Dossier introuvable' : p.dir))),
      button('', 'dots', (e) => menu(e.currentTarget, [
        ['Renommer', 'notes', async () => { const n = await promptBox('Renommer le projet', 'Nouveau nom', p.name); if (n) { await call('renameProject', p.id, n); await refresh(); } }],
        ['Ouvrir le dossier', 'folder', () => call('revealProject', p.id)], null,
        ['Retirer de la liste', 'x', async () => { if (await confirmBox('Retirer ce projet ?', 'Il disparaît de BWO Vibe. Le dossier et tous ses fichiers restent sur ton disque.', 'Retirer')) { if (S.open.includes(p.id)) { agentsUI.unload(p.id); S.open = S.open.filter((x) => x !== p.id); } await call('forgetProject', p.id); await refresh(); } }],
      ]), 'ghost', { title: `Actions pour ${p.name}` }))))
      : h('div.empty', {}, cube('bwo', 96), h('h2', {}, 'Aucun projet pour l’instant'), h('p.muted', {}, 'Crée un jeu à partir du modèle, ou ouvre le dossier d’un jeu existant.'))));
  return {};
}
const news = (list) => modal((close) => [h('h2', {}, 'Nouveautés'), h('div.news', {}, list.map((n) => h('section', {}, h('h3', {}, `Version ${n.version}`), h('ul', {}, n.items.map((t) => h('li', {}, t)))))), h('div.row.end', {}, button('Compris', null, () => close(), 'primary'))]);
async function refresh() { S.projects = await call('projects'); draw(); }

export { settings };
async function newProject() {
  const name = await promptBox('Nouveau projet', 'Nom du jeu', '', 'Créer');
  if (!name) return;
  const p = await call('createProject', name);
  S.projects = await call('projects');
  go(p.id, 'agents');
}
async function addProject() {
  const p = await call('addProject');
  if (!p) return;
  S.projects = await call('projects');
  go(p.id, 'agents');
}

// --- Settings & palette -------------------------------------------------------------------------
/** Choices made for one launch give way to new settings. */
function resetChoices() { agentsUI.resetChoices(); for (const m of Object.values(S.atelier ?? {})) { m.models = {}; m.mode = m.account = undefined; } }

let reloadAccounts; // of the settings dialog opened last
/** The Claude accounts in the settings. Adding and removing one is immediate; s.account waits for « Enregistrer ». */
function accounts(s) {
  const rows = h('div.accounts', {}, h('small', {}, 'Vérification des comptes…')), pick = h('label'), relay = h('label');
  const load = async () => {
    const list = await call('accounts');
    fill(pick, S.accounts.length > 0 && 'Compte des nouveaux agents Claude', accountSelect(s.account, (v) => { s.account = v; }));
    fill(relay, S.accounts.length > 0 && ['Quand un compte atteint sa limite', select({ non: 'Me prévenir', oui: 'Passer la suite à un autre compte' }, s.autoRelay ? 'oui' : 'non', (v) => { s.autoRelay = v === 'oui'; })]);
    fill(rows, ...list.map((a) => {
      const twin = a.email && a.id && list.find((b) => b !== a && b.email === a.email && b.org === a.org);
      return h('div.row.between', {}, h('div', {}, h('strong', {}, a.name), twin ? h('small.bad', {}, `Même compte que « ${twin.name} » (${a.email}) : reconnecte-toi avec l’autre`)
        : h('small', {}, a.connected ? [a.email, a.plan].filter(Boolean).join(' · ') || 'Connecté' : a.connected === null ? 'État inconnu' : 'Pas encore connecté')),
      h('div.row', {}, (!a.connected || twin) && button('Se connecter', 'link', () => connect(a.id)), a.id && button('', 'trash', () => remove(a), 'ghost tiny', { title: `Supprimer ${a.name}` })));
    }), button('Ajouter un compte', 'plus', async () => {
      const name = await promptBox('Ajouter un compte Claude', 'Nom du compte', '', 'Continuer');
      if (!name) return;
      const added = await call('addAccount', name);
      S.accounts = added.accounts; draw();
      connect(added.id);
    }));
    return rows;
  };
  const connect = async (id) => {
    fill(rows, h('small', {}, 'Une fenêtre s’ouvre avec la connexion de Claude, puis ton navigateur. Vérifie que c’est le bon compte Claude avant d’accepter : le navigateur garde souvent le premier.'));
    try { await call('signIn', id); } finally {
      const shown = await reloadAccounts(), bad = shown.querySelector('.bad');
      if (bad && !shown.isConnected) toast(bad.textContent, true); // the dialog was closed meanwhile
    }
  };
  const remove = async (a) => {
    if (!await confirmBox(`Supprimer le compte ${a.name} ?`, `${a.agents ? `Ses ${a.agents} agent(s) sont fermés et leurs conversations ne reprendront plus. ` : ''}L’application se déconnecte de ce compte. Ton abonnement ne change pas.`, 'Supprimer')) return;
    try {
      Object.assign(S, await call('removeAccount', a.id));
      if (s.account === a.id) s.account = '';
      resetChoices(); draw();
    } finally { load(); }
  };
  reloadAccounts = load;
  load();
  return h('div', {}, h('h3', {}, 'Comptes Claude'), rows, pick, relay);
}

let reloadPhone; // of the settings dialog opened last
/** Letting a phone in: immediate, like the accounts. */
function phone() {
  const box = h('div.accounts');
  let shown = false; // the code is a key: seen only when asked for
  const show = (p) => {
    const state = { arret: '', connexion: 'Connexion au relais…', pret: p.count ? `${p.count} téléphone${p.count > 1 ? 's' : ''} connecté${p.count > 1 ? 's' : ''}` : shown ? 'Prêt : scanne le code avec ton téléphone' : 'Activé, aucun téléphone connecté' }[p.state];
    fill(box, !p.qr ? [h('small', {}, 'Lance des agents et réponds-leur depuis ton téléphone, où que tu sois. Ce PC doit rester allumé, avec BWO Vibe ouvert.'), button('Activer', 'link', () => set(true))] : [
      shown && h('img.qr', { src: `data:image/svg+xml,${encodeURIComponent(p.qr)}`, alt: 'QR code à scanner avec ton téléphone' }), h('strong', {}, state),
      h('small', {}, 'Qui a ce code commande tes agents, donc ton PC : ne le montre à personne. Tant que l’accès est activé, le PC ne se met pas en veille.'),
      h('div.row', {}, button(shown ? 'Cacher le code' : 'Afficher le code', 'link', () => { shown = !shown; show(p); }), button('Désactiver', 'x', () => set(false)), button('Nouveau code', 'redo', async () => { if (await confirmBox('Créer un nouveau code ?', 'Les téléphones déjà reliés perdent l’accès : il faudra scanner le nouveau code.', 'Nouveau code')) set(true); }))]);
  };
  const set = async (on) => { const p = await call('setPhone', on); shown = on; show(p); };
  reloadPhone = async () => { if (box.isConnected) show(await call('phone')); };
  call('phone').then(show);
  return h('div', {}, h('h3', {}, 'Téléphone'), box);
}

function settings() {
  return modal((close) => {
    const s = { ...S.settings };
    const dir = h('output.path', {}, s.projectsDir);
    const tool = (name, v, link) => h('div.row.between', {}, h('span', {}, name), v ? h('small.path', { title: String(v) }, v === true ? 'Installé' : v) : link ? button('Installer', 'link', () => call('link', link)) : h('small.bad', {}, 'Introuvable'));
    return [h('h2', {}, 'Réglages'),
      h('label', {}, 'Dossier des nouveaux projets', h('div.row', {}, dir, button('Changer', 'folder', async () => { const d = await call('pickFolder'); if (d) dir.textContent = s.projectsDir = d; }))),
      account(close), // not first: the dialog opens on its first button
      h('label', {}, 'Modèle pour le code, la 3D et les effets', select(MODELS, s.model, (v) => { s.model = v; })),
      h('label', {}, 'Modèle pour les images, les interfaces et la charte', select(MODELS, s.visualModel, (v) => { s.visualModel = v; })),
      accounts(s),
      phone(),
      h('label', {}, 'Permissions des nouveaux agents', select(MODES, s.mode, (v) => { s.mode = v; })),
      h('label', {}, 'Thème', select(THEMES, s.theme, (v) => { s.theme = v; }, 'Thème')),
      h('label', {}, 'Taille du texte des terminaux', h('input', { type: 'number', min: '9', max: '24', value: String(s.fontSize), oninput: (e) => { s.fontSize = +e.target.value; } })),
      h('h3', {}, 'Outils détectés'), tool('Claude Code', S.tools.claude), tool('Codex (ChatGPT)', S.tools.codex, 'codex'), tool('Rojo', S.tools.rojo), tool('Plugin Rojo', S.tools.rojoPlugin), tool('Roblox Studio', S.tools.studio), tool('Blender', S.tools.blender), tool('Git', S.tools.git),
      h('h3', {}, 'Version'), h('div.row.between', {}, h('span', {}, `BWO Vibe ${S.version}`), button('Chercher une mise à jour', 'redo', async () => {
        const u = await call('checkUpdate');
        toast({ aucune: 'Tu as déjà la dernière version.', telechargement: `La version ${u.version} se télécharge : clique sur « Mettre à jour » en haut.`, prete: `La version ${u.version} est prête : clique sur « Mettre à jour » en haut.` }[u.state]);
      })),
      h('div.row.end', {}, h('div.row', {}, button('Annuler', null, () => close()), button('Enregistrer', null, async () => { S.settings = await call('saveSettings', s); agentsUI.applyFont(); resetChoices(); close(); draw(); }, 'primary')))];
  });
}

function palette() {
  if (document.querySelector('dialog.palette')) return;
  const p = project();
  const actions = [
    ...S.projects.filter((x) => !x.missing).map((x) => [`Projet : ${x.name}`, 'folder', () => go(x.id, 'agents')]),
    ...(p ? Object.entries(SECTIONS).map(([k, [l, ic]]) => [l, ic, () => go(p.id, k)]) : []),
    ...(p ? Object.entries(PANELS).map(([k, [l, ic]]) => [`Panneau ${l}`, ic, () => S.panel !== k && togglePanel(k)]) : []),
    ...(p ? Object.entries(S.jobs).map(([k, j]) => [`Créer : ${j.label}`, k, () => { S.tool = k; go(p.id, 'atelier'); }]) : []),
    ...(p ? Object.entries(S.roles).map(([k, r]) => [`Ajouter un agent ${r.label}`, 'plus', () => agentsUI.add(p.id, { role: k })]) : []),
    ['Accueil', 'home', () => go(null)], ['Nouveau projet', 'plus', newProject], ['Ouvrir un dossier', 'folder', addProject], ['Réglages', 'reglages', settings], ['Documentation', 'notes', () => call('link', 'doc')],
  ];
  modal((close) => {
    const list = h('div.results', { role: 'listbox' });
    let hits = [], at = 0;
    const flat = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const paint = () => { fill(list, ...hits.map((a, i) => h('button', { role: 'option', class: i === at ? 'on' : '', 'aria-selected': String(i === at), onclick: () => { close(); a[2](); } }, icon(a[1]), a[0]))); list.children[at]?.scrollIntoView({ block: 'nearest' }); };
    const filter = (q) => { hits = actions.filter((a) => flat(q).split(/\s+/).every((w) => flat(a[0]).includes(w))); at = 0; paint(); };
    filter('');
    return [h('input', { type: 'text', placeholder: 'Chercher une action, un projet, une page…', 'aria-label': 'Chercher une action', autofocus: true, oninput: (e) => filter(e.target.value), onkeydown: (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % (hits.length || 1); paint(); }
      if (e.key === 'Enter' && hits[at]) { e.preventDefault(); const a = hits[at]; close(); a[2](); }
    } }), list];
  }, 'palette');
}
addEventListener('keydown', (e) => { if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); e.stopPropagation(); palette(); } }, true);

// --- Events from the main process ----------------------------------------------------------------
window.bwo.on((type, d) => {
  if (type === 'data') return agentsUI.onData(d);
  if (type === 'theme') { document.documentElement.dataset.theme = d; return; }
  if (type === 'toast') return toast(d.text, d.bad);
  if (type === 'goto') return S.open.includes(d.projectId) && go(d.projectId, d.section);
  if (type === 'pane') { if (S.open.includes(d.projectId)) { agentsUI.onPane(d); drawTopbar(); } }
  if (type === 'paneGone') { agentsUI.onGone(d); drawTopbar(); }
  if (type === 'holder') S.holders[d.projectId] = d.holder;
  if (type === 'draw') return thumbnail(fileUrl(d.from, d.asset, Date.now()), d.kind).then((data) => window.bwo.call('drawn', d.id, data));
  if (type === 'projects') return call('projects').then((l) => { S.projects = l; if (!S.current) draw(); });
  if (type === 'profile') return onProfile(d);
  if (type === 'phone') return reloadPhone?.();
  if (type === 'opened') return S.open.includes(d.projectId) || join(d.projectId);
  if (type === 'update') return onUpdate(d);
  if (type === 'tools') S.tools = d;
  if (type === 'files') countReviews(d.projectId);
  if (d.projectId === S.current) { view?.update?.(type, d); panelView?.update?.(type, d); }
});

await start();
