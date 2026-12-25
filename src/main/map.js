// The game's map, read from its Luau code. Agents tag a file with: --@systeme Catégorie / Nom
import fs from 'node:fs';
import path from 'node:path';
import { walk } from './assets.js';

const TAG = /^--\s*@syst[eè]me\s+([^/\r\n]+?)\s*\/\s*([^\r\n]+?)\s*$/m;

export function readSystem(rel, code) {
  const tag = code.slice(0, 4000).match(TAG);
  const base = path.basename(rel).replace(/\.(server|client)?\.?luau?$/i, '');
  const file = base === 'init' ? path.basename(path.dirname(rel)) : base;
  const uses = new Set();
  for (const [, arg] of code.matchAll(/\brequire\s*\(([^)\n]*(?:\([^)\n]*\))?[^)\n]*)\)/g)) {
    const names = arg.match(/[A-Za-z_]\w*/g);
    if (names) uses.add(names.at(-1));
  }
  return { file, path: rel, category: tag?.[1] ?? 'À trier', name: tag?.[2] ?? file, lines: code.split('\n').length, uses: [...uses].filter((u) => u !== file) };
}

export function readMap(project) {
  const systems = [];
  walk(project.dir, (abs, rel) => {
    if (!/\.luau?$/i.test(rel) || /(^|\/)(tests?|_index)\/|\.spec\.luau?$/i.test(rel)) return;
    systems.push(readSystem(rel, fs.readFileSync(abs, 'utf8')));
  });
  const known = new Set(systems.map((s) => s.file));
  for (const s of systems) s.uses = s.uses.filter((u) => known.has(u));
  return systems;
}
