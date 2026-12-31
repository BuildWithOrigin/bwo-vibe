// The phone: the PC waits on the relay (relay/), a phone that knows the secret joins it, both talk through an encrypted link.
import fs from 'node:fs';
import os from 'node:os';
import { Host } from './room.js';
import { ROLES, KIND_JOBS } from './roles.js';
import { MODELS, MODES } from '../ui/models.js';
import { waiting, listAssets, identify, locate, entryOf } from './assets.js';
import { inside } from './store.js';
import { tools } from './tools.js';
import { listNotes, readNote, createNote, writeNote } from './notes.js';

const KEYS = { echap: '\x1b', entree: '\r', tab: '\t', 'maj-tab': '\x1b[Z', 'ctrl-c': '\x03', haut: '\x1b[A', bas: '\x1b[B', droite: '\x1b[C', gauche: '\x1b[D', 'page-haut': '\x1b[5~', 'page-bas': '\x1b[6~', ...Object.fromEntries([...'123456789'].map((n) => [n, n])) };

/** All a phone may ask for. `open` opens the project on the PC too; `api` is the app's own functions, of which only these are used. */
export function phoneCommands({ version, projects, agents, open, api, picture, thumb, gamePicture, savePhoto, push, team, profile = () => ({}), set = () => {} }) {
  const live = (paneId) => { const p = agents.panes.get(paneId); if (!p?.pty) throw new Error('Cet agent est arrêté.'); return p; };
  /** An asset of the project: what a phone may see or change. Any other path is refused. */
  const asset = (projectId, rel) => { const { rel: path, kind } = identify(projects.get(projectId), String(rel)); return { path, kind }; };
  /** seen: { [path]: `current` on the phone's screen }. */
  const judge = (projectId, rels, answer, remark, seen) => {
    if (!Array.isArray(rels) || !rels.length || rels.length > 100) throw new Error('Choisis au moins une création.');
    const known = rels.map((rel) => locate(projects.get(projectId), rel).rel);
    const shown = Object.fromEntries(rels.map((rel, i) => [known[i], Object.hasOwn(Object(seen), rel) ? seen[rel] : undefined]).filter(([, id]) => typeof id === 'string'));
    open(projectId); // the answer may wake its agent up
    return api.verdict(projectId, known, answer === 'reject' ? 'reject' : !!answer, clean(remark), shown);
  };
  const choice = (model, mode) => {
    if (model !== undefined && !Object.hasOwn(MODELS, model)) throw new Error('Modèle inconnu');
    if (mode !== undefined && !Object.hasOwn(MODES, mode)) throw new Error('Permissions inconnues');
  };
  /** A command on the game: the project opens on the PC, and the phone gets the state it leads to. */
  const onGame = (fn) => async (projectId, ...args) => { open(projectId); await fn(projectId, ...args); return api.game(projectId); };
  const settings = () => { const s = projects.state.settings; return { model: { code: s.model, visual: s.visualModel }, account: s.account, mode: s.mode, autoRelay: s.autoRelay, spawn: s.spawn, agentApp: s.agentApp }; };
  return {
    init: () => ({ api: 2, ...settings(), modes: MODES, presets: projects.state.presets, invitations: profile().invitations ?? [], user: (({ name, handle, avatar } = {}) => ({ name, handle, avatar }))(profile().user ?? {}), tools: Object.fromEntries(['claude', 'codex', 'studio', 'blender', 'git'].map((t) => [t, !!tools[t]])),
      version, notes: true, push: push.key, jobs: Object.fromEntries(Object.entries(KIND_JOBS).map(([k, { label, role }]) => [k, { label, role }])), models: MODELS, accounts: projects.state.accounts.map(({ id, name }) => ({ id, name })), chatgpt: api.hasChatgpt(), pc: os.hostname(), roles: Object.fromEntries(Object.entries(ROLES).map(([k, { label, hint, visual }]) => [k, { label, hint, visual }])), projects: projects.list().filter((p) => !p.missing).map((p) => ({ id: p.id, name: p.name, panes: agents.list(p.id), reviews: waiting(p), holder: agents.holder(p.id), sync: !!p.sync, shared: !!p.team?.id })) }),
    create: (name) => api.createProject(clean(name).slice(0, 80)).id,
    start: (projectId, role, text, { model, account, mode } = {}) => {
      if (!Object.hasOwn(ROLES, role)) throw new Error('Rôle inconnu');
      choice(model, mode);
      open(projectId);
      return api.startAgent({ projectId, role, prompt: clean(text), model, account, mode });
    },
    resume: (projectId, paneId) => { open(projectId); return api.resumeAgent(projectId, paneId); },
    handOver: (projectId, paneId, to) => api.handOver(projectId, paneId, String(to)),
    reviews: (projectId) => waiting(projects.get(projectId)),
    picture: (projectId, rel) => picture(projects.get(projectId), asset(projectId, rel)),
    /** A small picture for the lists, of the asset or of one of its revisions; null for a sound or a video. */
    thumb: (projectId, rel, revision) => {
      const project = projects.get(projectId), a = asset(projectId, rel);
      if (revision === undefined || revision === null) return thumb(project, a);
      const kept = entryOf(project, a.path)?.revisions?.find((r) => r.id === revision);
      if (!kept) throw new Error('Révision introuvable');
      return thumb(project, { ...a, path: kept.file });
    },
    /** A file read piece by piece: the relay takes no big message. */
    piece: (projectId, rel, at = 0) => {
      const project = projects.get(projectId);
      let known; try { known = asset(projectId, rel).path; } catch (e) { known = textureOf(project, String(rel)); if (!known) throw e; }
      const fd = fs.openSync(inside(project.dir, known), 'r');
      try {
        const { size, mtimeMs: mtime } = fs.fstatSync(fd);
        if (size > HEAVIEST) throw new Error('Trop lourd pour le téléphone : ouvre-le sur le PC.');
        at = Math.max(0, Math.floor(Number(at)) || 0);
        const data = Buffer.alloc(PIECE), read = fs.readSync(fd, data, 0, PIECE, at);
        return { size, mtime, data: data.toString('base64', 0, read), next: read && at + read < size ? at + read : null };
      } finally { fs.closeSync(fd); }
    },
    assets: (projectId) => listAssets(projects.get(projectId)).slice(0, 1000).map(slim),
    seenAsset: (projectId, rel) => api.seenAsset(projectId, asset(projectId, rel).path),
    publishAsset: (projectId, rel) => api.publishAsset(projectId, asset(projectId, rel).path),
    restoreRevision: (projectId, rel, revision) => api.restoreRevision(projectId, asset(projectId, rel).path, String(revision)),
    library: (projectId) => api.library(projectId).slice(0, 1000).map((a) => ({ ...slim(a), revisions: [], projectId: a.projectId, project: a.project })),
    copyFromLibrary: (projectId, from, rel) => api.copyFromLibrary(projectId, from, asset(from, rel).path),
    /** answer: 'reject' to give it up, else accepted or to redo. Returns how many creations of the same request still wait. */
    verdict: (projectId, rel, answer, remark, seen) => judge(projectId, [rel], answer, remark, seen),
    verdictAll: judge,
    deleteAsset: (projectId, rel) => { const known = locate(projects.get(projectId), rel).rel; open(projectId); return api.deleteAsset(projectId, known); },

    /** Only looks: it must not open again a project closed on the PC. */
    gameStatus: (projectId) => api.game(projectId),
    reconnect: (projectId) => { open(projectId); return api.reconnectGame(projectId); },
    linkPlace: onGame((projectId, key) => {
      if (key !== null && key !== undefined && !/^(place:\d+|nom:.{1,300})$/.test(key)) throw new Error('Place inconnue');
      return api.linkPlace(projectId, key ?? null);
    }),
    /** Its window may already be there: a second one of the same place would only confuse. */
    openPlace: onGame(async (projectId) => { if (!(await api.game(projectId)).linked) await api.openPlace(projectId, true); }),
    syncStart: onGame((projectId) => api.syncStart(projectId)),
    syncStop: onGame((projectId) => api.syncStop(projectId)),
    syncAccept: onGame((projectId) => api.syncAccept(projectId)),
    play: onGame((projectId, start) => api.play(projectId, !!start)),
    capture: (projectId) => { open(projectId); return api.capture(projectId); },
    console: async (projectId) => String(await api.console(projectId)).slice(-100000),
    freeStudio: onGame((projectId) => api.freeStudio(projectId)),
    stats: (projectId) => api.stats(projectId),
    /** The game as Studio shows it. */
    game: (projectId) => gamePicture(projects.get(projectId)),
    photo: (projectId, data) => savePhoto(projects.get(projectId), data),
    make: (projectId, kind, text, { variants, model, account, mode, refs = [] } = {}) => {
      if (!Object.hasOwn(KIND_JOBS, kind)) throw new Error('Outil inconnu');
      choice(model, mode);
      if (!refs.every((r) => /^\.bwo\/references\/photo-[\w-]+\.jpg$/.test(r))) throw new Error('Photo inconnue');
      open(projectId);
      return api.runJob(projectId, { kind, description: clean(text), variants, refs, model, account, mode });
    },
    notes: (projectId) => listNotes(projects.get(projectId)),
    note: (projectId, name) => readNote(projects.get(projectId), name),
    createNote: (projectId, name) => { open(projectId); return createNote(projects.get(projectId), name); },
    /** Opens the project: its documents only reach friends while it is open. */
    writeNote: (projectId, name, text, before) => { open(projectId); return writeNote(projects.get(projectId), name, text, String(before)); },
    pauseProject: (projectId) => api.pauseProject(projectId),
    resumeAll: async (projectId) => {
      open(projectId);
      for (const p of agents.list(projectId)) if (p.type === 'claude' && !p.live) await api.resumeAgent(projectId, p.id);
      return agents.list(projectId);
    },

    renameProject: (projectId, name) => { name = clean(name).replaceAll('\n', ' ').slice(0, 80); if (!name) throw new Error('Donne un nom à ce projet.'); return api.renameProject(projectId, name); },
    forgetProject: (projectId) => api.forgetProject(projectId),
    history: (projectId) => api.history(projectId),
    agentLog: (projectId) => api.agentLog(projectId),
    snapshot: (projectId, label) => api.snapshot(projectId, clean(label).replaceAll('\n', ' ')),
    restoreVersion: (projectId, sha) => api.restore(projectId, String(sha)),
    map: (projectId) => api.map(projectId),

    team: (projectId) => team(projectId),
    shareProject: (projectId) => { open(projectId); return api.shareProject(projectId); },
    invite: (projectId, handle) => api.invite(projectId, clean(handle)),
    removeFriend: (projectId, who) => api.removeFriend(projectId, String(who)),
    joinTeam: (projectId, id) => { open(projectId); return api.joinTeam(projectId, String(id)); },
    refuseInvitation: (id) => api.refuseInvitation(String(id)),
    leaveTeam: (projectId) => api.leaveTeam(projectId),
    chooseShared: (projectId, what, name, on) => {
      if (!['notes', 'files'].includes(what)) throw new Error('Partage inconnu');
      return api.chooseShared(projectId, what, String(name), !!on);
    },
    fetchShared: (projectId, from, rel) => { open(projectId); return api.fetchShared(projectId, String(from), String(rel)); },

    /** Only what is given changes. */
    settings: ({ model, visualModel, account, mode, autoRelay, spawn, agentApp } = {}) => {
      choice(model, mode); choice(visualModel);
      if (account && !projects.state.accounts.some((a) => a.id === account)) throw new Error('Ce compte Claude n’existe plus.');
      const asked = Object.fromEntries(Object.entries({ model, visualModel, account, mode, autoRelay, spawn, agentApp }).filter(([, v]) => v !== undefined));
      if (Object.keys(asked).length) { api.saveSettings(asked); set(); }
      return settings();
    },
    savePresets: (list) => {
      if (!Array.isArray(list)) throw new Error('Équipes invalides');
      const accounts = new Set(['', ...projects.state.accounts.map((a) => a.id)]), of = (o, ok) => Object.fromEntries(Object.entries(o ?? {}).filter(([role, v]) => Object.hasOwn(ROLES, role) && ok(v)));
      const kept = api.savePresets(list.map((p) => ({ name: clean(p?.name).slice(0, 40), counts: of(p?.counts, (n) => Number.isInteger(n) && n > 0 && n <= 9), accounts: of(p?.accounts, (a) => accounts.has(a)) })).filter((p) => p.name));
      set();
      return kept;
    },
    accounts: async () => (await api.accounts()).map(({ id, name, connected, email, plan, agents: count }) => ({ id, name, connected, email, plan, agents: count })),
    close: (projectId, paneId) => agents.close(projectId, paneId),
    key: (paneId, key) => { if (Object.hasOwn(KEYS, key)) agents.write(live(paneId).id, KEYS[key]); },
    /** `answering`: what the phone was showing. A message must never land in a question that opened meanwhile, where « 1 » means yes. */
    say: (paneId, text, answering) => {
      const p = live(paneId);
      text = clean(text);
      if (!text) return;
      if (p.type !== 'claude') return agents.write(p.id, `${text.replaceAll('\n', '\r')}\r`);
      if (p.state === 'waiting') {
        if (!answering) throw new Error('L’agent vient de poser une question : réponds-lui d’abord.');
        agents.write(p.id, text.replaceAll('\n', ' '));
        return 'tapé';
      }
      if (answering) throw new Error('L’agent n’attend plus de réponse. Renvoie ton message si tu veux.');
      if (p.state === 'idle') { agents.resume(p.projectId, p.id, text); return 'relancé'; } // never started: nothing would tell when it can read
      return agents.deliver(p.projectId, p.id, text);
    },
  };
}
const PIECE = 1e6, HEAVIEST = 40e6;
const slim = ({ path, name, kind, status, size, mtime, fresh, agent, agentId, question, remark, requestId, robloxId, current, createdAt, note, prompt, by, revisions }) => ({ path, name, kind, status, size, mtime, fresh, agent, agentId, question, remark, requestId, robloxId, current, createdAt, note, by, prompt: prompt?.slice(0, 500), revisions: revisions.slice(0, 50).map(({ id, at }) => ({ id, at })) });
/** The path of a picture that an effect of the project uses, wherever it is kept; undefined for any other file. */
function textureOf(project, rel) {
  if (!/\.(png|jpe?g|webp)$/i.test(rel)) return;
  const uses = ({ path: p, kind }) => { if (kind !== 'vfx') return false; try { return JSON.parse(fs.readFileSync(inside(project.dir, p), 'utf8')).emitters.some((e) => e.previewTexture === rel); } catch { return false; } };
  return listAssets(project).some(uses) && fs.existsSync(inside(project.dir, rel)) ? rel : undefined;
}
/** Plain text only: a control character would act as a key. */
const clean = (text) => String(text ?? '').replaceAll('\r\n', '\n').replace(/[^\P{Cc}\n\t]/gu, '').replaceAll('\t', '  ').trim().slice(0, 8000);

/** What a change of state is worth telling a phone; null for the rest. reviewing: the agent has just asked for an opinion, already told. */
export function noticeOf(before, pane, reviewing) {
  if (!before || before === pane.state || pane.type !== 'claude' || pane.limit) return null;
  const say = (title) => ({ title, body: pane.activity || pane.mission || '' });
  if (pane.state === 'waiting') return say(`${pane.name} a besoin de toi`);
  if (pane.state === 'error') return say(`${pane.name} s’est arrêté`);
  return pane.state === 'done' && !reviewing ? { title: `${pane.name} a terminé`, body: pane.mission ?? '' } : null;
}

const TOLD = new Set(['pane', 'paneGone', 'team', 'game', 'holder', 'projects', 'profile', 'agentLog']);

export class Phones extends Host {
  /** @param relay https address ; @param onState ({ state, count }) -> void ; @param onJoin () -> void, when a phone has proved it knows the secret ; @param here () -> true while the user is at the PC */
  constructor({ relay, commands, agents, onState, onJoin, push, here }) {
    super(relay);
    Object.assign(this, { commands, agents, onState, onJoin, push, here, told: new Map() });
  }
  status() { return { state: this.state, count: this.known().length }; }
  changed() { this.onState(this.status()); }
  entered() { this.onJoin(); }
  left(s) { this.#unwatch(s); }
  commandOf(s, call) {
    return { watch: (...a) => this.#watch(s, ...a), unwatch: () => this.#unwatch(s), subscribe: (...a) => this.#subscribe(s, ...a), unsubscribe: () => this.#unsubscribe(s) }[call] ?? (Object.hasOwn(this.commands, call) && this.commands[call]);
  }

  #subscribe(s, subscription) {
    const added = this.push.add(subscription);
    if (s.endpoint !== subscription.endpoint) this.#unsubscribe(s); // one per phone
    s.endpoint = subscription.endpoint;
    if (added) this.push.send({ title: 'Notifications activées', body: 'Tu sauras quand un agent a besoin de toi.', tag: 'essai' }, (e) => e === s.endpoint);
  }
  #unsubscribe(s) { if (s.endpoint) this.push.remove(s.endpoint); s.endpoint = undefined; }
  /** Tells the phones that are not looking at the page. */
  notify(notice) {
    if (!this.secret || this.here()) return;
    const looking = new Set([...this.sessions.values()].map((s) => s.endpoint));
    this.push.send(notice, (endpoint) => !looking.has(endpoint));
  }
  #tell(pane) {
    const before = this.told.get(pane.id);
    this.told.set(pane.id, pane.state);
    if (!noticeOf(before, pane)) return;
    // Often settled at once, at the PC or by the agent itself.
    setTimeout(() => {
      if (this.told.get(pane.id) !== pane.state) return;
      const notice = noticeOf(before, pane, this.commands.reviews(pane.projectId).some((a) => a.agentId === pane.id));
      if (notice) this.notify({ ...notice, tag: pane.id, screen: { project: pane.projectId, pane: pane.id } });
    }, 3000);
  }

  /** Shows a terminal on the phone, at the phone's size. */
  #watch(s, paneId, cols, rows) {
    cols = Math.min(300, Math.max(20, Math.floor(cols) || 0)); rows = Math.min(200, Math.max(5, Math.floor(rows) || 0));
    if (s.watch?.paneId !== paneId) this.#unwatch(s);
    const w = s.watch = { paneId, late: '', timer: null };
    this.agents.lend(paneId, { cols, rows });
    return this.#show(s, w);
  }
  /** Sends the whole screen, then what came while it was being read. */
  async #show(s, w) {
    w.reading = true;
    const screen = await this.agents.screen(w.paneId);
    if (s.watch !== w) return;
    s.link.send({ event: 'screen', payload: { paneId: w.paneId, screen } });
    w.reading = false;
    this.#flush(s, w);
  }
  #flush(s, w) {
    clearTimeout(w.timer); w.timer = null;
    if (s.watch !== w || w.reading || !w.late) return;
    const data = w.late;
    w.late = '';
    if (data.length > 200000) return this.#show(s, w); // a flood: the screen it leads to is enough
    s.link.send({ event: 'data', payload: { paneId: w.paneId, data } });
  }
  #unwatch(s) {
    const w = s.watch;
    if (!w) return;
    s.watch = null;
    clearTimeout(w.timer);
    if (![...this.sessions.values()].some((o) => o.watch?.paneId === w.paneId)) this.agents.lend(w.paneId, null);
  }
  /** The PC takes a terminal back. */
  takeBack(paneId) {
    for (const s of this.sessions.values()) if (s.watch?.paneId === paneId) { this.#unwatch(s); s.link.send({ event: 'taken', payload: { paneId } }); }
  }

  #soon = new Map(); // project id -> true when files changed since they were last told
  #files(projectId) {
    if (this.#soon.has(projectId)) return this.#soon.set(projectId, true);
    for (const s of this.known()) s.link.send({ event: 'files', payload: { projectId } });
    this.#soon.set(projectId, false);
    setTimeout(() => { const more = this.#soon.get(projectId); this.#soon.delete(projectId); if (more) this.#files(projectId); }, 2000);
  }
  /** Every event of the app goes through here. */
  forward(type, payload) {
    if (type === 'pane') this.#tell(payload);
    if (type === 'paneGone') this.told.delete(payload.paneId);
    if (TOLD.has(type) || (type === 'toast' && payload.bad)) for (const s of this.known()) s.link.send({ event: type, payload });
    if (type === 'files') { // any file of the project: the creations to judge at once, only when they changed; the rest now and then
      this.#files(payload.projectId);
      const known = this.known();
      if (!known.length) return;
      const list = this.commands.reviews(payload.projectId), key = JSON.stringify(list);
      for (const s of known) if ((s.reviews ??= new Map()).get(payload.projectId) !== key) { s.reviews.set(payload.projectId, key); s.link.send({ event: 'reviews', payload: { projectId: payload.projectId, reviews: list } }); }
    }
    if (type === 'data') for (const s of this.sessions.values()) {
      const w = s.watch;
      if (w?.paneId !== payload.paneId) continue;
      w.late += payload.data;
      if (!w.reading) w.timer ??= setTimeout(() => this.#flush(s, w), 80);
    }
  }
}
