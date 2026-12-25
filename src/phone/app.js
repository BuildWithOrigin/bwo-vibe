// The phone's page: the projects of the PC, their agents, and one agent's terminal.
import { Terminal } from './xterm.mjs';
import { FitAddon } from './addon-fit.mjs';
import { h, fill, icon, button, toast, confirmBox, promptBox, cube } from './util.js';
import { Link, SECRET, roomOf } from './link.js';

const STATES = { idle: 'Prêt', working: 'Au travail', waiting: 'Attend ta réponse', done: 'Terminé', interrupted: 'Interrompu', error: 'Erreur', exited: 'Arrêté', paused: 'En pause', shell: 'Terminal' };
const LINES = {
  sans: 'Ouvre BWO Vibe sur ton PC, puis Réglages, Téléphone, et scanne le code avec l’appareil photo.',
  connexion: 'Connexion à ton PC…',
  absent: 'Ton PC ne répond pas. Vérifie qu’il est allumé, que BWO Vibe est ouvert et que l’accès au téléphone est activé. Si tu as créé un nouveau code, scanne-le.',
  plein: 'Trop de téléphones sont connectés à ce PC.',
};
const S = { line: 'connexion', projects: [], roles: {}, pc: '' };
const $app = document.getElementById('app');
const dark = matchMedia('(prefers-color-scheme: dark)');
const theme = () => { document.documentElement.dataset.theme = dark.matches ? 'sombre' : 'clair'; };
theme(); dark.addEventListener('change', theme);

// --- The code scanned on the PC --------------------------------------------------------------------
let secret = null;
function readCode() {
  const code = location.hash.slice(1);
  if (SECRET.test(code)) {
    secret = code;
    try { localStorage.setItem('code', code); } catch { /* private browsing: kept until the page closes */ }
    history.replaceState(null, '', '/'); // not left in the address bar or the history
  } else try { secret ??= localStorage.getItem('code'); } catch { /* same */ }
}
addEventListener('hashchange', () => { readCode(); disconnect(); connect(); });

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
  if (screen.pane && !paneOf(screen)) return go({}, true); // closed meanwhile
  draw();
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
  if (event === 'reviews') {
    const p = S.projects.find((x) => x.id === payload.projectId);
    if (p) { p.reviews = payload.reviews; update(); }
  }
  if (event === 'paneGone') {
    const p = S.projects.find((x) => x.id === payload.projectId);
    if (p) p.panes = p.panes.filter((x) => x.id !== payload.paneId);
    if (here) go({}, true); else update();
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
// screen: {} the projects, { project, add: true } a new agent, { project, review: true } its creations to judge, { project, pane } an agent. Kept in the history: the phone's own Back works.
let screen = history.state ?? {}, term = null, fit = null, update = () => {};
const paneOf = ({ project, pane }) => S.projects.find((p) => p.id === project)?.panes.find((x) => x.id === pane);
function go(next, replace = false) { history[replace ? 'replaceState' : 'pushState'](next, ''); screen = next; draw(); }
addEventListener('popstate', (e) => { screen = e.state ?? {}; draw(); });
const back = () => button('', 'home', () => go({}, true), 'ghost', { title: 'Retour aux projets' });

function draw() {
  if (term) { term.dispose(); term = null; if (link) ask('unwatch').catch(() => {}); }
  update = () => {};
  const line = S.line && h('p.line', { role: 'status' }, LINES[S.line]);
  if (!S.pc) return fill($app, h('header.top', {}, h('div', {}, h('span.brand', {}, 'BWO Vibe', h('i', {}, '.')))), line);
  if (screen.pane && paneOf(screen)) return agent(line, paneOf(screen));
  const project = screen.add && S.projects.find((p) => p.id === screen.project);
  if (project) return newAgent(line, project);
  const judged = screen.review && S.projects.find((p) => p.id === screen.project);
  if (judged) return reviews(line, judged);
  home(line);
}

function home(line) {
  const list = h('div.scroll');
  fill($app, h('header.top', {}, h('div', {}, h('span.brand', {}, 'BWO Vibe', h('i', {}, '.')), h('small', {}, S.pc)), S.models && button('Projet', 'plus', newProject, '', { 'aria-label': 'Nouveau projet' })), line, list);
  (update = () => fill(list, S.projects.map((p) => h('section', {},
    h('div.game-head', {}, cube(p.id, 32), h('h2', {}, p.name), button('Agent', 'plus', () => go({ project: p.id, add: true }), '', { 'aria-label': `Ajouter un agent à ${p.name}` })),
    p.reviews?.length > 0 && h('button.agent.todo', { onclick: () => go({ project: p.id, review: true }) }, icon('assets', 20), h('span', {}, h('strong', {}, `${p.reviews.length} création${p.reviews.length > 1 ? 's' : ''} à valider`))),
    p.panes.map((x) => h('button.agent', { 'data-state': x.state, onclick: () => go({ project: p.id, pane: x.id }) }, h('i.dot'),
      h('span', {}, h('strong', {}, x.mission || x.name), h('small', {}, [x.mission && x.name, ((x.state === 'working' || x.limit) && x.activity) || STATES[x.state]].filter(Boolean).join(' · '))))))),
    !S.projects.length && h('p.muted', {}, S.models ? 'Aucun projet. Crée ton premier jeu avec le bouton Projet.' : 'Aucun projet. Crée ton jeu sur le PC, il apparaîtra ici.')))();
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
function engine() {
  if (!S.models) return [];
  const usual = S.model[S.roles[draft.role].visual ? 'visual' : 'code'], model = draft.model ?? usual;
  return [choice([['role', `Selon le rôle : ${S.models[usual] ?? usual}`], ...Object.entries(S.models).filter(([k]) => k !== 'chatgpt' || S.chatgpt)], draft.model ?? 'role', (v) => { draft.model = v === 'role' ? undefined : v; update(); }, 'Modèle'),
    S.accounts.length > 0 && model !== 'chatgpt' && choice([['', 'Compte principal'], ...S.accounts.map((a) => [a.id, a.name])], draft.account ?? S.account, (v) => { draft.account = v; }, 'Compte Claude')];
}
function enter(project, pane) {
  if (!paneOf({ project: project.id, pane: pane.id })) project.panes.push(pane);
  go({ project: project.id, pane: pane.id }, true);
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
      h('textarea', { rows: 4, value: draft.text, placeholder: 'Que doit-il faire ?', 'aria-label': 'Mission de l’agent', oninput: (e) => { draft.text = e.target.value; } }, draft.text), choices, send,
      h('section', {}, Object.entries(S.roles).map(([k, r]) => h('label.pick', {}, h('input', { type: 'radio', name: 'role', checked: draft.role === k, onchange: () => { draft.role = k; update(); } }), h('span', {}, r.label, h('small', {}, r.hint)))))));
  (update = () => fill(choices, ...engine()))();
}

const KEYS = [['1', '1'], ['2', '2'], ['3', '3'], ['↑', 'haut', 'Haut'], ['↓', 'bas', 'Bas'], ['Entrée', 'entree'], ['Échap', 'echap'], ['Tab', 'tab'], ['⇧ Tab', 'maj-tab', 'Majuscule Tab'], ['←', 'gauche', 'Gauche'], ['→', 'droite', 'Droite'], ['Ctrl C', 'ctrl-c']];
function agent(line, first) {
  const { id, projectId } = first, now = () => paneOf({ project: projectId, pane: id }) ?? first;
  const title = h('div'), view = h('div.view'), offer = h('div.line', { hidden: true });
  const input = h('textarea', { rows: 1, 'aria-label': 'Message pour l’agent' });
  const close = button('', 'trash', async () => { if (await confirmBox(`Fermer ${now().name} ?`, 'Son travail en cours s’arrête et sa conversation ne sera plus proposée.', 'Fermer')) call('close', projectId, id).catch(() => {}); }, 'ghost', { title: 'Fermer cet agent' });
  const send = button('', 'upload', async () => {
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
draw();
connect();
