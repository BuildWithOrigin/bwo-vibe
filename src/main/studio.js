// Talks to Roblox Studio through its built-in MCP server.
import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { STUDIO_MCP, killTree } from './tools.js';
import { readRojo } from './store.js';
import { slug } from './projects.js';

class StudioClient {
  #calls = 0; #proc = null; #ready = null; #pending = new Map(); #id = 0; #since = 0; #doubts = 0;

  #start() {
    if (this.#ready) return this.#ready;
    const proc = this.#proc = spawn('cmd.exe', ['/d', '/c', STUDIO_MCP], { windowsHide: true });
    this.#since = Date.now();
    const lost = () => { if (this.#proc === proc) this.#forget(); };
    proc.on('exit', lost); proc.on('error', lost); proc.stdin.on('error', lost);
    proc.stderr.resume();
    let buf = '';
    proc.stdout.setEncoding('utf8').on('data', (d) => {
      buf += d;
      for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
        let msg; try { msg = JSON.parse(buf.slice(0, i)); } catch { continue; }
        const p = this.#pending.get(msg.id);
        if (!p) continue;
        this.#pending.delete(msg.id);
        msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
      }
    });
    this.#ready = this.#send('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'bwo-vibe', version: '1' } }, 15000)
      .then(() => { proc.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n'); });
    this.#ready.catch(() => { if (this.#proc === proc) this.stop(); }); // another may have been started since
    return this.#ready;
  }
  #send(method, params, timeout) {
    const id = ++this.#id;
    return new Promise((resolve, reject) => {
      if (!this.#proc) return reject(new Error('Connexion à Roblox Studio perdue')); // stopped meanwhile
      const t = setTimeout(() => { this.#pending.delete(id); reject(new Error('Roblox Studio ne répond pas')); }, timeout);
      const done = (fn) => (v) => { clearTimeout(t); fn(v); };
      this.#pending.set(id, { resolve: done(resolve), reject: done(reject) });
      this.#proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }
  async call(name, args = {}, timeout = 30000) {
    if (!fs.existsSync(STUDIO_MCP)) throw new Error("Roblox Studio n'est pas installé sur cet ordinateur.");
    const counts = name !== 'list_roblox_studios';
    if (counts) this.#calls++;
    let res;
    try { await this.#start(); res = await this.#send('tools/call', { name, arguments: args }, timeout); } finally { if (counts) this.#calls--; }
    const text = (res.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    if (res.isError) throw new Error(text || 'Erreur de Roblox Studio');
    return { text, image: res.content?.find((c) => c.type === 'image') };
  }
  /** Something is being done in Studio: a picture sent to Roblox, a test started… */
  get busy() { return this.#calls > 0; }
  #forget() {
    const waiting = [...this.#pending.values()];
    this.#pending.clear(); this.#proc = this.#ready = null;
    for (const p of waiting) p.reject(new Error('Connexion à Roblox Studio perdue'));
  }
  stop() { const p = this.#proc; this.#forget(); if (p) { killTree(p.pid); p.kill(); } }
  /**
   * Whether Studio's server just showed a window. One that shows none may be stuck, or tied to a Studio closed or updated since: it never recovers by itself.
   * A new one is then started at the next call, less and less often, since Studio may simply be closed.
   */
  heard(windows) {
    if (windows) { this.#doubts = 0; return; }
    if (!this.#proc || this.#pending.size || Date.now() - this.#since < Math.min(300000, 30000 * 2 ** this.#doubts)) return;
    this.#doubts++;
    this.stop();
  }
}

export const studio = new StudioClient();

let last = [], asking = null;
/** The open Studio windows. Asked for by several at once: one call for all. */
export function listStudios() {
  const mine = asking ??= (async () => {
    let list = [];
    try { list = JSON.parse((await studio.call('list_roblox_studios', {}, 8000)).text).studios ?? []; } catch { /* Studio closed, or its server stuck */ }
    if (asking !== mine) return list; // reconnected meanwhile: this answer is the old server's
    asking = null;
    studio.heard(list.length > 0);
    return last = list;
  })();
  return mine;
}
export const knownStudios = () => last;

const bare = (s) => slug(String(s).replace(/\.rbxlx?$/i, '').replace(/\s*\(.*\)$/, '')).toLowerCase();
export const sameName = (a, b) => bare(a) === bare(b);
const keyOf = (s) => (s.placeId ? `place:${s.placeId}` : `nom:${s.file ?? s.name}`);

/** The open Studio window that belongs to this project: the one the user linked, else the one with the same name. */
export function studioFor(project, studios = last) {
  if (project.place) {
    const linked = studios.find((s) => keyOf(s) === project.place);
    if (linked || !project.place.startsWith('nom:')) return linked ?? null;
    // Linked as a file, then published: Studio now knows the same window by its place.
    const published = studios.filter((s) => s.placeId && (sameName(s.name, project.place.slice(4)) || bare(s.name) === bare(project.name ?? '')));
    return published.length === 1 ? published[0] : null;
  }
  const names = new Set([bare(project.name), bare(readRojo(project.dir)?.name ?? '')].filter(Boolean));
  const same = studios.filter((s) => names.has(bare(s.name)));
  return same.length === 1 ? same[0] : null;
}
export const placeKey = keyOf;

/** Looks for the project's window, and remembers its published place to open it again later. */
export async function findStudio(project, studios) {
  const s = studioFor(project, studios ?? await listStudios());
  if (!s) return s;
  project.online = s.placeId && s.universeId ? { placeId: s.placeId, universeId: s.universeId } : undefined;
  if (project.place && s.placeId) project.place = keyOf(s); // published since
  windows.set(project.id, { id: s.id, published: !!s.placeId });
  return s;
}
const windows = new Map(); // project id -> its window when last seen

/** Starts Studio's server again, for the user who sees no window, and finds the project's own. @param taken (window) -> true for another project's ; @param gentle refuses, the only way it throws, rather than cutting what is being done in Studio */
export async function reconnect(project, { taken = () => false, wait = 1500, patience = 9000, gentle = false } = {}) {
  if (gentle && studio.busy) throw new Error('Une action est en cours dans Studio, peut-être pour un autre projet : réessaie dans un instant.');
  studio.stop();
  asking = null;
  const end = Date.now() + patience;
  let studios = await listStudios();
  // A server just started takes a moment to find the open windows.
  while (!studios.length && fs.existsSync(STUDIO_MCP) && Date.now() < end) { await new Promise((r) => { setTimeout(r, wait); }); studios = await listStudios(); }
  if (!studioFor(project, studios)) {
    // Published under another name: only its window tells. Followed only because the user asks.
    const before = windows.get(project.id), same = before && !before.published && studios.find((s) => s.id === before.id && s.placeId);
    if (same && !taken(same)) project.place = keyOf(same);
  }
  await findStudio(project, studios);
}

/** What opens the project's own window: its published place, else its local file. Null when only the user knows, or when that file is already open. */
export function windowOf(project) {
  const { online, place } = project;
  if (online && (!place || place === `place:${online.placeId}`)) return `roblox-studio:1+task:EditPlace+placeId:${online.placeId}+universeId:${online.universeId}`;
  const file = localPlace(project);
  return file && !fs.existsSync(`${file}.lock`) && studioFor(project, [{ name: path.basename(file) }]) ? file : null;
}

const opening = new Set(); // projects whose window was opened and has not been seen yet
/** The project's window, opened first if need be. Other projects keep theirs. @param open (address or file) -> void */
export async function openStudio(project, open, { find = findStudio, wait = 40000, step = 3000 } = {}) {
  let s = await find(project);
  if (!s) {
    if (!opening.has(project.id)) {
      const target = windowOf(project);
      if (!target) throw new Error('L’app ne sait pas quelle place ouvrir pour ce projet. Demande à l’utilisateur de l’ouvrir et de la relier dans l’onglet « Mon jeu », et continue sans Studio en attendant.');
      opening.add(project.id);
      try { await open(target); } catch (e) { opening.delete(project.id); throw e; }
    }
    for (const end = Date.now() + wait; !s && Date.now() < end; s = await find(project)) await new Promise((r) => { setTimeout(r, step); });
    if (!s) throw new Error('La fenêtre Studio de ce projet a été ouverte, mais l’app ne la voit pas encore. Rappelle open_studio une fois ; si rien ne change, demande à l’utilisateur de regarder Studio (connexion, « Enable Studio as MCP server »), et continue sans Studio en attendant.');
  }
  opening.delete(project.id);
  return s;
}

function localPlace(project) {
  const dir = path.join(project.dir, 'build');
  const found = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.rbxlx?$/i.test(f)).map((f) => path.join(dir, f)) : [];
  return found.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
}
const EMPTY = 'PHJvYmxveCGJ/w0KGgoAAAAAAAAAAAAAAAAAAAAAAABQUk5UBgAAAAUAAAAAAAAAUAAAAAAARU5EAAAAAAAJAAAAAAAAADwvcm9ibG94Pg=='; // a place with nothing in it
/** Path of the project's place file; an empty one is made when there is none yet, the sync then fills it. */
export function placeFile(project) {
  const known = localPlace(project);
  if (known) return known;
  const dir = path.join(project.dir, 'build'), file = path.join(dir, `${slug(project.name) || 'Jeu'}.rbxl`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, Buffer.from(EMPTY, 'base64'));
  return file;
}
