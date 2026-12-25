// Talks to Roblox Studio through its built-in MCP server, and runs `rojo serve` for code sync.
import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { STUDIO_MCP, tools, killTree, run } from './tools.js';
import { readRojo } from './store.js';
import { slug } from './projects.js';

class StudioClient {
  #proc = null; #ready = null; #pending = new Map(); #id = 0;

  #start() {
    if (this.#ready) return this.#ready;
    const proc = this.#proc = spawn('cmd.exe', ['/d', '/c', STUDIO_MCP], { windowsHide: true });
    const lost = () => {
      if (this.#proc !== proc) return;
      for (const p of this.#pending.values()) p.reject(new Error('Connexion à Roblox Studio perdue'));
      this.#pending.clear(); this.#proc = this.#ready = null;
    };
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
    this.#ready.catch(() => this.stop());
    return this.#ready;
  }
  #send(method, params, timeout) {
    const id = ++this.#id;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.#pending.delete(id); reject(new Error('Roblox Studio ne répond pas')); }, timeout);
      const done = (fn) => (v) => { clearTimeout(t); fn(v); };
      this.#pending.set(id, { resolve: done(resolve), reject: done(reject) });
      this.#proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }
  async call(name, args = {}, timeout = 30000) {
    if (!fs.existsSync(STUDIO_MCP)) throw new Error("Roblox Studio n'est pas installé sur cet ordinateur.");
    await this.#start();
    const res = await this.#send('tools/call', { name, arguments: args }, timeout);
    const text = (res.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    if (res.isError) throw new Error(text || 'Erreur de Roblox Studio');
    return { text, image: res.content?.find((c) => c.type === 'image') };
  }
  stop() { const p = this.#proc; this.#proc = this.#ready = null; killTree(p?.pid); }
}

export const studio = new StudioClient();

let last = [];
export async function listStudios() {
  try { last = JSON.parse((await studio.call('list_roblox_studios', {}, 8000)).text).studios ?? []; } catch { last = []; }
  return last;
}
export const knownStudios = () => last;

const bare = (s) => slug(String(s).replace(/\.rbxlx?$/i, '').replace(/\s*\(.*\)$/, '')).toLowerCase();
const keyOf = (s) => (s.placeId ? `place:${s.placeId}` : `nom:${s.file ?? s.name}`);

/** The open Studio window that belongs to this project: the one the user linked, else the one with the same name. */
export function studioFor(project, studios = last) {
  if (project.place) return studios.find((s) => keyOf(s) === project.place) ?? null;
  const names = new Set([bare(project.name), bare(readRojo(project.dir)?.name ?? '')].filter(Boolean));
  const same = studios.filter((s) => names.has(bare(s.name)));
  return same.length === 1 ? same[0] : null;
}
export const placeKey = keyOf;

// --- Rojo ---------------------------------------------------------------------------------------
const serving = new Map(); // project id -> { proc, port, state, log }

export function rojoStatus(id) {
  const s = serving.get(id);
  return s ? { state: s.state, port: s.port, log: s.log.slice(-1500) } : { state: 'off' };
}

export function rojoStart(project, onChange) {
  if (['on', 'starting'].includes(serving.get(project.id)?.state)) return;
  if (!tools.rojo) throw new Error("Rojo n'est pas installé.");
  const config = readRojo(project.dir);
  if (!config) throw new Error("Ce projet n'a pas de default.project.json lisible : Rojo ne sait pas quoi synchroniser.");
  const s = { port: config.servePort ?? 34872, state: 'starting', log: '' };
  s.proc = spawn(tools.rojo, ['serve', '--color', 'never'], { cwd: project.dir, windowsHide: true });
  serving.set(project.id, s);
  const read = (d) => {
    s.log = (s.log + d).slice(-8000);
    if (s.state === 'starting' && /listening/i.test(s.log)) { s.state = 'on'; onChange(); }
  };
  s.proc.stdout.on('data', read); s.proc.stderr.on('data', read);
  s.proc.on('error', (e) => { s.log += e.message; s.state = 'error'; onChange(); });
  s.proc.on('exit', () => { if (serving.get(project.id) === s) { s.state = s.stopped ? 'off' : 'error'; onChange(); } });
  onChange();
}
export function rojoStop(id) {
  const s = serving.get(id);
  if (!s) return;
  s.stopped = true;
  killTree(s.proc.pid);
}
export function stopAll() { for (const id of serving.keys()) rojoStop(id); studio.stop(); }

/** Path of the project's place file; built from the code only when it does not exist yet. */
export async function placeFile(project) {
  const dir = path.join(project.dir, 'build');
  const found = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.rbxlx?$/i.test(f)) : [];
  if (found.length) return path.join(dir, found.sort((a, b) => fs.statSync(path.join(dir, b)).mtimeMs - fs.statSync(path.join(dir, a)).mtimeMs)[0]);
  if (!tools.rojo) throw new Error("Rojo n'est pas installé.");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${slug(project.name) || 'Jeu'}.rbxl`);
  await run(tools.rojo, ['build', '-o', file], { cwd: project.dir, windowsHide: true });
  return file;
}
