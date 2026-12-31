import { app, BrowserWindow, Notification, clipboard, dialog, ipcMain, nativeTheme, powerMonitor, powerSaveBlocker, protocol, safeStorage, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { renderSVG } from 'uqr';
import { Projects } from './projects.js';
import { Agents, CHATGPT } from './agents.js';
import { codexReady } from './codex.js';
import { createAccountDir, accountStatus, signIn, signOut } from './accounts.js';
import { History } from './history.js';
import { startServer, serverInfo } from './server.js';
import { Profile } from './profile.js';
import { Phones, phoneCommands } from './phone.js';
import { Teams } from './team.js';
import { listNotes, readNote, createNote, writeNote } from './notes.js';
import { picture, thumb, gamePicture, savePhoto } from './picture.js';
import { Push } from './push.js';
import { nextAccount } from './limit.js';
import { newSecret } from '../phone/link.js';
import { makeToolset, publishImage, captureStudio, linkedStudio } from './toolset.js';
import { detectTools, tools, run, STUDIO_MCP } from './tools.js';
import { handler } from './protocol.js';
import { ROLES, KIND_JOBS, CHARTE, jobPrompt } from './roles.js';
import { inside, slash, onDamaged } from './store.js';
import { readMap } from './map.js';
import * as assets from './assets.js';
import * as st from './studio.js';
import { Sync } from './sync.js';
import { gameStats } from './stats.js';
import { Journal } from './journal.js';
import { Desktop } from './desktop.js';
import { update, watchUpdates, checkUpdate, assertInstaller, installUpdate } from './updates.js';

protocol.registerSchemesAsPrivileged([{ scheme: 'bwo', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }]);
app.setAppUserModelId('fr.bwo.vibe');

const LINKS = {
  codex: 'https://learn.chatgpt.com/docs/codex/cli',
  claude: 'https://code.claude.com/docs/en/setup', blender: 'https://www.blender.org/download/',
  doc: 'https://vibe.buildwithorigin.fr/docs/installation', site: 'https://www.buildwithorigin.fr', versions: 'https://github.com/BuildWithOrigin/bwo-vibe/releases',
  studio: 'https://create.roblox.com/', git: 'https://git-scm.com/download/win', creator: 'https://create.roblox.com/dashboard/creations', mcp: 'https://create.roblox.com/docs/studio/mcp',
};
const PAGE = 'bwo://app/src/ui/index.html';
const RELAY = process.env.BWO_RELAY ?? 'https://bwo-vibe.bwo-vibe-relay.workers.dev';

// Window buttons, in the colours of style.css.
const BAR = { clair: { color: '#ece6dc', symbolColor: '#645e57', height: 44 }, sombre: { color: '#14100d', symbolColor: '#b09f91', height: 44 } };

let win, projects, agents, history, journal, desktop, phones, teams, sync, profile, signedIn, push, awake, newsAfter, leaving = false;
const limits = new Map(); // Claude account id -> end of its usage limit (ms)
const drawings = new Map(); // asked of the window: id -> its answer
const open = new Map(); // project id -> folder watcher

/** The theme on screen: the user's choice, or the computer's. */
const theme = () => { const t = projects.state.settings.theme; return t !== 'auto' ? t : nativeTheme.shouldUseDarkColors ? 'sombre' : 'clair'; };
function showTheme() {
  if (!win || win.isDestroyed()) return;
  win.setTitleBarOverlay(BAR[theme()]);
  emit('theme', theme());
}
nativeTheme.on('updated', showTheme); // changed in Windows while the app is open

const emit = (type, payload) => { if (win && !win.isDestroyed()) win.webContents.send('event', type, payload); phones?.forward(type, payload); teams?.forward(type, payload); };

function changed(projectId) { settle(projectId); emit('files', { projectId }); }

/** Hands the user's answers to the agents that asked. */
function reply(projectId, replies) {
  for (const { agentId, text } of replies) try {
    if (agents.deliver(projectId, agentId, text) === 'absent') emit('toast', { text: 'Réponse gardée, mais l’agent qui a fait cet asset a été fermé.' });
  } catch (e) { emit('toast', { text: `Réponse gardée pour l’agent, qui n’a pas pu redémarrer : ${e.message}`, bad: true }); }
}
const later = new Set();
/** Answers the requests left hanging by files that vanished. */
function settle(projectId) {
  const project = projects.state.projects.find((p) => p.id === projectId);
  if (!project || !fs.existsSync(project.dir)) return;
  let r; try { r = assets.settle(project, (agentId) => { const p = agents.panes.get(agentId); return !!p?.pty && ['done', 'interrupted'].includes(p.state); }); } catch { r = { replies: [], later: true }; } // records held by another program
  reply(projectId, r.replies);
  if (r.later && !later.has(projectId)) { later.add(projectId); setTimeout(() => { later.delete(projectId); if (open.has(projectId)) changed(projectId); }, 11000); }
}

function attention(pane, title, body, section = 'assets') {
  phones.notify({ title, body, tag: pane.id, screen: { project: pane.projectId, ...(section === 'assets' ? { review: true } : { pane: pane.id }) } });
  if (win.isFocused() || !Notification.isSupported()) return;
  const n = new Notification({ title, body });
  n.on('click', () => { win.show(); win.focus(); emit('goto', { projectId: pane.projectId, section }); });
  n.show();
}

/** Opens a place in a Studio window of its own. */
async function openWindow(target) {
  if (target.startsWith('roblox-studio:')) return shell.openExternal(target);
  const err = await shell.openPath(target);
  if (err) throw new Error(err);
}

function watch(project) {
  let timer, again, w;
  const start = () => {
    try {
      w = fs.watch(project.dir, { recursive: true }, (_e, file) => {
        if (file && file.split(path.sep).some((s) => assets.SKIP.has(s))) return;
        clearTimeout(timer);
        timer = setTimeout(() => changed(project.id), 500);
      });
      w.on('error', fell);
    } catch { fell(); }
  };
  // Folder moved, drive unplugged: set again until it holds, or new files would never show.
  const fell = () => { w?.close(); w = undefined; clearTimeout(again); again = setTimeout(() => { start(); changed(project.id); }, 3000); };
  start();
  return { close: () => { clearTimeout(timer); clearTimeout(again); w?.close(); } };
}

const syncErrors = new Map(); // project id -> why its remembered sync is not running yet
/** Starts a remembered sync, and keeps trying: the port may be taken for a moment. The user is told once. */
function keepSync(project) {
  const { id } = project;
  sync.start(project).then(() => { if (syncErrors.delete(id)) emit('game', { projectId: id }); }, (e) => {
    if (!syncErrors.has(id)) emit('toast', { text: e.message, bad: true });
    syncErrors.set(id, e.message);
    emit('game', { projectId: id });
    setTimeout(() => { if (open.has(id) && project.sync && sync.status(id).state === 'off') keepSync(project); }, 15000);
  });
}

function closeProject(id) {
  agents.pause(id);
  teams.close(id);
  sync.stop(id);
  syncErrors.delete(id);
  open.get(id)?.close();
  open.delete(id);
}

async function gameStatus(id) {
  const project = projects.get(id);
  const studios = await st.listStudios(), before = JSON.stringify([project.place, project.online]);
  const linked = await st.findStudio(project, studios);
  if (JSON.stringify([project.place, project.online]) !== before) projects.save(); // published, or its address learnt
  return { studios: studios.map((s) => ({ key: st.placeKey(s), name: s.name, mode: s.mode })), linked: linked && { key: st.placeKey(linked), name: linked.name, mode: linked.mode }, place: project.place ?? null, sync: { ...sync.status(id), ...(syncErrors.has(id) && { error: syncErrors.get(id) }) }, holder: agents.holder(id) };
}

/** The window's picture of a 3D model or an effect. */
function draw(projectId, rel, kind) {
  const id = randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => drawings.get(id)(null), 20000);
    drawings.set(id, (data) => { clearTimeout(timer); drawings.delete(id); data ? resolve(data) : reject(new Error('Aperçu impossible : regarde cette création sur le PC.')); });
    emit('draw', { id, asset: rel, kind, from: projectId });
  });
}

/** An account is used up: another takes over if the user wants it so, otherwise they are told. */
async function onLimit(pane) {
  const from = pane.account ?? '';
  limits.set(from, pane.limit.until ?? Date.now() + 3600e3);
  if (projects.state.settings.autoRelay) try {
    const to = nextAccount(await api.accounts(), from, limits);
    if (to) {
      const next = api.handOver(pane.projectId, pane.id, to.id);
      const text = `Le compte « ${to.name} » prend la suite : ${next.name}.`;
      emit('toast', { text: `${pane.name} a atteint sa limite. ${text}` });
      return attention(next, `${pane.name} a atteint sa limite`, text, 'agents');
    }
  } catch { /* closed or handed over by the user meanwhile */ }
  if (pane.limit) attention(pane, `${pane.name} s’est arrêté`, pane.activity, 'agents');
  agents.report(pane, 'a été arrêté par la limite d’utilisation de son compte. Regarde ce qui est déjà fait, puis vois avec l’utilisateur');
}

// The makers' own installers put them where tools.js looks, and Claude Code then keeps itself up to date.
const OFFICIAL = { claude: 'irm https://claude.ai/install.ps1 | iex', codex: 'irm https://chatgpt.com/codex/install.ps1 | iex' };
const WINGET = { blender: 'BlenderFoundation.Blender', studio: 'Roblox.RobloxStudio', git: 'Git.Git' };
/** Installs a tool in a window the user can follow, then looks for it. Without winget (old Windows 10), its web page opens instead. */
async function installTool(key) {
  let command = Object.hasOwn(OFFICIAL, key) && OFFICIAL[key];
  if (!command && Object.hasOwn(WINGET, key) && await run('winget', ['--version'], { windowsHide: true, timeout: 10000 }).then(() => true, () => false)) command = `winget install --id ${WINGET[key]} -e --source winget --accept-source-agreements --accept-package-agreements`;
  if (!command) { api.link(key); return tools; }
  // In plain sight: an encoded command or a policy bypass looks like a virus, and Windows may block it.
  const script = `${command}; if (-not $? -or $LASTEXITCODE) { Read-Host 'Installation interrompue. Appuie sur Entree pour fermer' }`;
  await run('cmd.exe', ['/d', '/s', '/c', `"start "BWO Vibe" /wait powershell -NoProfile -Command "${script}""`], { windowsHide: true, windowsVerbatimArguments: true }).catch(() => {}); // window closed: the detection tells
  return detectTools(true);
}

/** Looks for the agent's program again when it is missing: it may just have been installed. */
async function findAgent(model) {
  if (model === CHATGPT ? !codexReady() : !tools.claude) emit('tools', await detectTools(true));
}

/** The model asked for, or the one set for this kind of role. */
async function modelFor(role, asked) {
  const s = projects.state.settings;
  const model = asked ?? (ROLES[role]?.visual ? s.visualModel : s.model);
  await findAgent(model);
  if (asked !== undefined || model !== CHATGPT || codexReady() || !tools.claude) return model;
  emit('toast', { text: 'Codex est absent ou trop ancien : Claude s’en charge à la place de ChatGPT.' });
  return s.model === CHATGPT ? 'opus' : s.model;
}

/** Starts an agent that another agent asks for. */
async function openAgent({ modeOf, account, ...options }) {
  const model = await modelFor(options.role, options.model);
  return agents.start({ ...options, model, mode: modeOf(model), account: model === CHATGPT ? undefined : account });
}

/** An order to the workshop. modeOf, parent: when an agent asks for it. */
async function startJob({ projectId, kind, description, variants, refs = [], model, mode, account, modeOf, parent }) {
  const project = projects.get(projectId);
  if (!Object.hasOwn(KIND_JOBS, kind)) throw new Error('Outil inconnu');
  description = String(description).trim();
  if (!description) throw new Error('Décris ce que tu veux.');
  model = await modelFor(KIND_JOBS[kind].role, model);
  if (modeOf) { mode = modeOf(model); if (model === CHATGPT) account = undefined; }
  const files = refs.map((r) => (path.isAbsolute(r) ? r : assets.normalize(project, r)));
  return agents.start({ projectId, role: KIND_JOBS[kind].role, tab: 'atelier', name: `Atelier ${KIND_JOBS[kind].label}`, model, mode, account, parent, prompt: jobPrompt(kind, description, variants, files), job: { kind, description: description.slice(0, 2000), at: Date.now() } });
}

/** Lets phones in, or not. The computer stays awake meanwhile, screen aside: asleep, it cannot be reached. */
function setPhone(secret) {
  if (secret !== projects.state.phone) push.clear();
  if (secret) projects.state.phone = secret; else delete projects.state.phone;
  projects.save();
  if (awake !== undefined) powerSaveBlocker.stop(awake);
  awake = secret ? powerSaveBlocker.start('prevent-app-suspension') : undefined;
  if (secret) phones.start(secret); else phones.stop();
}

const profileView = () => ({ user: profile.user, invitations: teams.waiting() });
/** The account was read again, or someone signed in or out. Phones only reach a PC whose user has an account. */
function onProfile() {
  teams.sync();
  emit('profile', profileView());
  if (signedIn === !!profile.user) return;
  signedIn = !!profile.user;
  if (!signedIn) phones.stop(); else if (projects.state.phone) setPhone(projects.state.phone);
}
async function leaveAccount(action, leave) {
  if (!mayLeave(action)) return;
  await leave();
  for (const id of [...open.keys()]) closeProject(id);
  win.loadURL(PAGE);
}
const WITHOUT_ACCOUNT = new Set(['init', 'connect', 'link', 'checkUpdate', 'installUpdate']);

/** Everything the interface can ask for. */
const api = {
  init: async () => ({ projects: projects.list(), presets: projects.state.presets, accounts: projects.state.accounts, settings: projects.state.settings, tools: await detectTools(), roles: ROLES, jobs: KIND_JOBS, version: app.getVersion(), newsAfter, update, profile: profileView() }),
  connect: () => profile.connect(),
  disconnect: () => leaveAccount('Se déconnecter', () => profile.signOut()),
  eraseAccount: () => leaveAccount('Supprimer ton compte', () => profile.erase()),
  detectTools: () => detectTools(true),
  link: (key) => { if (Object.hasOwn(LINKS, key)) return shell.openExternal(LINKS[key]); },
  copy: (text) => clipboard.writeText(String(text)),
  pasteText: () => clipboard.readText(),
  saveSettings: (s) => {
    const { projectsDir, model, visualModel, account, mode, fontSize, theme, autoRelay, spawn, agentApp } = { ...projects.state.settings, ...s };
    projects.state.settings = { projectsDir, model, visualModel, account: projects.state.accounts.some((a) => a.id === account) ? account : '', mode, fontSize: Math.min(24, Math.max(9, Number(fontSize) || 13)), theme: ['clair', 'sombre'].includes(theme) ? theme : 'auto', autoRelay: !!autoRelay, spawn: spawn !== false, agentApp: agentApp !== false };
    projects.save();
    showTheme();
    return projects.state.settings;
  },
  checkUpdate,
  installUpdate: async () => {
    if (update.state !== 'prete') return;
    assertInstaller();
    if (!mayLeave('Mettre à jour')) return;
    leaving = true;
    await desktop.leave();
    installUpdate();
  },
  phone: () => ({ ...phones.status(), qr: projects.state.phone && renderSVG(`${RELAY}/#${projects.state.phone}`, { border: 3 }) }),
  /** Turning it off or renewing it forgets every phone: each scans a new code. */
  setPhone: (on) => { setPhone(on ? newSecret() : null); return api.phone(); },
  takeBack: (paneId) => phones.takeBack(paneId),
  /** The Claude accounts, the main one first, with who is signed in. */
  accounts: () => Promise.all([{ id: '', name: 'Compte principal' }, ...projects.state.accounts].map(async (a) => ({
    ...a, ...(tools.claude ? await accountStatus(projects.accountDir(a.id)) : { connected: null }),
    agents: a.id ? projects.state.projects.flatMap((p) => p.panes).filter((x) => x.account === a.id).length : 0,
  }))),
  addAccount: (name) => {
    const account = { id: randomUUID(), name: String(name).trim().slice(0, 40) };
    if (!account.name) throw new Error('Donne un nom à ce compte.');
    projects.state.accounts.push(account);
    createAccountDir(projects.accountDir(account.id));
    projects.save();
    return { id: account.id, accounts: projects.state.accounts };
  },
  signIn: (id) => { if (!tools.claude) throw new Error('Claude Code n’est pas installé.'); return signIn(projects.accountDir(id)); },
  /** Closes the account's agents, signs it out and sends its folder to the recycle bin. */
  removeAccount: async (id) => {
    const dir = projects.accountDir(id), { state } = projects;
    for (const p of state.projects) for (const x of p.panes.filter((x) => x.account === id)) agents.close(p.id, x.id);
    await signOut(dir);
    if (fs.existsSync(dir)) await shell.trashItem(dir).catch(() => { throw new Error('Un autre programme utilise le dossier de ce compte. Ferme-le, puis supprime à nouveau le compte.'); });
    state.accounts = state.accounts.filter((a) => a.id !== id);
    if (state.settings.account === id) state.settings.account = '';
    for (const pr of state.presets) for (const role in pr.accounts) if (pr.accounts[role] === id) delete pr.accounts[role];
    projects.save();
    return { accounts: state.accounts, settings: state.settings, presets: state.presets };
  },
  savePresets: (list) => { projects.state.presets = list.slice(0, 50); projects.save(); return projects.state.presets; },
  pickFolder: async () => { const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] }); return r.canceled ? null : r.filePaths[0]; },

  projects: () => projects.list(),
  createProject: (name) => { const p = projects.create(name); emit('projects'); return p; },
  drawn: (id, data) => { drawings.get(id)?.(data); },
  addProject: async () => { const dir = await api.pickFolder(); if (!dir) return dir; const p = projects.add(dir); emit('projects'); return p; },
  renameProject: (id, name) => { name = String(name).trim().slice(0, 80); if (!name) return; projects.update(id, { name }); emit('projects'); },
  forgetProject: async (id) => { closeProject(id); await teams.leave(id).catch(() => {}); projects.forget(id); journal.forget(id); emit('projects'); },
  revealProject: (id) => shell.openPath(projects.get(id).dir),
  openProject: (id) => {
    const project = projects.get(id);
    if (!fs.existsSync(project.dir)) throw new Error(`Dossier introuvable : ${project.dir}`);
    if (!open.has(id)) {
      open.set(id, watch(project));
      teams.open(id);
      if (project.sync) keepSync(project);
      settle(id);
      history.snapshot(project, 'Ouverture du projet').catch((e) => emit('toast', { text: e.message, bad: true }));
    }
    return { panes: agents.list(id), holder: agents.holder(id) };
  },
  closeProject,

  startAgent: async (opts) => agents.start(opts.type === 'terminal' ? opts : { ...opts, model: await modelFor(opts.role, opts.model) }),
  resumeAgent: async (projectId, paneId) => { await findAgent(projects.get(projectId).panes.find((p) => p.id === paneId)?.model); return agents.resume(projectId, paneId); },
  hasChatgpt: () => codexReady(),
  /** `to`: a Claude account, '' for the main one, or 'chatgpt'. */
  handOver: (projectId, paneId, to) => agents.handOver(projectId, paneId, to === CHATGPT ? { model: CHATGPT } : { account: to }),
  closeAgent: (projectId, paneId) => agents.close(projectId, paneId),
  pauseProject: (id) => agents.pause(id),
  write: (paneId, data) => agents.write(paneId, data),
  resize: (paneId, cols, rows) => agents.resize(paneId, cols, rows),
  freeStudio: (id) => agents.freeStudio(id),
  runJob: (projectId, { kind, description, variants, refs, model, mode, account }) => startJob({ projectId, kind, description, variants, refs, model, mode, account }),

  assets: (id) => assets.listAssets(projects.get(id)),
  seenAsset: (id, rel) => { if (assets.entryOf(projects.get(id), rel)?.fresh) assets.patch(projects.get(id), assets.normalize(projects.get(id), rel), { fresh: false }); },
  /** answer: true, false (to redo) or 'reject' (given up). seen: { [path]: the `current` on screen }: refused when one has changed since. Returns how many variants still need an answer before the agent gets one. */
  verdict: (id, rels, answer, remark, seen, by) => {
    let r; try { r = assets.judge(projects.get(id), rels, answer, remark, by, seen); } catch (e) { changed(id); throw e; } // the screen shows it as it is now
    const { pending, replies } = r;
    reply(id, replies);
    changed(id);
    return pending;
  },
  publishAsset: async (id, rel) => { const r = await publishImage(projects.get(id), rel, true); changed(id); return r; },
  restoreRevision: (id, rel, rev) => { assets.restoreRevision(projects.get(id), assets.normalize(projects.get(id), rel), rev); changed(id); },
  /** Returns the same as verdict: in the middle of a request, it is an answer. */
  deleteAsset: async (id, p, by) => {
    const project = projects.get(id), { rel, gone } = assets.locate(project, p);
    if (!gone) await shell.trashItem(inside(project.dir, rel));
    if (project.team?.files?.includes(rel)) { // another file of that name was not chosen
      if (project.team.id) teams.choose(id, 'files', rel, false); else project.team.files = project.team.files.filter((f) => f !== rel);
    }
    const { pending, replies } = assets.forgetAsset(project, rel, by);
    reply(id, replies);
    changed(id);
    return pending;
  },
  revealAsset: (id, rel) => shell.showItemInFolder(inside(projects.get(id).dir, rel)),
  exportAsset: async (id, rel) => {
    const src = inside(projects.get(id).dir, rel);
    const r = await dialog.showSaveDialog(win, { defaultPath: path.basename(rel) });
    if (!r.canceled) fs.copyFileSync(src, r.filePath);
    return !r.canceled;
  },
  importFiles: async (id, files) => {
    if (!files) {
      const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], filters: [{ name: 'Assets', extensions: ['png', 'jpg', 'jpeg', 'webp', 'svg', 'gif', 'glb', 'gltf', 'fbx', 'obj', 'wav', 'mp3', 'ogg', 'flac', 'mp4', 'webm'] }] });
      files = r.canceled ? [] : r.filePaths;
    }
    return files.map((f) => api.copyInto(id, f));
  },
  copyInto: (id, file, known, agent = 'Toi') => {
    const project = projects.get(id);
    const kind = known ?? assets.kindOf(slash(file)) ?? (() => { throw new Error(`Type de fichier non pris en charge : ${path.basename(file)}`); })();
    const folder = { modele: 'modeles', animation: 'animations', son: 'sons', miniature: 'miniatures', icone: 'icones', video: 'videos', interface: 'interfaces', charte: 'charte' }[kind] ?? 'images';
    const { name, ext } = path.parse(file);
    const dir = kind === 'vfx' ? 'src/shared/vfx' : `art/${folder}`;
    let rel = `${dir}/${name}${ext}`;
    if (['interface', 'charte'].includes(kind)) {
      // A page comes with its pictures (folder) and its notes (.md) of the same name; its links need that name kept.
      const parts = [ext, '.md', ''], at = (d, p) => inside(project.dir, `${d}/${name}${p}`);
      let to = dir;
      for (let i = 2; parts.some((p) => fs.existsSync(at(to, p))); i++) to = `${dir}/${name}-${i}`;
      for (const p of parts) { const from = path.join(path.dirname(file), name + p); if (fs.existsSync(from)) fs.cpSync(from, at(to, p), { recursive: true }); }
      rel = `${to}/${name}${ext}`;
    } else {
      for (let i = 2; fs.existsSync(inside(project.dir, rel)); i++) rel = `${dir}/${name}-${i}${ext}`;
      fs.mkdirSync(path.dirname(inside(project.dir, rel)), { recursive: true });
      fs.copyFileSync(file, inside(project.dir, rel));
    }
    assets.register(project, rel, { kind, status: 'validated', agent, fresh: false });
    changed(id);
    return rel;
  },
  library: (exceptId) => projects.list().filter((p) => p.id !== exceptId && !p.missing).flatMap((p) => assets.listAssets(p).slice(0, 200).map((a) => ({ ...a, projectId: p.id, project: p.name }))),
  copyFromLibrary: (toId, fromId, rel) => {
    const known = assets.identify(projects.get(fromId), rel), copied = api.copyInto(toId, inside(projects.get(fromId).dir, known.rel), known.kind);
    const [from, to] = [fromId, toId].map((id) => inside(projects.get(id).dir, CHARTE));
    if (known.kind === 'charte' && fs.existsSync(from)) { // the rules the agents follow
      if (fs.existsSync(to)) emit('toast', { text: `Ce projet a déjà ses règles dans ${CHARTE} : elles sont gardées.` });
      else { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); }
    }
    return copied;
  },
  readText: (id, rel) => {
    const file = inside(projects.get(id).dir, rel);
    if (fs.statSync(file).size > 2e6) throw new Error('Fichier trop gros pour être affiché.');
    return fs.readFileSync(file, 'utf8');
  },

  map: (id) => readMap(projects.get(id)),
  history: (id) => history.list(projects.get(id)),
  /** Claude Desktop's access to the app: { installed, on, connected, error }. For the window only. */
  desktop: () => desktop.status(),
  setDesktop: (on) => desktop.set(!!on),
  /** What the agents did in the app: [{ at, agent, text }], the latest first. */
  agentLog: (id) => journal.list(projects.get(id).id),
  snapshot: (id, label) => history.snapshot(projects.get(id), String(label || 'Sauvegarde manuelle').slice(0, 200)),
  restore: (id, sha) => history.restore(projects.get(id), sha),

  notes: (id) => listNotes(projects.get(id)),
  createNote: (id, name) => createNote(projects.get(id), name),
  readNote: (id, name) => readNote(projects.get(id), name),
  writeNote: (id, name, text, before) => writeNote(projects.get(id), name, text, before),

  team: (id) => teams.status(id),
  shareProject: (id) => teams.share(id),
  invite: (id, handle) => teams.invite(id, handle),
  removeFriend: (id, who) => teams.remove(id, who),
  joinTeam: (id, team) => teams.join(id, team),
  refuseInvitation: async (team) => { await profile.ask(profile.team(team) ? 'quitter' : 'repondre', { team, yes: false }); },
  leaveTeam: (id) => teams.leave(id),
  chooseShared: (id, what, name, on) => teams.choose(id, what, name, on),
  fetchShared: (id, from, rel) => teams.fetch(id, from, rel),

  game: gameStatus,
  stats: (id) => gameStats(projects.get(id)),
  linkPlace: (id, key) => { projects.update(id, { place: key ?? undefined }); return gameStatus(id); },
  /** Whether an open window belongs to another project. */
  placeTaken: (id, key) => { const s = st.knownStudios().find((x) => st.placeKey(x) === key); return !!s && projects.state.projects.some((p) => p.id !== id && st.studioFor(p, [s])); },
  /** Never fails when Studio is closed: what it returns tells. gentle: refused while something is being done in Studio. */
  reconnectGame: async (id, gentle = false) => {
    const project = projects.get(id);
    if (!tools.studio && fs.existsSync(STUDIO_MCP)) emit('tools', await detectTools());
    await st.reconnect(project, { gentle, taken: (s) => api.placeTaken(id, st.placeKey(s)) });
    if (project.sync || sync.status(id).state === 'on') await sync.restart(project).then(() => syncErrors.delete(id), (e) => { syncErrors.set(id, e.message); if (project.sync) keepSync(project); });
    const status = await gameStatus(id);
    emit('game', { projectId: id });
    return status;
  },
  /** online: the published game when it is known, else the local file. */
  openPlace: async (id, online) => {
    const project = projects.get(id), published = online && project.online && (!project.place || project.place === `place:${project.online.placeId}`) && st.windowOf(project);
    if (published) { await openWindow(published); return project.name; }
    const file = st.placeFile(project);
    if (fs.statSync(file).size < 100) await api.syncStart(id); // just made, and empty: the code comes from the sync
    await openWindow(file);
    return path.basename(file);
  },
  // Remembered: the sync starts again with the project, until the user stops it.
  syncStart: async (id) => { await sync.start(projects.get(id)); syncErrors.delete(id); projects.update(id, { sync: true }); },
  syncStop: (id) => { projects.update(id, { sync: undefined }); syncErrors.delete(id); sync.stop(id); emit('game', { projectId: id }); },
  syncAccept: (id) => sync.accept(id),
  installTool,
  /** asker: the agent that asks, which may hold Studio itself. */
  play: async (id, start, asker) => {
    const holder = agents.holder(id);
    if (holder && holder.id !== asker) throw new Error(`Studio est occupé par l’agent « ${holder.name} ».`);
    const s = await linkedStudio(projects.get(id));
    await st.studio.call('start_stop_play', { studio_id: s.id, is_start: !!start }, 60000);
    return gameStatus(id);
  },
  capture: async (id, by) => {
    const project = projects.get(id);
    const rel = await captureStudio(project, `art/captures/capture-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`);
    assets.register(project, rel, by ? { status: 'draft', agent: by.name, agentId: by.id, authors: [by.id, by.parent] } : { status: 'validated', agent: 'Toi', fresh: false });
    changed(id);
    return slash(rel);
  },
  console: async (id) => (await st.studio.call('get_console_output', { studio_id: (await linkedStudio(projects.get(id))).id })).text,
};

/** Asks before stopping agents at work. */
function mayLeave(action) {
  const busy = agents.busy();
  return !busy || dialog.showMessageBoxSync(win, { type: 'warning', buttons: ['Annuler', action], defaultId: 0, cancelId: 0, message: `${busy} agent(s) travaillent encore.`, detail: `${action} les arrête. Leurs conversations pourront être reprises.` }) === 1;
}

function createWindow() {
  const bar = BAR[theme()];
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 940, minHeight: 600, backgroundColor: bar.color, show: false,
    titleBarStyle: 'hidden', titleBarOverlay: bar,
    webPreferences: { preload: path.join(import.meta.dirname, '../preload.cjs'), sandbox: true, contextIsolation: true },
  });
  win.removeMenu();
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_w, _p, answer) => answer(false));
  win.on('close', (e) => { if (!leaving && !mayLeave('Quitter')) e.preventDefault(); });
  win.loadURL(PAGE);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win?.isMinimized()) win.restore(); win?.focus(); });
  app.whenReady().then(async () => {
    const userData = app.getPath('userData');
    const appRoot = app.getAppPath();
    onDamaged((file, copy) => { dialog.showMessageBox({ type: 'warning', title: 'BWO Vibe', message: 'Un fichier de BWO Vibe était abîmé', detail: `L’app repart sans ce qu’il contenait. Rien n’est effacé, une copie est gardée :\n${copy}` }).catch(() => {}); });
    projects = new Projects(userData, app.getPath('documents'), path.join(appRoot.replace(/app\.asar$/, 'app.asar.unpacked'), 'template'));
    history = new History(userData);
    journal = new Journal(userData, (projectId) => emit('agentLog', { projectId }));
    // News are shown once, after an update; until 0.6.1 the version was not kept.
    if (!projects.isNew && projects.state.version !== app.getVersion()) newsAfter = projects.state.version ?? '';
    projects.state.version = app.getVersion();
    projects.save();
    const runDir = path.join(userData, 'agents');
    fs.rmSync(runDir, { recursive: true, force: true }); // leftovers of a crash
    agents = new Agents(projects, runDir, emit, (project, pane) => {
      if (pane.limit) onLimit(pane);
      if (tools.git) history.snapshot(project, `${pane.name}${pane.mission ? ` : ${pane.mission}` : ''}`).catch(() => {});
    });
    push = new Push(projects);
    profile = new Profile({
      relay: RELAY, projects, port: () => serverInfo.port, browse: (url) => shell.openExternal(url), changed: onProfile,
      safe: { seal: (text) => safeStorage.encryptString(text).toString('base64'), open: (text) => safeStorage.decryptString(Buffer.from(text, 'base64')) },
    });
    signedIn = !!profile.user;
    teams = new Teams({ relay: RELAY, projects, agents, emit, profile, add: (id, file, kind, from) => api.copyInto(id, file, kind, from) });
    phones = new Phones({
      relay: RELAY, agents, push, here: () => !!win?.isFocused() && powerMonitor.getSystemIdleTime() < 60,
      commands: phoneCommands({ version: app.getVersion(), projects, agents, api, push, gamePicture, savePhoto, team: (id) => teams.status(id), profile: profileView, set: () => emit('settings', { settings: projects.state.settings, presets: projects.state.presets }),
        ...Object.fromEntries(Object.entries({ picture, thumb }).map(([k, show]) => [k, (project, a) => show(project, a, (rel, kind) => draw(project.id, rel, kind))])), open: (id) => { api.openProject(id); emit('opened', { projectId: id }); } }),
      onState: (s) => emit('phone', s), onJoin: () => emit('toast', { text: 'Un téléphone est connecté à BWO Vibe.' }),
    });
    sync = new Sync({ remember: (id, patch) => projects.update(id, patch), changed: (projectId) => emit('game', { projectId }) });
    await detectTools();
    const toolset = makeToolset({ projects, agents, changed, attention, openWindow, startAgent: openAgent, startJob, api, did: ({ projectId, name }, text) => { try { journal.add(projectId, name, text); } catch { /* the toast tells */ } emit('toast', { text: `${name} ${text}` }); } });
    await startServer(agents.byToken, (pane, event, input) => agents.hook(pane, event, input), toolset,
      (code) => profile.finish(code).then(() => { win?.show(); win?.focus(); }), desktop = new Desktop({
        projects, agents, userData, program: process.execPath, port: () => serverInfo.port, changed: (s) => emit('desktop', s), openIds: () => [...open.keys()],
        ready: () => { if (!profile.user) throw new Error('Connecte-toi d’abord dans BWO Vibe avec Discord.'); },
        open: (id, acting) => { if (!acting) return; api.openProject(id); emit('opened', { projectId: id }); },
      }));
    desktop.start(toolset);
    protocol.handle('bwo', handler(appRoot, projects, theme));
    ipcMain.handle('call', async (e, name, args) => {
      if (e.senderFrame?.url !== PAGE || e.senderFrame !== win.webContents.mainFrame) return { error: 'Interdit' };
      if (!Object.hasOwn(api, name)) return { error: `Fonction inconnue : ${name}` };
      if (!profile.user && !WITHOUT_ACCOUNT.has(name)) return { error: 'Connecte-toi avec Discord.' };
      try { return { value: await api[name](...args) }; } catch (err) { return { error: err.message }; }
    });
    createWindow();
    if (signedIn && projects.state.phone) setPhone(projects.state.phone);
    profile.refresh(0);
    win.on('focus', () => profile.refresh()); // invitations, and who is on the teams
    watchUpdates((u) => emit('update', u));
  }).catch((e) => { dialog.showErrorBox('BWO Vibe n’a pas pu démarrer', e.stack ?? String(e)); app.quit(); });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => { profile?.stop(); phones?.stop(); teams?.stop(); desktop?.stop(); agents?.stopAll(); sync?.close(); st.studio.stop(); });
}
