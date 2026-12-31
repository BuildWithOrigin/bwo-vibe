import fs from 'node:fs';
import path from 'node:path';

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** An antivirus, a backup or another program may hold a file for a moment: a few tries, about half a second in all. */
function insist(fn, again) { for (let i = 0; ; i++) try { return fn(); } catch (e) { if (i === 5 || !again(e)) throw e; pause(20 * 2 ** i); } }
const held = (e) => ['EPERM', 'EBUSY', 'EACCES'].includes(e.code);

export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  insist(() => fs.writeFileSync(tmp, JSON.stringify(data, null, 2)), held);
  insist(() => fs.renameSync(tmp, file), held);
}

let tell = () => {};
/** @param fn (file, copy) -> void: a damaged file was set aside */
export const onDamaged = (fn) => { tell = fn; };

/** `fallback` only when there is no file yet. One that cannot be read throws: taken for empty, it would be erased by the next save. */
export function readJson(file, fallback) {
  const damaged = () => new SyntaxError('JSON');
  try {
    return insist(() => {
      const value = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
      if (!value || typeof value !== 'object' || Array.isArray(value) !== Array.isArray(fallback)) throw damaged();
      return value;
    }, (e) => e.code !== 'ENOENT'); // damaged: perhaps being written
  } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    if (!(e instanceof SyntaxError)) throw new Error(`Impossible de lire ${file} (${e.code ?? e.message}). Un autre programme le bloque peut-être : réessaie dans un instant.`);
    // Never overwrite an unreadable file: set it aside.
    const copy = `${file}.illisible-${Date.now()}`;
    insist(() => fs.renameSync(file, copy), held);
    tell(file, copy);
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
