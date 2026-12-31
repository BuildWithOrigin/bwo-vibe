// The way to the PC: the code scanned there, the connection that comes back by itself, and what is asked through it.
import { toast } from './util.js';
import { Link, SECRET, roomOf } from './link.js';
import { S, kept, INSTALLED } from './state.js';

/** Set by app.js. line (): the state of the connection changed ; ready (): S was read again ; event (type, payload) */
export const on = { line() {}, ready() {}, event() {} };

// --- The code ----------------------------------------------------------------------------------------
let secret = null;
export const theSecret = () => secret;
export function readCode() {
  const code = location.hash.slice(1);
  secret ??= kept.get('code');
  if (!SECRET.test(code)) return false;
  if (!INSTALLED || !secret || kept.get('icone') !== code) keepCode(code); // an icon on the home screen gives its first code again at each start
  if (INSTALLED) kept.set('icone', code);
  history.replaceState(history.state, '', '/'); // not left in the address bar or the history
  return true;
}
function keepCode(code) { secret = code; kept.set('code', code); }
export function useCode(text) {
  const code = /(?:^|#)([\w-]{43})$/.exec(text.trim())?.[1];
  if (!code) return false;
  keepCode(code); again();
  return true;
}
/** The icon's own code stays marked as read: it must not come back by itself. */
export function forgetCode() {
  secret = null;
  kept.set('code', null);
  disconnect();
  setLine('sans');
}
addEventListener('hashchange', () => { if (SECRET.test(location.hash.slice(1)) && readCode()) again(); });

// --- The connection -----------------------------------------------------------------------------------
const BEAT = 20000;
let ws = null, link = null, tries = 0, retry, beat, leaving, lastCall = 0, ready = false;
const calls = new Map(); // id -> { resolve, reject }
let queue = []; // asked while the connection comes back
function setLine(line) { if (S.line !== line) { S.line = line; on.line(); } }

/** Starts afresh, now. */
export function again() { disconnect(); tries = 0; if (S.line !== 'absent') setLine('connexion'); connect(); }

export async function connect() {
  clearTimeout(retry);
  if (!secret) return setLine('sans');
  if (ws || document.hidden) return;
  const mine = ws = { close() {} }; // holds the place while the room is worked out
  const room = await roomOf(secret);
  if (ws !== mine) return;
  const socket = ws = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/r/${room}?side=phone`);
  socket.binaryType = 'arraybuffer';
  const l = link = new Link(secret, 'phone', (bytes) => { if (socket.readyState === WebSocket.OPEN) socket.send(bytes); }, (m) => { if (link === l) receive(m); }, () => socket.close());
  let heard = true;
  socket.onopen = () => {
    if (ws !== socket) return;
    socket.send(l.hello);
    beat = setInterval(() => { if (!heard) return lost(socket); heard = false; socket.send('ping'); }, BEAT); // cut without a word (tunnel, lift): its silence tells
    load().catch(() => {});
  };
  socket.onmessage = ({ data }) => { heard = true; if (typeof data !== 'string') l.read(new Uint8Array(data)); };
  socket.onclose = ({ code }) => lost(socket, code);
}
function lost(socket, code) {
  if (ws !== socket) return;
  disconnect();
  setLine({ 4404: 'absent', 4429: 'plein' }[code] ?? (S.line === 'absent' ? 'absent' : 'connexion'));
  retry = setTimeout(connect, Math.min(15000, 1000 * 2 ** tries++));
}
export function disconnect() {
  const socket = ws;
  ws = link = null; ready = false;
  clearInterval(beat); clearTimeout(retry); clearTimeout(leaving); leaving = undefined;
  socket?.close();
  const cut = [...calls.values()];
  calls.clear();
  for (const { reject } of cut) reject(Object.assign(new Error('Connexion perdue. Réessaie dans un instant.'), { lost: true }));
}
/** Reads everything again, in place. */
export async function load() {
  const got = await send('init');
  Object.assign(S, { api: undefined }, got);
  tries = 0; ready = true;
  const waiting = queue; queue = [];
  for (const q of waiting) q();
  setLine(null);
  on.ready();
}
// Out of sight, a phone cuts connections without a word: better to leave, and to come back when looked at. An answer on its way is waited for.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { clearTimeout(retry); if (calls.size) leaving = setTimeout(disconnect, 4000); else disconnect(); return; }
  if (leaving && ready) { clearTimeout(leaving); leaving = undefined; return void load().catch(() => {}); }
  again();
});
addEventListener('online', () => { if (!ready && !document.hidden) again(); });
addEventListener('pageshow', (e) => { if (e.persisted) again(); });

// --- What is asked --------------------------------------------------------------------------------------
function send(call, ...args) {
  return new Promise((resolve, reject) => {
    if (!link) return reject(new Error('Ton PC n’est pas connecté.'));
    calls.set(++lastCall, { resolve, reject });
    link.send({ id: lastCall, call, args });
  });
}
/** Asks the PC. While the connection comes back, the question waits for it a moment. */
export function ask(call, ...args) {
  if (ready) return send(call, ...args);
  return new Promise((resolve, reject) => {
    const go = () => { clearTimeout(timer); send(call, ...args).then(resolve, reject); };
    const timer = setTimeout(() => { queue = queue.filter((q) => q !== go); reject(new Error('Ton PC n’est pas connecté.')); }, S.line === 'absent' || S.line === 'sans' ? 0 : 8000);
    queue.push(go);
  });
}
/** Told only while connected: worth nothing later. */
export const tell = (call, ...args) => { if (ready) send(call, ...args).catch(() => {}); };
/** ask(), with failures shown. */
export const call = (...a) => ask(...a).catch((e) => { toast(e.message, true); throw e; });
export const isReady = () => ready;

function receive({ id, value, error, event, payload }) {
  if (id === undefined) return on.event(event, payload);
  const waiting = calls.get(id);
  calls.delete(id);
  if (error === undefined) waiting?.resolve(value); else waiting?.reject(new Error(error));
}
