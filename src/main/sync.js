// Sends the project's code to Roblox Studio as it is written, like `rojo serve`: a local server that src/studio/plugin.lua, inside Studio, asks for what changed.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { readTree } from './tree.js';
import { knownStudios, listStudios, sameName, studioFor } from './studio.js';

export const PORT = 34870; // written in the plugin: one server for all the projects, the plugin says which place it is in
const HOLD = 20000; // how long a plugin that is up to date waits for news
const PLUGIN = path.join(import.meta.dirname, '../studio/plugin.lua');

export class Sync {
  #on = new Map(); // project id -> { project, tree, models, skipped, error, watcher, timer, again, windows, waiting }
  #server = null; #listening; #listed = 0; #fresh = false;

  /** @param remember (projectId, changes) -> void ; @param changed (projectId) -> void */
  constructor({ remember, changed, port = PORT, hold = HOLD, plugins = path.join(process.env.LOCALAPPDATA ?? '', 'Roblox', 'Plugins') }) {
    Object.assign(this, { remember, changed, port, hold, plugins });
  }

  async start(project) {
    if (this.#on.has(project.id) && this.#server) return this.#server.then(() => {});
    this.stop(project.id);
    const s = { project, windows: new Map(), waiting: new Set() };
    this.#on.set(project.id, s);
    try {
      this.#install();
      this.#server ??= this.#listen();
      await this.#server;
    } catch (e) { this.#on.delete(project.id); throw e; }
    if (this.#on.get(project.id) !== s) return; // stopped meanwhile
    this.#watch(s);
    this.changed(project.id);
  }
  /** Starts from scratch, server included if it fell. */
  async restart(project) { this.stop(project.id); await this.start(project); }

  /** Reads the files, then follows them. A watch can fall (folder moved, drive unplugged): it is set again until it holds. */
  #watch(s) {
    if (this.#on.get(s.project.id) !== s) return;
    const again = () => { s.watcher?.close(); s.watcher = undefined; clearTimeout(s.again); s.again = setTimeout(() => this.#watch(s), 3000); };
    try {
      s.watcher = fs.watch(s.project.dir, { recursive: true }, (_e, file) => {
        if (/^(\.git|\.bwo|node_modules)([\\/]|$)/.test(file ?? '')) return;
        clearTimeout(s.timer);
        s.timer = setTimeout(() => this.#read(s), 100);
      });
      s.watcher.on('error', again);
    } catch { again(); }
    this.#read(s);
  }

  stop(id) {
    const s = this.#on.get(id);
    if (!s) return;
    this.#on.delete(id);
    clearTimeout(s.timer); clearTimeout(s.again);
    s.watcher?.close();
    for (const wake of s.waiting) wake();
    this.changed(id);
  }

  close() {
    for (const id of [...this.#on.keys()]) this.stop(id);
    this.#server?.then((server) => { server.closeAllConnections(); server.close(); }, () => {});
    this.#server = this.#listening = null;
  }

  status(id) {
    const s = this.#on.get(id);
    if (!s) return { state: 'off' };
    const places = [...s.windows.values()].filter((w) => w.busy || Date.now() - w.at < 6000).map(({ name, ask, problems }) => ({ name, ask, problems }));
    return { state: 'on', error: s.error, skipped: s.skipped, places, fresh: this.#fresh };
  }

  /** The user agrees that the files replace what these places hold. */
  accept(id) {
    const s = this.#on.get(id);
    for (const w of s?.windows.values() ?? []) if (w.ask) { w.agreed = true; w.ask = undefined; }
    for (const wake of s?.waiting ?? []) wake();
  }

  #read(s) {
    clearTimeout(s.timer); // one reading ahead at a time
    if (this.#on.get(s.project.id) !== s) return;
    const before = s.tree?.hash, error = s.error;
    try { Object.assign(s, readTree(s.project.dir), { error: undefined }); } catch (e) {
      // Studio keeps the last code that could be read whole: a file being written must not look deleted.
      s.error = e.code ? `Fichier illisible : ${e.message}` : e.message;
      if (e.code) s.timer = setTimeout(() => this.#read(s), 1000);
    }
    if (s.tree?.hash !== before) for (const wake of s.waiting) wake();
    if (s.error !== error) this.changed(s.project.id);
  }

  #install() {
    const file = path.join(this.plugins, 'BWO-Vibe.lua'), text = fs.readFileSync(PLUGIN, 'utf8').replace('__PORT__', this.port);
    if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return;
    fs.mkdirSync(this.plugins, { recursive: true });
    fs.writeFileSync(file, text);
    this.#fresh = true; // a Studio already open only sees it once reopened
  }

  #listen() {
    const server = http.createServer(async (req, res) => {
      const reply = (code, body = {}) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
      try {
        // The project's code must not be readable by a web page (DNS rebinding, cross-site requests).
        if (![`127.0.0.1:${this.port}`, `localhost:${this.port}`].includes(req.headers.host) || req.headers.origin) return reply(403);
        const model = req.method === 'GET' && /^\/model\/(\w+)$/.exec(req.url)?.[1];
        const file = model && [...this.#on.values()].map((s) => s.models?.get(model)).find(Boolean);
        if (file) { const data = fs.readFileSync(file); res.writeHead(200, { 'content-type': 'application/octet-stream' }); return res.end(data); }
        if (req.method !== 'POST' || req.url !== '/sync') return reply(404);
        let body = '';
        for await (const chunk of req.setEncoding('utf8')) if ((body += chunk).length > 1e6) return reply(413);
        reply(200, await this.#answer(JSON.parse(body), res));
      } catch { if (!res.headersSent) reply(400); }
    });
    return new Promise((resolve, reject) => {
      server.on('close', () => { if (this.#listening === server) this.#server = null; }); // the next start opens it again
      server.on('error', (e) => { this.#server = null; reject(new Error(['EADDRINUSE', 'EACCES'].includes(e.code) ? `Le port ${this.port} est déjà pris par un autre programme : la synchro ne peut pas démarrer.` : e.message)); });
      server.listen(this.port, '127.0.0.1', () => { this.port = server.address().port; this.#listening = server; resolve(server); });
    });
  }

  /** The project a Studio window belongs to, by the same rules as the agents' Studio tools. */
  async #owner({ placeId, name }) {
    if (!this.#on.size) return null;
    if (Date.now() - this.#listed > 10000) { this.#listed = Date.now(); await listStudios(); }
    const same = (x) => (placeId ? x.placeId === placeId : !x.placeId && sameName(x.name, name));
    // Studio's MCP server may be off: the window is then judged by what it says of itself.
    const studios = knownStudios().some(same) ? knownStudios() : [{ name, placeId: placeId || undefined }];
    return [...this.#on.values()].find((s) => { const own = studioFor(s.project, studios); return own && same(own); }) ?? null;
  }

  async #answer({ window, placeId, name, project, seen, ask, problems = [] }, res) {
    const s = await this.#owner({ placeId, name });
    if (!s?.tree) return { wait: 3 };
    const id = s.project.id, key = placeId ? `place:${placeId}` : `nom:${name}`;
    if (project !== id) seen = ask = undefined;
    const before = s.windows.get(window), w = { name, ask, problems, agreed: before?.agreed, busy: true, at: Date.now() };
    s.windows.set(window, w);
    // Filled from the files once: its scripts may be brought up to date without asking when it opens again.
    if (seen && s.project.synced !== key) this.remember(id, { synced: key });
    if (JSON.stringify([before?.ask, before?.problems]) !== JSON.stringify([ask, problems]) || !before) this.changed(id);
    const settled = () => seen === s.tree.hash || (ask && !w.agreed);
    if (settled()) await new Promise((resolve) => {
      const wake = () => { clearTimeout(timer); s.waiting.delete(wake); resolve(); }, timer = setTimeout(wake, this.hold);
      s.waiting.add(wake);
      res.on('close', wake); // Studio was closed
    });
    Object.assign(w, { busy: false, at: Date.now() });
    if (this.#on.get(id) !== s) return { wait: 3 };
    return settled() ? { project: id } : { project: id, tree: s.tree, agreed: !!w.agreed, known: s.project.synced === key };
  }
}
