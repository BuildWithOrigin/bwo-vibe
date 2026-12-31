import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { readJson, readRojo, writeJson } from './store.js';

export const slug = (name) => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

const BASE_PORT = 34900;

export class Projects {
  constructor(userData, documents, template) {
    this.file = path.join(userData, 'etat.json');
    this.template = template;
    this.state = readJson(this.file, {});
    this.isNew = !this.state.projects; // first start on this computer
    this.state.projects ??= [];
    this.state.presets ??= [];
    this.state.accounts ??= []; // Claude accounts besides the main one: { id, name }
    this.state.forgotten ??= {}; // folder -> id, so that a project added again finds its history
    this.state.settings = { projectsDir: path.join(documents, 'BWO Vibe'), model: 'opus', visualModel: 'chatgpt', account: '', mode: '', fontSize: 13, theme: 'auto', autoRelay: false, spawn: true, agentApp: true, ...this.state.settings };
    // Until 0.5.0 the light theme was saved for everyone, chosen or not: it gives way once to the computer's.
    if (!this.state.themeAuto && this.state.settings.theme === 'clair') this.state.settings.theme = 'auto';
    this.state.themeAuto = true;
  }
  /** Folder of a Claude account; undefined for the main one, which keeps Claude Code's own. */
  accountDir(id) {
    if (!id) return;
    if (!this.state.accounts.some((a) => a.id === id)) throw new Error('Ce compte Claude n’existe plus.');
    return path.join(path.dirname(this.file), 'comptes', id);
  }
  save() { writeJson(this.file, this.state); }
  /** For what happens by itself, where nobody could be told: tried again until it is written. */
  saveSoon() { clearTimeout(this.saving); try { this.save(); } catch { this.saving = setTimeout(() => this.saveSoon(), 2000); this.saving.unref?.(); } }
  get(id) {
    const p = this.state.projects.find((x) => x.id === id);
    if (!p) throw new Error('Projet introuvable');
    return p;
  }
  list() { return this.state.projects.map((p) => ({ ...p, missing: !fs.existsSync(p.dir) })); }

  add(dir) {
    dir = path.resolve(dir);
    const known = this.state.projects.find((p) => p.dir.toLowerCase() === dir.toLowerCase());
    if (known) return known;
    const rojo = readRojo(dir) ?? {};
    const project = { id: this.state.forgotten[dir.toLowerCase()] ?? randomUUID(), port: rojo.servePort, name: rojo.name || path.basename(dir), dir, panes: [], createdAt: Date.now() };
    this.state.projects.unshift(project);
    this.save();
    return project;
  }

  create(name, parent = this.state.settings.projectsDir) {
    name = String(name).trim();
    const folder = slug(name);
    if (!folder) throw new Error('Donne un nom avec au moins une lettre ou un chiffre.');
    const dir = path.join(parent, folder);
    if (fs.existsSync(dir) && fs.readdirSync(dir).length) throw new Error(`Le dossier ${dir} existe déjà et n'est pas vide.`);
    const used = new Set(this.state.projects.map((p) => p.port));
    let port = BASE_PORT;
    while (used.has(port)) port++;
    const copy = (from, to) => {
      fs.mkdirSync(to, { recursive: true });
      for (const e of fs.readdirSync(from, { withFileTypes: true })) {
        const src = path.join(from, e.name), dst = path.join(to, e.name.replace(/^dot_/, '.'));
        if (e.isDirectory()) copy(src, dst);
        else fs.writeFileSync(dst, fs.readFileSync(src, 'utf8').replaceAll('__NAME__', folder).replaceAll('"__PORT__"', String(port)));
      }
    };
    copy(this.template, dir);
    delete this.state.forgotten[path.resolve(dir).toLowerCase()]; // a new game does not inherit an old one's history
    const project = this.add(dir);
    Object.assign(project, { name, port });
    this.save();
    return project;
  }

  update(id, patch) {
    Object.assign(this.get(id), patch);
    this.save();
  }
  /** Forgets the project; its folder is left untouched. */
  forget(id) {
    this.state.forgotten[this.get(id).dir.toLowerCase()] = id;
    this.state.projects = this.state.projects.filter((p) => p.id !== id);
    this.save();
  }
}
