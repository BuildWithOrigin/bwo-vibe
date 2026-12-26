// The phone's page: the projects of the PC, their agents, and one agent's terminal.
import { Terminal } from './xterm.mjs';
import { FitAddon } from './addon-fit.mjs';
import { h, fill, icon, button, toast, modal, confirmBox, promptBox, cube, STATES, people, follow } from './util.js';
import { Link, SECRET, roomOf } from './link.js';

const LINES = {
  sans: 'Ouvre BWO Vibe sur ton PC, puis Réglages, Téléphone, et scanne le code avec l’appareil photo.',
  connexion: 'Connexion à ton PC…',
  absent: 'Ton PC ne répond pas. Vérifie qu’il est allumé, que BWO Vibe est ouvert et que l’accès au téléphone est activé. Si tu as créé un nouveau code, scanne-le.',
  plein: 'Trop de téléphones sont connectés à ce PC.',
};
const ACTIONS = { sans: true, absent: true }; // lines that offer to paste a code
const S = { line: 'connexion', projects: [], roles: {}, pc: '' };
const $app = document.getElementById('app');
const dark = matchMedia('(prefers-color-scheme: dark)');
const theme = () => { document.documentElement.dataset.theme = dark.matches ? 'sombre' : 'clair'; };
theme(); dark.addEventListener('change', theme);

const IPHONE = 'standalone' in navigator, INSTALLED = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

// --- The code scanned on the PC --------------------------------------------------------------------
let secret = null;
function readCode() {
  const code = location.hash.slice(1), kept = (k) => { try { return localStorage.getItem(k); } catch { return null; } }; // private browsing: nothing is kept
  secret ??= kept('code');
  if (!SECRET.test(code)) return;
  if (!INSTALLED || !secret || kept('icone') !== code) keepCode(code); // an icon on the home screen gives its first code again at each start
  if (INSTALLED) try { localStorage.setItem('icone', code); } catch { /* same */ }
  history.replaceState(history.state, '', '/'); // not left in the address bar or the history
}
function keepCode(code) {
  secret = code;
  try { localStorage.setItem('code', code); } catch { /* kept until the page closes */ }
}
/** For the icon on an iPhone's home screen, which shares nothing with Safari. */
async function pasteCode() {
  const code = /(?:^|#)([\w-]{43})$/.exec((await promptBox('Coller le code', 'Le lien ou le code copié', '', 'Se connecter') ?? '').trim())?.[1];
  if (!code) return;
  keepCode(code); disconnect(); tries = 0; setLine('connexion'); connect();
}
addEventListener('hashchange', () => { if (!SECRET.test(location.hash.slice(1))) return; readCode(); disconnect(); connect(); });

// --- Connection ------------------------------------------------------------------------------------
let ws = null, link = null, tries = 0, retry, calls = new Map(), lastCall = 0;
function setLine(line) { if (S.line !== line) { S.line = line; draw(); } }

async function connect() {
  clearTimeout(retry);
  if (!secret) return setLine('sans');
  if (ws || document.hidden) return;
  const mine = ws = { close() {} }; // holds the place while the room is worked out
  const room = await roomOf(secret);
  if (ws !== mine) return;
  const socket = ws = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/r/${room}?side=phone`);
  socket.binaryType = 'arraybuffer';
  const l = link = new Link(secret, 'phone', (bytes) => { if (socket.readyState === WebSocket.OPEN) socket.send(bytes); }, (m) => { if (link === l) receive(m); }, () => socket.close());
  socket.onopen = () => { socket.send(l.hello); load(); };
  socket.onmessage = ({ data }) => l.read(new Uint8Array(data));
  socket.onclose = ({ code }) => {
    if (ws !== socket) return;
    disconnect();
    setLine({ 4404: 'absent', 4429: 'plein' }[code] ?? 'connexion');
    retry = setTimeout(connect, Math.min(20000, 1000 * 2 ** tries++));
  };
}
function disconnect() {
  const socket = ws;
  ws = link = null;
  socket?.close();
  for (const { reject } of calls.values()) reject(new Error('Connexion perdue. Réessaie dans un instant.'));
  calls.clear();
}
async function load() {
  try { Object.assign(S, await ask('init')); } catch { return; }
  tries = 0;
  S.line = null;
  keepSubscribed();
  if (screen.pane && !paneOf(screen)) return go({}, true); // closed meanwhile
  draw();
}
// --- Notices ---------------------------------------------------------------------------------------
const canNotify = 'serviceWorker' in navigator && 'PushManager' in window;
const worker = canNotify ? navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).catch(() => null) : null;
if (canNotify) navigator.serviceWorker.addEventListener('message', (e) => go(e.data ?? {}));
const subscribed = async () => (await worker)?.pushManager.getSubscription();
const keyOf = (s) => btoa(String.fromCharCode(...new Uint8Array(s.options.applicationServerKey))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
async function subscribe() {
  const { pushManager } = await worker;
  return ask('subscribe', (await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: S.push })).toJSON());
}
/** The PC may have forgotten this phone (new code), or be another one. */
async function keepSubscribed() {
  const s = S.push && await subscribed();
  if (!s) return;
  if (keyOf(s) !== S.push) await s.unsubscribe();
  subscribe().catch(() => {}); // asked for again by the button
}
function notices() {
  const box = h('section');
  const show = async () => {
    const on = canNotify && Notification.permission === 'granted' && await subscribed();
    fill(box, on ? h('div.game-head', {}, h('span.muted', { style: { flex: 1 } }, 'Notifications activées'), button('Désactiver', 'x', async () => { try { await call('unsubscribe'); await on.unsubscribe(); } catch { /* shown */ } show(); }, 'ghost'))
      : canNotify && Notification.permission === 'denied' ? h('p.muted', {}, 'Les notifications de BWO Vibe sont bloquées dans les réglages de ton téléphone ou du navigateur.')
        : (canNotify || (IPHONE && !INSTALLED)) && button('Me prévenir quand un agent a besoin de moi', 'cloche', canNotify ? turnOn : onIphone));
  };
  const turnOn = async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try { if (await Notification.requestPermission() === 'granted') await subscribe(); } catch (err) { toast(`Impossible d’activer les notifications : ${err.message}`, true); }
    show();
  };
  show();
  return box;
}
/** Safari only allows notices to a page put on the home screen. */
function onIphone() {
  history.replaceState(history.state, '', `/#${secret}`); // the icon opens this address
  modal((close) => [h('h2', {}, 'Une étape sur iPhone'), h('ol', {}, ['Touche le bouton Partager de Safari.', 'Choisis « Sur l’écran d’accueil ».', 'Ouvre BWO Vibe depuis sa nouvelle icône, puis active les notifications.'].map((t) => h('li', {}, t))),
    h('p.muted', {}, 'Si l’icône demande un code, copie-le ici, puis colle-le là-bas. Ce code donne la main sur ton PC : ne l’envoie à personne.'),
    h('div.row.end', {}, button('Copier le code', 'link', () => navigator.clipboard.writeText(secret).then(() => toast('Code copié'), () => toast('Copie impossible.', true))), button('Compris', null, () => close(), 'primary'))]);
}

// Out of sight, a phone cuts connections without a word: better to leave, and to come back when looked at.
document.addEventListener('visibilitychange', () => { if (document.hidden) { clearTimeout(retry); disconnect(); } else { tries = 0; setLine('connexion'); connect(); } });

function ask(call, ...args) {
  return new Promise((resolve, reject) => {
    if (!link) return reject(new Error('Ton PC n’est pas connecté.'));
    calls.set(++lastCall, { resolve, reject });
    link.send({ id: lastCall, call, args });
  });
}
/** ask(), with failures shown. */
const call = (...a) => ask(...a).catch((e) => { toast(e.message, true); throw e; });

function receive({ id, value, error, event, payload }) {
  if (id !== undefined) {
    const waiting = calls.get(id);
    calls.delete(id);
    return error === undefined ? waiting?.resolve(value) : waiting?.reject(new Error(error));
  }
  const here = payload.paneId === screen.pane;
  if (event === 'screen' && here && term) { term.reset(); term.write(payload.screen); }
  if (event === 'data' && here) term?.write(payload.data);
  if (event === 'taken' && here) { toast('Le terminal est repris sur le PC.'); go({}, true); }
  if (event === 'team' && screen.team && payload.projectId === screen.project) reloadTeam?.();
  if (event === 'reviews') {
    const p = S.projects.find((x) => x.id === payload.projectId);
    if (p) { p.reviews = payload.reviews; update(); }
  }
  if (event === 'paneGone') {
    const p = S.projects.find((x) => x.id === payload.projectId);
    if (p) p.panes = p.panes.filter((x) => x.id !== payload.paneId);
    if (here) go({ project: payload.projectId }, true); else update();
  }
  if (event === 'pane') {
    const p = S.projects.find((x) => x.id === payload.projectId);
    if (!p) return load(); // a project made since
    const i = p.panes.findIndex((x) => x.id === payload.id), before = p.panes[i];
    if (i < 0) p.panes.push(payload); else p.panes[i] = payload;
    if (payload.id === screen.pane && before?.live !== payload.live) draw(); else update();
  }
}

// --- Screens ---------------------------------------------------------------------------------------
// screen: {} the projects, { project } its agents, { project, notes: true } its notes, { project, note } one of them, { project, team: true } the friends on it, { project, add: true } a new agent, { project, make: true } the workshop, { project, game: true } the game, { project, review: true } its creations to judge, { project, pane } an agent. Kept in the history: the phone's own Back works.
let screen = history.state ?? {}, term = null, fit = null, update = () => {}, leave = null, reloadTeam = null;
const paneOf = ({ project, pane }) => S.projects.find((p) => p.id === project)?.panes.find((x) => x.id === pane);
function go(next, replace = false) { history[replace ? 'replaceState' : 'pushState'](next, ''); screen = next; draw(); }
addEventListener('popstate', (e) => { screen = e.state ?? {}; draw(); });
const back = () => { const { project, pane, add, review, note } = screen, up = note ? { project, notes: true } : pane || add || review ? { project } : {}; return button('', 'retour', () => go(up, true), 'ghost', { title: 'Retour' }); };

function draw() {
  leave?.(); leave = reloadTeam = null;
  if (term) { term.dispose(); term = null; if (link) ask('unwatch').catch(() => {}); }
  update = () => {};
  const line = S.line && h('div.line', { role: 'status' }, LINES[S.line], ACTIONS[S.line] && h('div.row', {}, button('Coller le code', 'link', pasteCode)));
  if (!S.pc) return fill($app, h('header.top', {}, h('div', {}, h('span.brand', {}, 'BWO Vibe', h('i', {}, '.')))), line);
  if (screen.pane && paneOf(screen)) return agent(line, paneOf(screen));
  const project = !screen.pane && S.projects.find((p) => p.id === screen.project);
  if (!project) return home(line);
  const show = { add: newAgent, make: workshop, game, review: reviews, notes, note, team };
  (Object.entries(show).find(([k]) => screen[k])?.[1] ?? projectAgents)(line, project);
}

const plural = (n, one, many) => n > 0 && `${n} ${n > 1 ? many : one}`;
const agentRow = (p, x, where) => h('button.agent', { 'data-state': x.state, onclick: () => go({ project: p.id, pane: x.id }) }, h('i.dot'),
  h('span', {}, h('strong', {}, x.mission || x.name), h('small', {}, [where, x.mission && x.name, ((x.state === 'working' || x.limit) && x.activity) || STATES[x.state]].filter(Boolean).join(' · '))));
const reviewRow = (p, where) => p.reviews?.length > 0 && h('button.agent.todo', { onclick: () => go({ project: p.id, review: true }) }, icon('assets', 20), h('span', {}, h('strong', {}, plural(p.reviews.length, 'création à valider', 'créations à valider')), where && h('small', {}, where)));
const calling = (x) => x.state === 'waiting' || x.limit;

function home(line) {
  const list = h('div.scroll'), bell = S.push && notices();
  fill($app, h('header.top', {}, h('div', {}, h('span.brand', {}, 'BWO Vibe', h('i', {}, '.')), h('small', {}, S.pc)), S.models && button('Projet', 'plus', newProject, '', { 'aria-label': 'Nouveau projet' })), line, list);
  (update = () => {
    const todo = S.projects.flatMap((p) => [...p.panes.filter(calling).map((x) => agentRow(p, x, p.name)), reviewRow(p, p.name)]).filter(Boolean);
    fill(list, todo.length > 0 && h('section', {}, h('h2', {}, 'En attente de toi'), todo),
      S.projects.length > 0 && h('section', {}, h('h2', {}, 'Projets'), S.projects.map((p) => h('button.agent', { onclick: () => go({ project: p.id }) }, cube(p.id, 36), h('span', {}, h('strong', {}, p.name),
        h('small', {}, [plural(p.panes.length, 'agent', 'agents') || 'Aucun agent', plural(p.panes.filter((x) => x.state === 'working').length, 'au travail', 'au travail')].filter(Boolean).join(' · '))), icon('suite')))),
      !S.projects.length && h('p.muted', {}, S.models ? 'Aucun projet. Crée ton premier jeu avec le bouton Projet.' : 'Aucun projet. Crée ton jeu sur le PC, il apparaîtra ici.'), bell);
  })();
}

/** The sections of a project, at the thumb. What an older app on the PC cannot do is left out. */
function tabs(project) {
  const all = [['agents', 'Agents', 'agents'], S.jobs && ['make', 'Atelier', 'atelier'], S.jobs && ['game', 'Jeu', 'jeu'], S.notes && ['notes', 'Notes', 'notes'], S.notes && ['team', 'Équipe', 'equipe']].filter(Boolean);
  const on = all.find(([k]) => screen[k])?.[0] ?? 'agents';
  return all.length > 1 && h('nav.tabbar', {}, all.map(([k, label, ic]) => h('button', { 'aria-current': k === on ? 'page' : null, onclick: () => go(k === 'agents' ? { project: project.id } : { project: project.id, [k]: true }, true) }, icon(ic, 22), label)));
}
function projectAgents(line, project) {
  const list = h('div.scroll');
  fill($app, h('header.top', {}, back(), h('div', {}, h('strong', {}, project.name), h('small', {}, 'Agents')), button('Agent', 'plus', () => go({ project: project.id, add: true }), '', { 'aria-label': `Ajouter un agent à ${project.name}` })), line, list, tabs(project));
  (update = () => fill(list, h('section', {}, reviewRow(project), [...project.panes].sort((a, b) => !!calling(b) - !!calling(a)).map((x) => agentRow(project, x))),
    !project.panes.length && h('p.muted', {}, 'Aucun agent pour l’instant. Lance le premier avec le bouton Agent.')))();
}

// --- Notes and team --------------------------------------------------------------------------------
const drafts = {}; // what the PC has not received yet: { text, before }
function notes(line, project) {
  const list = h('div.scroll', {}, h('p.muted', {}, 'Chargement…'));
  const open = (name) => go({ project: project.id, note: name });
  fill($app, h('header.top', {}, back(), h('div', {}, h('strong', {}, 'Notes'), h('small', {}, project.name)), button('Note', 'plus', async () => {
    const name = await promptBox('Nouvelle note', 'Titre', '', 'Créer');
    if (name) try { open(await call('createNote', project.id, `${name.replace(/[\\/:*?"<>|]/g, ' ').trim().slice(0, 80)}.md`)); } catch { /* shown */ }
  }, '', { 'aria-label': 'Nouvelle note' })), line, list, tabs(project));
  if (!S.line) ask('notes', project.id).then((names) => fill(list, h('section', {}, names.map((n) => h('button.agent', { onclick: () => open(n) }, icon('notes', 20), h('span', {}, h('strong', {}, n.replace(/\.md$/, ''))), icon('suite')))), !names.length && h('p.muted', {}, 'Aucune note pour l’instant.')), (e) => fill(list, h('p.muted', {}, e.message)));
}
function note(line, project) {
  const name = screen.note, key = `${project.id} ${name}`, area = h('textarea.page', { 'aria-label': 'Contenu de la note', placeholder: 'Écris ici. Tes agents peuvent lire cette note.', disabled: true }), state = h('small', {}, project.name);
  const text = follow(area, async (now, before) => {
    try { const kept = await ask('writeNote', project.id, name, now, before); if (area.value === now) { delete drafts[key]; state.textContent = 'Enregistré'; } return kept; } catch (e) { state.textContent = 'Pas encore enregistré'; throw e; }
  });
  area.addEventListener('input', () => { drafts[key] = { text: area.value, before: text.kept }; state.textContent = 'Enregistrement…'; });
  fill($app, h('header.top', {}, back(), h('div', {}, h('strong', {}, name.replace(/\.md$/, '')), state)), line, area);
  leave = () => { text.flush().catch(() => {}); };
  const draft = drafts[key];
  if (draft) { text.show(draft.before); area.value = draft.text; area.disabled = false; if (!S.line) leave(); } else if (!S.line) ask('note', project.id, name).then((read) => { text.show(read); area.disabled = false; }, (e) => toast(e.message, true));
}
function team(line, project) {
  const list = h('div.scroll', {}, h('p.muted', {}, 'Chargement…'));
  fill($app, h('header.top', {}, back(), h('div', {}, h('strong', {}, 'Équipe'), h('small', {}, project.name))), line, list, tabs(project));
  if (S.line) return;
  reloadTeam = async () => {
    try {
      const t = await ask('team', project.id);
      const why = !t.shared ? 'Ce projet n’est pas partagé. Sur ton PC, ouvre le panneau Équipe pour inviter tes amis ou rejoindre le leur.' : t.state === 'arret' ? 'Ouvre ce projet sur ton PC pour retrouver ton équipe.' : t.state === 'absent' ? 'Le PC qui partage ce projet ne répond pas.' : t.state === 'plein' ? 'L’équipe est complète.' : t.state === 'connexion' ? 'Connexion…' : !t.mates.length && 'Aucun ami connecté pour l’instant.';
      fill(list, why && h('p.muted', {}, why), people(t.mates));
    } catch (e) { fill(list, h('p.muted', {}, e.message)); }
  };
  reloadTeam();
}

async function newProject() {
  const name = await promptBox('Nouveau projet', 'Nom du jeu', '', 'Créer');
  if (!name) return;
  try { const id = await call('create', name); await load(); go({ project: id, add: true }); } catch { /* shown */ }
}

// --- Creations to judge ----------------------------------------------------------------------------
const pictures = new Map(), remarks = {}; // kept while the page is open: a redraw loses neither the picture nor the text
function preview(project, a) {
  const box = h('div.shot', {}, h('small', {}, 'Chargement…')), key = `${project.id} ${a.path} ${a.current}`;
  const show = async () => {
    if (!pictures.has(key)) pictures.set(key, ask('picture', project.id, a.path));
    try {
      const src = await pictures.get(key);
      fill(box, a.kind === 'son' ? h('audio', { src, controls: true }) : a.kind === 'video' ? h('video', { src, controls: true, playsInline: true }) : h('img', { src, alt: a.name }));
    } catch (e) { pictures.delete(key); fill(box, h('small', {}, e.message)); }
  };
  const io = new IntersectionObserver((seen) => { if (seen.some((e) => e.isIntersecting)) { io.disconnect(); show(); } }); // pictures weigh on a phone plan
  io.observe(box);
  return box;
}
function reviews(line, project) {
  const list = h('div.scroll'), drawn = new Map();
  fill($app, h('header.top', {}, back(), h('div', {}, h('strong', {}, 'À valider'), h('small', {}, project.name))), line, list);
  const card = (a) => {
    const id = `${project.id} ${a.path}`;
    const remark = h('textarea', { rows: 2, placeholder: 'Ce qu’il faut changer (facultatif)', 'aria-label': `Remarque sur ${a.name}`, oninput: (e) => { remarks[id] = e.target.value; } }, remarks[id] ?? '');
    const answer = async (yes) => {
      buttons.forEach((b) => { b.disabled = true; });
      try {
        const left = await call('verdict', project.id, a.path, yes, remark.value);
        delete remarks[id];
        toast(left ? `Noté. L’agent aura ta réponse quand tu auras jugé les ${left} autre(s) variante(s).` : yes ? 'Validé' : 'Renvoyé à l’agent');
      } catch { buttons.forEach((b) => { b.disabled = false; }); }
    };
    const buttons = [button('Accepter', 'check', () => answer(true), 'primary'), button('À refaire', 'redo', () => answer(false))];
    return h('section.judge', {}, preview(project, a), h('strong', {}, a.name), a.question && h('p.muted', {}, `${a.agent ?? 'Agent'} : ${a.question}`),
      ['modele', 'animation', 'vfx'].includes(a.kind) && h('small', {}, 'Une seule vue ici. Sur le PC, tu peux tourner autour.'), remark, h('div.row', {}, buttons));
  };
  (update = () => {
    const waiting = S.projects.find((p) => p.id === project.id)?.reviews ?? [], keys = waiting.map((a) => `${a.path} ${a.current} ${a.requestId}`);
    for (const k of drawn.keys()) if (!keys.includes(k)) { drawn.get(k).remove(); drawn.delete(k); }
    if (waiting.length) list.querySelector('.none')?.remove(); else fill(list, h('p.muted.none', {}, 'Tout est jugé. Les prochaines créations des agents arriveront ici.'));
    waiting.forEach((a, i) => { if (!drawn.has(keys[i])) { drawn.set(keys[i], card(a)); list.append(drawn.get(keys[i])); } }); // the others stay in place, text and all
  })();
}

const draft = { role: 'general', text: '' };
const choice = (options, value, onchange, label) => h('label.choice', {}, label, h('select', { onchange: (e) => onchange(e.target.value) }, options.map(([k, v]) => h('option', { value: k, selected: k === value }, v))));
/** The model and the account, once the role is known. Empty with an app older than 0.7. */
function engine(draft, role) {
  if (!S.models) return [];
  const usual = S.model[S.roles[role].visual ? 'visual' : 'code'], model = draft.model ?? usual;
  return [choice([['role', `Selon le rôle : ${S.models[usual] ?? usual}`], ...Object.entries(S.models).filter(([k]) => k !== 'chatgpt' || S.chatgpt)], draft.model ?? 'role', (v) => { draft.model = v === 'role' ? undefined : v; update(); }, 'Modèle'),
    S.accounts.length > 0 && model !== 'chatgpt' && choice([['', 'Compte principal'], ...S.accounts.map((a) => [a.id, a.name])], draft.account ?? S.account, (v) => { draft.account = v; }, 'Compte Claude')];
}
function enter(project, pane) {
  if (!paneOf({ project: project.id, pane: pane.id })) project.panes.push(pane);
  go({ project: project.id, pane: pane.id }, true);
}

// --- The workshop ----------------------------------------------------------------------------------
const order = { kind: 'miniature', text: '', variants: '1', photos: [] }, PHOTOS = 4;
/** A phone's photo weighs several MB: too much for the relay, and for nothing. */
async function lighter(file) {
  const image = await createImageBitmap(file), k = Math.min(1, 1600 / Math.max(image.width, image.height)), c = document.createElement('canvas');
  c.width = Math.round(image.width * k); c.height = Math.round(image.height * k);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(image, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85);
}
function workshop(line, project) {
  const send = h('button.btn.primary.big', { type: 'submit' }, 'Créer'), choices = h('div.choices'), shots = h('div.shots');
  const pick = h('input', { type: 'file', accept: 'image/*', multiple: true, 'aria-label': 'Ajouter des photos', onchange: async () => {
    for (const f of [...pick.files].slice(0, PHOTOS - order.photos.length)) try { order.photos.push(await lighter(f)); } catch { toast(`Photo illisible : ${f.name}`, true); }
    pick.value = ''; update();
  } });
  const add = h('label.btn.file', {}, icon('camera'), h('span', {}, 'Ajouter une photo comme modèle'), pick);
  fill($app, h('header.top', {}, back(), h('div', {}, h('strong', {}, 'Atelier'), h('small', {}, project.name))), line,
    h('form.scroll', { onsubmit: async (e) => {
      e.preventDefault();
      if (!order.text.trim()) return toast('Décris ce que tu veux.', true);
      send.disabled = true;
      try {
        const refs = [];
        for (const p of order.photos) refs.push(await call('photo', project.id, p.split(',')[1]));
        const pane = await call('make', project.id, order.kind, order.text, { variants: +order.variants, model: order.model, account: order.account, refs });
        order.text = ''; order.photos = [];
        enter(project, pane);
      } catch { send.disabled = false; }
    } },
    choice(Object.entries(S.jobs).map(([k, j]) => [k, j.label]), order.kind, (v) => { order.kind = v; update(); }, 'Que veux-tu créer ?'),
    h('textarea', { rows: 4, placeholder: 'Décris ce que tu veux', 'aria-label': 'Description', oninput: (e) => { order.text = e.target.value; } }, order.text),
    shots, add, choices, send), tabs(project));
  (update = () => {
    fill(shots, order.photos.map((src, i) => h('button', { type: 'button', 'aria-label': `Retirer la photo ${i + 1}`, onclick: () => { order.photos.splice(i, 1); update(); } }, h('img', { src, alt: '' }))));
    shots.hidden = !order.photos.length; add.hidden = order.photos.length >= PHOTOS;
    fill(choices, choice(['1', '2', '3', '4', '6'].map((n) => [n, n === '1' ? '1 version' : `${n} variantes`]), order.variants, (v) => { order.variants = v; }, 'Variantes'), ...engine(order, S.jobs[order.kind].role));
  })();
}

// --- The game, as Studio shows it --------------------------------------------------------------------
function game(line, project) {
  const box = h('div.shot'), again = button('Actualiser', 'redo', () => look(), 'primary big');
  const look = async () => {
    again.disabled = true;
    if (!box.querySelector('img')) fill(box, h('small', {}, 'Chargement…'));
    try { fill(box, h('img', { src: await ask('game', project.id), alt: `${project.name} dans Roblox Studio` })); } catch (e) { fill(box, h('small', {}, e.message)); }
    again.disabled = false;
  };
  fill($app, h('header.top', {}, back(), h('div', {}, h('strong', {}, 'Le jeu'), h('small', {}, project.name))), line, h('div.scroll', {}, box, again, h('p.muted', {}, 'C’est l’image de Roblox Studio sur ton PC. Sa fenêtre doit être ouverte et visible.')), tabs(project));
  if (!S.line) look();
}

function newAgent(line, project) {
  const send = h('button.btn.primary.big', { type: 'submit' }, 'Lancer l’agent'), choices = h('div.choices');
  fill($app, h('header.top', {}, back(), h('div', {}, h('strong', {}, 'Nouvel agent'), h('small', {}, project.name))), line,
    h('form.scroll', { onsubmit: async (e) => {
      e.preventDefault();
      send.disabled = true;
      try {
        const pane = await call('start', project.id, draft.role, draft.text, { model: draft.model, account: draft.account });
        draft.text = '';
        enter(project, pane);
      } catch { send.disabled = false; }
    } },
      choice(Object.entries(S.roles).map(([k, r]) => [k, `${r.label} : ${r.hint}`]), draft.role, (v) => { draft.role = v; update(); }, 'Rôle'),
      h('textarea', { rows: 4, placeholder: 'Que doit-il faire ?', 'aria-label': 'Mission de l’agent', oninput: (e) => { draft.text = e.target.value; } }, draft.text), choices, send));
  (update = () => fill(choices, ...engine(draft, draft.role)))();
}

const KEYS = [['1', '1'], ['2', '2'], ['3', '3'], ['↑', 'haut', 'Haut'], ['↓', 'bas', 'Bas'], ['Entrée', 'entree'], ['Échap', 'echap'], ['Tab', 'tab'], ['⇧ Tab', 'maj-tab', 'Majuscule Tab'], ['←', 'gauche', 'Gauche'], ['→', 'droite', 'Droite'], ['Ctrl C', 'ctrl-c']];
function agent(line, first) {
  const { id, projectId } = first, now = () => paneOf({ project: projectId, pane: id }) ?? first;
  const title = h('div'), view = h('div.view'), offer = h('div.line', { hidden: true });
  const input = h('textarea', { rows: 1, 'aria-label': 'Message pour l’agent' });
  const close = button('', 'trash', async () => { if (await confirmBox(`Fermer ${now().name} ?`, 'Son travail en cours s’arrête et sa conversation ne sera plus proposée.', 'Fermer')) call('close', projectId, id).catch(() => {}); }, 'ghost', { title: 'Fermer cet agent' });
  const send = button('', 'envoyer', async () => {
    if (!input.value.trim()) return;
    send.disabled = true;
    try {
      const sent = await call('say', id, input.value, now().state === 'waiting');
      input.value = '';
      if (sent === 'en attente') toast('L’agent lira ton message à la fin de ce qu’il fait.');
      if (sent === 'tapé') toast('Réponse écrite. Touche Entrée pour l’envoyer.');
    } catch { /* shown; the text stays */ } finally { send.disabled = false; }
  }, 'primary', { title: 'Envoyer' });
  const live = first.live;
  fill($app, h('header.top', {}, back(), title, close), line, offer, view,
    live && h('div.keys', {}, KEYS.map(([label, key, name]) => button(label, null, () => call('key', id, key).catch(() => {}), '', { 'aria-label': name ?? label }))),
    live && h('div.say', {}, input, send));
  let offered = null;
  (update = () => {
    const p = now();
    fill(title, h('strong', {}, p.mission || p.name), h('small', {}, p.limit ? 'Limite atteinte' : (p.state === 'working' && p.activity) || STATES[p.state]));
    if (offered !== !!p.limit) { // stopped by the account's limit: someone else may go on
      offered = !!p.limit;
      offer.hidden = !offered;
      const others = [...(S.accounts?.length ? [{ id: '', name: 'Compte principal' }, ...S.accounts].filter((a) => a.id !== (p.account ?? '')) : []), ...(S.chatgpt ? [{ id: 'chatgpt', name: 'ChatGPT' }] : [])];
      fill(offer, offered && h('p', {}, p.activity), offered && others.length > 0 && h('div.row', {}, others.map((a) => button(`Continuer avec ${a.name}`, 'redo', async () => { try { enter(S.projects.find((x) => x.id === projectId), await call('handOver', projectId, id, a.id)); } catch { /* shown */ } }))));
    }
    input.placeholder = p.type !== 'claude' ? 'Commande' : p.state === 'waiting' ? 'Ta réponse, puis Entrée' : 'Ton message';
  })();
  if (!live) return view.append(h('div.pane-off', {}, h('p', {}, first.type === 'claude' ? 'Cet agent est arrêté.' : 'Ce terminal est fermé.'), button(first.type === 'claude' ? 'Reprendre' : 'Rouvrir', 'play', () => call('resume', projectId, id).catch(() => {}), 'primary')));
  if (S.line) return;

  const el = h('div.term');
  view.append(el);
  const t = term = new Terminal({ fontSize: 12, fontFamily: '"Cascadia Mono", ui-monospace, Menlo, Consolas, monospace', theme: { background: '#14110f', foreground: '#eee6de', cursor: '#ff7a1a' }, scrollback: 2000, disableStdin: true }); // the keys are below: a phone's keyboard does not suit a terminal
  t.loadAddon(fit = new FitAddon());
  t.open(el);
  scrollWithFinger(el, t, id);
  let size = '';
  const measure = () => {
    if (term !== t) return;
    fit.fit();
    if (size !== (size = `${t.cols}x${t.rows}`)) call('watch', id, t.cols, t.rows).catch(() => {});
  };
  measure();
  let timer;
  new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(measure, 250); }).observe(el);
}

function scrollWithFinger(el, t, id) {
  let y = 0;
  el.addEventListener('touchstart', (e) => { y = e.touches[0].clientY; }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    const full = t.buffer.active.type === 'alternate'; // the program scrolls by itself, a page at a time
    const step = full ? el.clientHeight / 3 : el.clientHeight / t.rows;
    const n = Math.trunc((y - e.touches[0].clientY) / step);
    if (!n) return;
    y -= n * step;
    if (full) ask('key', id, n > 0 ? 'page-bas' : 'page-haut').catch(() => {}); else t.scrollLines(n);
  }, { passive: true });
}

// The keyboard covers the page instead of shrinking it: follow what is really visible.
const seen = () => { document.body.style.setProperty('--seen', `${visualViewport.height * visualViewport.scale}px`); if (visualViewport.scale === 1) scrollTo(0, 0); }; // zooming on a picture changes nothing
visualViewport.addEventListener('resize', seen); seen();

readCode();
if (location.hash.startsWith('#voir=')) { // opened by a notice
  try { screen = JSON.parse(decodeURIComponent(location.hash.slice(6))) ?? {}; } catch { /* the projects, then */ }
  history.replaceState(screen, '', '/');
}
draw();
connect();
