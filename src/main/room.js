// The rooms of the relay (relay/): one side waits in it, the others join with the same secret, and each pair talks through an encrypted link.
import { Link, roomOf } from '../phone/link.js';

const PING = 45000;
const MAX = 3.9e6; // the relay cuts the whole line on a message over 4 MB

/** A connection that comes back by itself. For subclasses: opened(ws), heard(ws, data), closed(), changed(), and why(code) -> the state after a refusal. */
class Line {
  state = 'arret'; tries = 0;
  constructor(relay, side) { this.relay = relay; this.side = side; }
  changed() {}
  why() {}
  say(state = this.state) { this.state = state; this.changed(); }

  start(secret) { this.stop(); this.secret = secret; this.#connect(); }
  stop() { this.secret = this.attempt = null; clearTimeout(this.retry); this.#drop('arret'); }

  async #connect() {
    const attempt = this.attempt = {}, room = await roomOf(this.secret);
    if (this.attempt !== attempt) return; // stopped or started again meanwhile
    if (this.state === 'arret') this.say('connexion');
    const ws = this.ws = new WebSocket(`${this.relay.replace(/^http/, 'ws')}/r/${room}?side=${this.side}`);
    ws.binaryType = 'arraybuffer';
    let heard = true;
    const mine = (fn) => (e) => { if (this.ws === ws) fn(e); };
    ws.onopen = mine(() => {
      // A connection cut without a word (sleep, Wi-Fi) shows by its silence.
      this.beat = setInterval(() => { if (!heard) return this.#lost(); heard = false; ws.send('ping'); }, PING);
      this.opened(ws);
    });
    ws.onclose = mine(({ code }) => this.#lost(code));
    ws.onmessage = mine(({ data }) => { heard = true; if (data !== 'pong') this.heard(ws, data); });
  }
  #lost(code) {
    this.#drop(this.why(code) ?? 'connexion');
    this.retry = setTimeout(() => this.#connect(), Math.min(60000, 1000 * 2 ** this.tries++) * (0.75 + Math.random() / 2));
  }
  #drop(state) {
    const ws = this.ws;
    this.ws = null;
    clearInterval(this.beat);
    try { ws?.close(); } catch { /* already gone */ }
    this.closed();
    this.say(state);
  }
}

/** The side that waits. For subclasses: commandOf(session, name) -> function ; entered(session), once it has proved it knows the secret ; left(session) */
export class Host extends Line {
  sessions = new Map();
  constructor(relay) { super(relay, 'pc'); }
  entered() {}
  left() {}
  known() { return [...this.sessions.values()].filter((s) => s.known); }

  opened() { this.tries = 0; this.say('pret'); }
  closed() { for (const id of [...this.sessions.keys()]) this.#leave(id); }
  heard(ws, data) {
    if (typeof data !== 'string') return this.sessions.get(new DataView(data).getUint32(0))?.link.read(new Uint8Array(data, 4));
    const { open, close } = JSON.parse(data);
    if (open !== undefined) this.#welcome(ws, open);
    if (close !== undefined) this.#leave(close);
  }

  #welcome(ws, id) {
    const send = (bytes) => {
      if (this.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
      const frame = new Uint8Array(4 + bytes.length);
      new DataView(frame.buffer).setUint32(0, id);
      frame.set(bytes, 4);
      ws.send(frame);
    };
    const s = { known: false };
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
    this.left(s);
    if (s.known) this.say();
  }
  async #answer(s, { id, call, args = [] }) {
    if (!s.known) { s.known = true; this.say(); this.entered(s); }
    try {
      const fn = this.commandOf(s, call);
      if (!fn) throw new Error('Cette version de BWO Vibe ne sait pas faire ça : mets-la à jour sur ton PC.');
      const value = await fn(...args);
      if (Buffer.byteLength(JSON.stringify(value) ?? '') > MAX) throw new Error('Trop lourd pour le téléphone : ouvre-le sur le PC.');
      s.link.send({ id, value });
    } catch (e) { s.link.send({ id, error: e.message }); }
  }
}

const REFUSALS = { 4404: 'absent', 4429: 'plein' }; // relay/worker.js

/** The side that joins, from another PC. For subclasses: joined(), told(event, payload) */
export class Guest extends Line {
  #calls = new Map(); #last = 0;
  constructor(relay) { super(relay, 'phone'); }
  why(code) { return REFUSALS[code]; }

  opened(ws) {
    const l = this.link = new Link(this.secret, 'phone', (bytes) => { if (ws.readyState === WebSocket.OPEN) ws.send(bytes); }, (m) => { if (this.link === l) this.#receive(m); }, () => ws.close());
    ws.send(l.hello);
    this.joined();
  }
  heard(_ws, data) { if (typeof data !== 'string') this.link?.read(new Uint8Array(data)); }
  closed() {
    this.link = null;
    for (const { reject } of this.#calls.values()) reject(new Error('Connexion perdue.'));
    this.#calls.clear();
  }
  ask(call, ...args) {
    return new Promise((resolve, reject) => {
      if (!this.link) return reject(new Error('Connexion perdue.'));
      this.#calls.set(++this.#last, { resolve, reject });
      this.link.send({ id: this.#last, call, args });
    });
  }
  #receive({ id, value, error, event, payload }) {
    this.tries = 0; // the relay lets anyone in for an instant: only an answer means the other PC is there
    if (this.state !== 'pret') this.say('pret');
    if (id === undefined) return this.told(event, payload);
    const waiting = this.#calls.get(id);
    this.#calls.delete(id);
    if (error === undefined) waiting?.resolve(value); else waiting?.reject(new Error(error));
  }
}
