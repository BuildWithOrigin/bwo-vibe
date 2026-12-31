// What the agents did in the app itself, project by project: short, for the user to look back at. Kept out of the project, where agents write.
import fs from 'node:fs';
import path from 'node:path';
import { readJson, writeJson } from './store.js';

const KEPT = 100;

export class Journal {
  /** @param changed (projectId) -> void */
  constructor(userData, changed = () => {}) { this.root = path.join(userData, 'journal'); this.changed = changed; }
  #file(id) { return path.join(this.root, `${path.basename(id)}.json`); }
  /** [{ at, agent, text }], the latest first. */
  list(id) { return readJson(this.#file(id), []); }
  add(id, agent, text) { writeJson(this.#file(id), [{ at: Date.now(), agent, text: text.slice(0, 200) }, ...this.list(id)].slice(0, KEPT)); this.changed(id); }
  forget(id) { fs.rmSync(this.#file(id), { force: true }); }
}
