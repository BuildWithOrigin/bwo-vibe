import fs from 'node:fs';
import path from 'node:path';

export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

export function readJson(file, fallback) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return fallback; }
  try { return JSON.parse(text.replace(/^\uFEFF/, '')); } catch {
    // Never overwrite an unreadable file: set it aside.
    fs.renameSync(file, `${file}.illisible-${Date.now()}`);
    return fallback;
  }
}

/** A JSON file with comments and trailing commas, accepted like Rojo does. */
export const looseJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
  .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '$1').replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, '$1'));

/** The project's Rojo file, which belongs to the user: never written. */
export function readRojo(dir) { try { return looseJson(path.join(dir, 'default.project.json')); } catch { return null; } }

/** Absolute path of `rel` inside `root`; throws if it escapes, symlinks and junctions included. */
export function inside(root, rel) {
  const abs = path.resolve(root, rel);
  const isIn = (base, p) => { const r = path.relative(base, p); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
  if (!isIn(path.resolve(root), abs)) throw new Error(`Chemin hors du projet : ${rel}`);
  let existing = abs;
  while (!fs.existsSync(existing)) existing = path.dirname(existing);
  if (!isIn(fs.realpathSync(root), fs.realpathSync(existing))) throw new Error(`Chemin hors du projet : ${rel}`);
  return abs;
}

export const slash = (p) => p.split(path.sep).join('/');
