// The project's documents: the .md files of notes/, that the user, their agents, their phone and their friends may all change.
import fs from 'node:fs';
import path from 'node:path';
import { inside } from './store.js';

function noteFile(project, name) {
  if (!/^[^\\/:*?"<>|]+\.md$/.test(name)) throw new Error('Nom de note invalide');
  return inside(project.dir, path.join('notes', name));
}
export function listNotes(project) { const dir = path.join(project.dir, 'notes'); return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')) : []; }
export const readNote = (project, name) => fs.readFileSync(noteFile(project, name), 'utf8');
/** `before`: the text this one was made from. What changed on the disk since is kept. Returns the text written. */
export function writeNote(project, name, text, before) {
  const file = noteFile(project, name);
  text = String(text);
  if (before !== undefined && fs.existsSync(file)) text = merge(before, text, fs.readFileSync(file, 'utf8'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return text;
}
// Windows sees « Idee.md » and « idee.md » as one file: open the existing note, never empty it.
export function createNote(project, name) { const known = listNotes(project).find((n) => n.toLowerCase() === name.toLowerCase()); if (!known) writeNote(project, name, ''); return known ?? name; }

export const lf = (text) => text.replaceAll('\r\n', '\n');

/** For each line of a, its place in b, or -1. */
function match(a, b) {
  const at = Array(a.length).fill(-1);
  let from = 0, endA = a.length, endB = b.length;
  while (from < endA && from < endB && a[from] === b[from]) { at[from] = from; from++; }
  while (endA > from && endB > from && a[endA - 1] === b[endB - 1]) at[--endA] = --endB;
  const n = endA - from, m = endB - from;
  if (n * m > 2e7) return at; // shortcut: two huge rewrites count as wholly different and are both kept, find a leaner diff if notes get that long
  const long = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1)); // the longest run of common lines from there on
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) long[i][j] = a[from + i] === b[from + j] ? long[i + 1][j + 1] + 1 : Math.max(long[i + 1][j], long[i][j + 1]);
  for (let i = 0, j = 0; i < n && j < m;) if (a[from + i] === b[from + j]) at[from + i++] = from + j++; else if (long[i + 1][j] >= long[i][j + 1]) i++; else j++;
  return at;
}
/** Two versions of a text brought together line by line. Lines changed on both sides are kept twice: nobody's words are lost. base: what both started from, if known. */
export function merge(base, mine, theirs) {
  const [m, t] = [mine, theirs].map((x) => lf(x).split('\n'));
  const both = (at) => m.filter((_, i) => at[i] >= 0);
  if (base === undefined && !mine.trim()) return lf(theirs);
  if (base === undefined && !theirs.trim()) return lf(mine);
  const b = base === undefined ? both(match(m, t)) : lf(base).split('\n');
  const inM = match(b, m), inT = match(b, t), out = [], same = (x, y) => x.length === y.length && x.every((l, i) => l === y[i]);
  let i = 0, j = 0, k = 0;
  for (let n = 0; n <= b.length; n++) {
    const end = n === b.length;
    if (!end && (inM[n] < 0 || inT[n] < 0)) continue;
    const old = b.slice(i, n), a = m.slice(j, end ? undefined : inM[n]), c = t.slice(k, end ? undefined : inT[n]);
    out.push(...(same(a, old) ? c : same(c, old) || same(a, c) ? a : [...a, ...c]));
    if (!end) { out.push(b[n]); i = n + 1; j = inM[n] + 1; k = inT[n] + 1; }
  }
  return out.join('\n');
}
