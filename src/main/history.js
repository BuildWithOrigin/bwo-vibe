// Restore points in a private git directory: the user's own repository, if any, is never touched.
import fs from 'node:fs';
import path from 'node:path';
import { run, tools } from './tools.js';

const EXCLUDE = ['node_modules/', '.git/', '/build/', '.bwo/', '*.blend1', '*.rbxl.lock', '*.rbxlx.lock', '.env*', '*.pem', '*.key', ''].join('\n');

export class History {
  constructor(userData) { this.root = path.join(userData, 'historique'); this.queues = new Map(); }

  git(project, ...args) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
    return run(tools.git, ['--git-dir', path.join(this.root, project.id), '--work-tree', project.dir,
      '-c', 'core.autocrlf=false', '-c', 'core.longpaths=true', '-c', 'core.quotepath=false', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=NUL',
      '-c', 'user.name=BWO Vibe', '-c', 'user.email=local@bwo-vibe.invalid', ...args],
    { cwd: project.dir, env, windowsHide: true, maxBuffer: 64e6 });
  }
  /** git locks its index: one operation at a time per project. */
  queue(project, fn) {
    const next = (this.queues.get(project.id) ?? Promise.resolve()).catch(() => {}).then(fn);
    this.queues.set(project.id, next);
    return next;
  }
  async #snapshot(project, label) {
    if (!tools.git) throw new Error("Git n'est pas installé : l'historique est désactivé.");
    const dir = path.join(this.root, project.id);
    if (!fs.existsSync(path.join(dir, 'HEAD'))) {
      fs.mkdirSync(dir, { recursive: true });
      await this.git(project, 'init', '-q');
    }
    fs.mkdirSync(path.join(dir, 'info'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'info', 'exclude'), EXCLUDE);
    // Left by a git killed in the middle (power cut): a live one never holds it that long.
    const lock = path.join(dir, 'index.lock');
    if (Date.now() - (fs.statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Infinity) > 600e3) fs.rmSync(lock, { force: true });
    // A nested repository without any commit cannot be added: keep everything else.
    await this.git(project, 'add', '-A', '--ignore-errors').catch((e) => { if (!/does not have a commit checked out/.test(e.stderr)) throw e; });
    const changed = await this.git(project, 'diff', '--cached', '--name-only');
    if (!changed.stdout.trim()) return false;
    await this.git(project, 'commit', '-q', '-m', label);
    return true;
  }
  snapshot(project, label) { return this.queue(project, () => this.#snapshot(project, label)); }

  list(project) {
    return this.queue(project, async () => {
      if (!tools.git || !fs.existsSync(path.join(this.root, project.id, 'HEAD'))) return [];
      const { stdout } = await this.git(project, 'log', '-1000', '--format=%H%x1f%ct%x1f%s').catch(() => ({ stdout: '' }));
      return stdout.split('\n').filter(Boolean).map((l) => { const [sha, at, label] = l.split('\x1f'); return { sha, at: at * 1000, label }; });
    });
  }
  /** Files added since that version stay in place; the current state is saved first. */
  restore(project, sha) {
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('Version invalide');
    return this.queue(project, async () => {
      await this.#snapshot(project, 'Avant restauration');
      await this.git(project, 'checkout', sha, '--', '.');
      return this.#snapshot(project, `Restauration de la version ${sha.slice(0, 7)}`);
    });
  }
}
