// Claude Desktop, on the same PC, uses the app through the tools of apptools.js. Off until the user turns it on, on this PC only.
// It starts desktop-bridge.cjs, which finds the port and the key in a file of userData: nothing secret goes into its configuration.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { writeJson } from './store.js';

const NAME = 'bwo-vibe', CONFIG = 'claude_desktop_config.json', SILENCE = 40000;
export const GUEST = { id: 'claude-desktop', name: 'Claude Desktop', guest: true };
/** Tools made for an agent in its terminal: a guest has no status to show, no turn to end, and no work of its own to present. */
const NOT_HERE = new Set(['set_status', 'show_asset', 'request_review', 'render_image', 'studio_capture']);

const folders = (dir, name) => { try { return fs.readdirSync(dir).filter((d) => name.test(d)).map((d) => path.join(dir, d)); } catch { return []; } };
/** Where the Claude Desktop installed here may keep its configuration: the classic one, and those of the Microsoft Store version, which changed place over time. */
export function configFiles({ APPDATA, LOCALAPPDATA } = process.env) {
  return [
    APPDATA && path.join(APPDATA, 'Claude'),
    ...(LOCALAPPDATA ? [...folders(path.join(LOCALAPPDATA, 'Packages'), /^Claude_/i).map((d) => path.join(d, 'LocalCache', 'Roaming', 'Claude')), ...folders(path.join(LOCALAPPDATA, 'Claude-Data'), /^Claude_/i)] : []),
  ].filter((d) => d && fs.existsSync(d)).map((d) => path.join(d, CONFIG));
}

function readConfig(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return {}; throw new Error(`Impossible de lire ${file} : ${e.message}`); }
  if (!text.trim()) return {};
  const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
  let config; try { config = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { /* said below */ }
  if (!isObject(config) || (config.mcpServers !== undefined && !isObject(config.mcpServers))) throw new Error(`Le fichier de réglages de Claude Desktop est mal écrit, BWO Vibe n’y touche pas. Corrige-le, puis réessaie : ${file}`);
  return config;
}
/** Sets the app's own entry, or takes it out (undefined). Everything else stays; a copy is made first. */
export function setEntry(file, entry) {
  const config = readConfig(file), { [NAME]: before, ...others } = config.mcpServers ?? {};
  if (JSON.stringify(before) === JSON.stringify(entry)) return;
  if (fs.existsSync(file)) { file = fs.realpathSync(file); fs.copyFileSync(file, `${file}.bwo-copie`); }
  writeJson(file, { ...config, mcpServers: { ...others, ...(entry && { [NAME]: entry }) } });
}

export class Desktop {
  #key = null; #error; #seen = 0; #quiet; #run = []; #bridges = new Map(); // process -> last heard
  /**
   * @param program the app's program ; @param port () -> the local server's ; @param changed (status) ; @param ready () -> throws while the app cannot be used
   * @param open (project id, acting) -> void: before each tool ; @param openIds () -> projects open in the app
   */
  constructor({ projects, agents, userData, program, port, changed = () => {}, open = () => {}, openIds = () => [], ready = () => {}, files = configFiles }) {
    Object.assign(this, { projects, agents, program, port, changed, open, openIds, ready, files, dir: path.join(userData, 'claude-desktop') });
  }
  get #bridge() { return path.join(this.dir, 'pont.cjs'); }
  get #access() { return path.join(this.dir, 'acces.json'); }
  get #leave() { return path.join(this.dir, 'maj'); }
  get #entry() { return { command: this.program, args: [this.#bridge, this.#access], env: { ELECTRON_RUN_AS_NODE: '1' } }; }

  status() { return { installed: this.files().length > 0, on: !!this.projects.state.desktop, connected: !!this.#key && Date.now() - this.#seen < SILENCE, error: this.#error }; }

  /** To call once, when the local server is up. @param toolset the agents' own tools */
  start(toolset) {
    this.#run = toolset.filter((t) => !NOT_HERE.has(t.name));
    if (!this.projects.state.desktop) { try { fs.rmSync(this.dir, { recursive: true, force: true }); } catch { /* the key in it is dead anyway */ } return; }
    try {
      this.#allow();
      // The app may have moved. An entry taken out by hand is not put back.
      const files = this.files(), has = (f) => readConfig(f).mcpServers?.[NAME];
      if (files.some(has)) for (const f of files) setEntry(f, this.#entry); else this.#error = 'Claude Desktop n’a plus BWO Vibe dans ses réglages. Désactive puis réactive l’accès.';
    } catch (e) { this.#error = e.message; }
  }
  /** A new key each time: the one before opens nothing any more. */
  #allow() {
    this.#key = randomBytes(32).toString('base64url');
    fs.mkdirSync(this.dir, { recursive: true });
    fs.rmSync(this.#leave, { force: true });
    fs.writeFileSync(this.#bridge, fs.readFileSync(path.join(import.meta.dirname, 'desktop-bridge.cjs')));
    writeJson(this.#access, { port: this.port(), token: this.#key, tools: this.tools() });
    fs.chmodSync(this.#access, 0o600);
  }

  set(on) {
    this.#error = undefined;
    if (on) {
      const files = this.files();
      if (!files.length) throw new Error('Claude Desktop n’est pas installé sur ce PC. Installe-le et ouvre-le une fois, puis réessaie.');
      for (const f of files) readConfig(f); // all readable, before any is changed
      this.#allow();
      try { for (const f of files) setEntry(f, this.#entry); } catch (e) { this.#close(); throw e; }
      this.projects.state.desktop = true;
    } else {
      this.#close(); // first: whatever happens to the files, the door is shut
      delete this.projects.state.desktop;
      for (const f of this.files()) try { setEntry(f); } catch (e) { this.#error = e.message; }
    }
    this.projects.save();
    this.#tell();
    return this.status();
  }
  #close() { this.#key = null; this.#seen = 0; clearTimeout(this.#quiet); fs.rmSync(this.dir, { recursive: true, force: true }); }
  /** Before an update: the bridges run the program about to be replaced. Waits for them to leave, a few seconds at most; Windows' installer deals with the rest. */
  async leave(patience = 4000) {
    if (!this.#key) return;
    try { fs.writeFileSync(this.#leave, ''); } catch { return; }
    const there = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
    const pids = [...this.#bridges].filter(([, at]) => Date.now() - at < SILENCE).map(([pid]) => pid);
    for (const end = Date.now() + patience; pids.some(there) && Date.now() < end;) await new Promise((r) => { setTimeout(r, 100); });
  }
  stop() { clearTimeout(this.#quiet); }
  #tell() { this.changed(this.status()); }

  /** Whether this key is today's. Also tells that Claude Desktop is there. */
  allows(key, bridge) {
    const hash = (s) => createHash('sha256').update(String(s)).digest();
    if (!this.#key || !timingSafeEqual(hash(key ?? ''), hash(this.#key))) return false;
    const was = this.status().connected;
    this.#seen = Date.now();
    if (Number.isInteger(bridge) && bridge > 0) this.#bridges.set(bridge, this.#seen);
    clearTimeout(this.#quiet);
    this.#quiet = setTimeout(() => this.#tell(), SILENCE + 100);
    this.#quiet.unref?.();
    if (!was) this.#tell();
    return true;
  }

  #project(asked) {
    const all = this.projects.list().filter((p) => !p.missing), name = String(asked ?? '').trim().toLowerCase();
    if (!name) {
      const open = all.filter((p) => this.openIds().includes(p.id));
      if (open.length === 1) return open[0].id;
      throw new Error('Dis sur quel projet travailler (project) : regarde list_projects.');
    }
    const found = all.filter((p) => p.id === asked || p.name.toLowerCase() === name);
    if (found.length !== 1) throw new Error(found.length ? 'Plusieurs projets portent ce nom : donne l’id de list_projects.' : 'Projet inconnu : regarde list_projects.');
    return found[0].id;
  }

  tools() {
    const list = { name: 'list_projects', annotations: { readOnlyHint: true, openWorldHint: false }, description: 'Liste les jeux Roblox de l’utilisateur dans BWO Vibe. open : ouvert en ce moment dans l’app.', inputSchema: { type: 'object', properties: {} },
      run: () => JSON.stringify(this.projects.list().filter((p) => !p.missing).map(({ id, name }) => ({ id, name, open: this.openIds().includes(id) }))) };
    const project = { type: 'string', description: 'Nom ou id du projet (list_projects). Facultatif si un seul est ouvert dans l’app.' };
    return [list, ...this.#run.map((t) => ({
      name: t.name, annotations: t.annotations, description: t.description, inputSchema: { ...t.inputSchema, properties: { project, ...t.inputSchema.properties } },
      run: async (_guest, { project: asked, ...args }) => {
        const pane = { ...GUEST, projectId: this.#project(asked) };
        this.open(pane.projectId, !t.annotations?.readOnlyHint);
        try { return await t.run(pane, args); } finally { this.agents.release(pane); } // no turn to end: Studio is given back with the last call that took it
      },
    }))].map((t) => ({ ...t, run: async (...a) => { this.ready(); return t.run(...a); } }));
  }
}
