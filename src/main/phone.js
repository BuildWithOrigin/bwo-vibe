// The phone: the PC waits on the relay (relay/), a phone that knows the secret joins it, both talk through an encrypted link.
import os from 'node:os';
import { Link, roomOf } from '../phone/link.js';
import { ROLES, KIND_JOBS } from './roles.js';
import { MODELS } from '../ui/models.js';
import { waiting } from './assets.js';

const KEYS = { echap: '\x1b', entree: '\r', tab: '\t', 'maj-tab': '\x1b[Z', 'ctrl-c': '\x03', haut: '\x1b[A', bas: '\x1b[B', droite: '\x1b[C', gauche: '\x1b[D', 'page-haut': '\x1b[5~', 'page-bas': '\x1b[6~', ...Object.fromEntries([...'123456789'].map((n) => [n, n])) };
const PING = 45000;

/** All a phone may ask for. `open` opens the project on the PC too; `api` is the app's own functions, of which only these are used. */
export function phoneCommands({ version, projects, agents, open, api, picture, gamePicture, savePhoto, push }) {
  const live = (paneId) => { const p = agents.panes.get(paneId); if (!p?.pty) throw new Error('Cet agent est arrêté.'); return p; };
  const review = (projectId, rel) => { const a = waiting(projects.get(projectId)).find((x) => x.path === rel); if (!a) throw new Error('Cette création n’attend plus de réponse.'); return a; };
  return {
    init: () => ({ version, push: push.key, jobs: Object.fromEntries(Object.entries(KIND_JOBS).map(([k, { label, role }]) => [k, { label, role }])), models: MODELS, model: { code: projects.state.settings.model, visual: projects.state.settings.visualModel }, account: projects.state.settings.account, accounts: projects.state.accounts.map(({ id, name }) => ({ id, name })), chatgpt: api.hasChatgpt(), pc: os.hostname(), roles: Object.fromEntries(Object.entries(ROLES).map(([k, { label, hint, visual }]) => [k, { label, hint, visual }])), projects: projects.list().filter((p) => !p.missing).map((p) => ({ id: p.id, name: p.name, panes: agents.list(p.id), reviews: waiting(p) })) }),
    create: (name) => api.createProject(clean(name).slice(0, 80)).id,
    start: (projectId, role, text, { model, account } = {}) => {
      if (!Object.hasOwn(ROLES, role)) throw new Error('Rôle inconnu');
      if (model !== undefined && !Object.hasOwn(MODELS, model)) throw new Error('Modèle inconnu');
      open(projectId);
      return api.startAgent({ projectId, role, prompt: clean(text), model, account });
    },
    resume: (projectId, paneId) => { open(projectId); return api.resumeAgent(projectId, paneId); },
    handOver: (projectId, paneId, to) => api.handOver(projectId, paneId, String(to)),
    reviews: (projectId) => waiting(projects.get(projectId)),
    picture: (projectId, rel) => picture(projects.get(projectId), review(projectId, rel)),
    /** Returns how many creations of the same request still wait. */
    verdict: (projectId, rel, accepted, remark) => {
      review(projectId, rel);
      open(projectId); // the answer may wake its agent up
      return api.verdict(projectId, [rel], !!accepted, clean(remark));
    },
    /** The game as Studio shows it. */
    game: (projectId) => gamePicture(projects.get(projectId)),
    photo: (projectId, data) => savePhoto(projects.get(projectId), data),
    make: (projectId, kind, text, { variants, model, account, refs = [] } = {}) => {
      if (!Object.hasOwn(KIND_JOBS, kind)) throw new Error('Outil inconnu');
      if (model !== undefined && !Object.hasOwn(MODELS, model)) throw new Error('Modèle inconnu');
      if (!refs.every((r) => /^\.bwo\/references\/photo-[\w-]+\.jpg$/.test(r))) throw new Error('Photo inconnue');
      open(projectId);
      return api.runJob(projectId, { kind, description: clean(text), variants, refs, model, account });
    },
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

export class Phones {
  /** @param relay https address ; @param onState ({ state, count }) -> void ; @param onJoin () -> void, when a phone has proved it knows the secret ; @param here () -> true while the user is at the PC */
  constructor({ relay, commands, agents, onState, onJoin, push, here }) {
    Object.assign(this, { relay, commands, agents, onState, onJoin, push, here, told: new Map(), state: 'arret', sessions: new Map(), tries: 0 });
  }
  status() { return { state: this.state, count: [...this.sessions.values()].filter((s) => s.known).length }; }
  #say(state = this.state) { this.state = state; this.onState(this.status()); }

  start(secret) { this.stop(); this.secret = secret; this.#connect(); }
  stop() { this.secret = this.attempt = null; clearTimeout(this.retry); this.#drop('arret'); }

  async #connect() {
    const attempt = this.attempt = {}, room = await roomOf(this.secret);
    if (this.attempt !== attempt) return; // stopped or started again meanwhile
    this.#say('connexion');
    const ws = this.ws = new WebSocket(`${this.relay.replace(/^http/, 'ws')}/r/${room}?side=pc`);
    ws.binaryType = 'arraybuffer';
    let heard = true;
    const mine = (fn) => (e) => { if (this.ws === ws) fn(e); };
    ws.onopen = mine(() => {
      this.tries = 0;
      this.#say('pret');
      // A connection cut without a word (sleep, Wi-Fi) shows by its silence.
      this.beat = setInterval(() => { if (!heard) return this.#lost(); heard = false; ws.send('ping'); }, PING);
    });
    ws.onclose = mine(() => this.#lost());
    ws.onmessage = mine(({ data }) => {
      heard = true;
      if (data === 'pong') return;
      if (typeof data !== 'string') return this.sessions.get(new DataView(data).getUint32(0))?.link.read(new Uint8Array(data, 4));
      const { open, close } = JSON.parse(data);
      if (open !== undefined) this.#welcome(ws, open);
      if (close !== undefined) this.#leave(close);
    });
  }
  #lost() {
    this.#drop('connexion');
    this.retry = setTimeout(() => this.#connect(), Math.min(60000, 1000 * 2 ** this.tries++) * (0.75 + Math.random() / 2));
  }
  #drop(state) {
    const ws = this.ws;
    this.ws = null;
    clearInterval(this.beat);
    try { ws?.close(); } catch { /* already gone */ }
    for (const id of [...this.sessions.keys()]) this.#leave(id);
    this.#say(state);
  }

  #welcome(ws, id) {
    const send = (bytes) => {
      if (this.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
      const frame = new Uint8Array(4 + bytes.length);
      new DataView(frame.buffer).setUint32(0, id);
      frame.set(bytes, 4);
      ws.send(frame);
    };
    const s = { known: false, watch: null, reviews: new Map() };
    s.link = new Link(this.secret, 'pc', send, (m) => this.#answer(s, m), () => {
      if (this.sessions.get(id) !== s) return;
      this.#leave(id);
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ close: id }));
    });
    this.sessions.set(id, s);
    send(s.link.hello);
  }
  #leave(id) {
    const s = this.sessions.get(id);
    if (!s) return;
    this.sessions.delete(id);
    this.#unwatch(s);
    if (s.known) this.#say();
  }

  async #answer(s, { id, call, args = [] }) {
    if (!s.known) { s.known = true; this.#say(); this.onJoin(); }
    try {
      const fn = { watch: (...a) => this.#watch(s, ...a), unwatch: () => this.#unwatch(s), subscribe: (...a) => this.#subscribe(s, ...a), unsubscribe: () => this.#unsubscribe(s) }[call] ?? (Object.hasOwn(this.commands, call) && this.commands[call]);
      if (!fn) throw new Error('Cette version de BWO Vibe ne sait pas faire ça : mets-la à jour sur ton PC.');
      s.link.send({ id, value: await fn(...args) });
    } catch (e) { s.link.send({ id, error: e.message }); }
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

  /** Every event of the app goes through here. */
  forward(type, payload) {
    if (type === 'pane') this.#tell(payload);
    if (type === 'paneGone') this.told.delete(payload.paneId);
    if (type === 'pane' || type === 'paneGone') for (const s of this.sessions.values()) if (s.known) s.link.send({ event: type, payload });
    if (type === 'files') { // any file of the project: worth a message only when the creations to judge changed
      const known = [...this.sessions.values()].filter((s) => s.known);
      if (!known.length) return;
      const list = this.commands.reviews(payload.projectId), key = JSON.stringify(list);
      for (const s of known) if (s.reviews.get(payload.projectId) !== key) { s.reviews.set(payload.projectId, key); s.link.send({ event: 'reviews', payload: { projectId: payload.projectId, reviews: list } }); }
    }
    if (type === 'data') for (const s of this.sessions.values()) {
      const w = s.watch;
      if (w?.paneId !== payload.paneId) continue;
      w.late += payload.data;
      if (!w.reading) w.timer ??= setTimeout(() => this.#flush(s, w), 80);
    }
  }
}
