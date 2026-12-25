// What the project contains: files found on disk + what the agents said about them (.bwo/assets.json).
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { readJson, writeJson, inside, slash } from './store.js';

export const SKIP = new Set(['node_modules', '.git', 'build', 'dist', 'Packages', 'ServerPackages', '.bwo', '.obsidian', '.claude', '__pycache__', '.vscode']);
const MAX_FILES = 20000;
const MAX_REVISION = 60e6;

export const KINDS = ['miniature', 'icone', 'image', 'modele', 'vfx', 'interface', 'charte', 'animation', 'son', 'video'];

/** Kind of asset for a project-relative path, or null when the file is not an asset. */
export function kindOf(rel) {
  const p = rel.toLowerCase();
  if (/\.vfx\.json$|(^|\/)(vfx|effets?)\/[^/]+\.json$/.test(p)) return 'vfx';
  if (/\.(glb|gltf|fbx|obj)$/.test(p)) return /(^|\/)anim/.test(p) ? 'animation' : 'modele';
  if (/\.(wav|mp3|ogg|flac)$/.test(p)) return 'son';
  if (/\.(mp4|webm)$/.test(p)) return 'video';
  if (/(^|\/)chartes?\/.*\.html$/.test(p)) return 'charte';
  if (/\.html$/.test(p)) return /(^|\/)(interfaces?|ui|ecrans?|hud)\//.test(p) ? 'interface' : null;
  if (/\.(png|jpe?g|webp|gif|svg)$/.test(p)) {
    if (/miniature|thumbnail|banni[eè]re|banner/.test(p)) return 'miniature';
    if (/ic[oô]ne?s?([^a-z]|$)/.test(p)) return 'icone';
    return 'image';
  }
  return null;
}

/** Walks the project's files, skipping generated folders and links. */
export function walk(root, visit) {
  let count = 0;
  const go = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isDirectory()) { if (!SKIP.has(e.name)) go(path.join(dir, e.name)); }
      else if (e.isFile()) { if (++count > MAX_FILES) return; visit(path.join(dir, e.name), slash(path.relative(root, path.join(dir, e.name)))); }
    }
  };
  go(root);
}

const regFile = (project) => path.join(project.dir, '.bwo', 'assets.json');
const load = (project) => readJson(regFile(project), {});
function save(project, reg) {
  writeJson(regFile(project), reg);
  const ignore = path.join(project.dir, '.bwo', '.gitignore');
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, 'revisions/\n');
}

export function listAssets(project) {
  const reg = load(project), out = [];
  walk(project.dir, (abs, rel) => {
    const known = reg[rel];
    const kind = known?.kind ?? kindOf(rel);
    if (!kind) return;
    const st = fs.statSync(abs, { throwIfNoEntry: false });
    if (!st) return;
    out.push({ name: path.basename(rel).replace(/\.vfx\.json$|\.[^.]+$/i, ''), status: 'draft', ...known, revisions: known?.revisions ?? [], path: rel, kind, size: st.size, mtime: st.mtimeMs });
  });
  return out.sort((a, b) => (b.status === 'review') - (a.status === 'review') || b.mtime - a.mtime);
}

/** Keeps a copy of the current file as a revision (one per distinct content). */
function keepRevision(project, rel, entry) {
  const abs = inside(project.dir, rel);
  if (fs.statSync(abs).size > MAX_REVISION) return;
  const data = fs.readFileSync(abs);
  const id = createHash('sha256').update(data).digest('hex').slice(0, 16);
  entry.revisions ??= [];
  if (!entry.revisions.some((r) => r.id === id)) {
    const file = `.bwo/revisions/${id}${path.extname(rel).toLowerCase()}`;
    fs.mkdirSync(path.join(project.dir, '.bwo', 'revisions'), { recursive: true });
    fs.writeFileSync(path.join(project.dir, file), data);
    entry.revisions.unshift({ id, file, at: Date.now() });
  }
  entry.current = id;
}

export function normalize(project, p) {
  const abs = inside(project.dir, p);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new Error(`Fichier introuvable dans le projet : ${p}`);
  // The name as written on disk: Windows accepts any letter case, our records do not.
  return slash(path.relative(fs.realpathSync.native(project.dir), fs.realpathSync.native(abs)));
}

/** Path and kind of a file that can be shown in Assets; throws otherwise. */
export function identify(project, p, asked) {
  const rel = normalize(project, p);
  const skipped = rel.split('/').find((s) => SKIP.has(s));
  if (skipped) throw new Error(`Le dossier ${skipped}/ n'apparaît pas dans Assets : range ce fichier dans art/.`);
  const kind = KINDS.includes(asked) ? asked : load(project)[rel]?.kind ?? kindOf(rel);
  if (!kind) throw new Error(`Type d'asset non reconnu : ${rel}`);
  return { rel, kind };
}

export function register(project, p, info = {}) {
  const { rel, kind } = identify(project, p, info.kind);
  const reg = load(project);
  const clean = Object.fromEntries(Object.entries(info).filter(([k, v]) => v !== undefined && k !== 'kind'));
  const entry = reg[rel] = { createdAt: Date.now(), ...reg[rel], ...clean, kind };
  const before = entry.current;
  keepRevision(project, rel, entry);
  // A published id or a verdict belongs to the content it was given for.
  if (before && before !== entry.current) { delete entry.robloxId; if (!info.status) entry.status = 'draft'; }
  entry.fresh = info.fresh ?? true;
  save(project, reg);
  return { path: rel, ...entry };
}

export function patch(project, rel, info) {
  const reg = load(project);
  reg[rel] = { ...(reg[rel] ?? { kind: kindOf(rel) }), ...info };
  save(project, reg);
  return { path: rel, ...reg[rel] };
}
export const entryOf = (project, rel) => load(project)[rel];

/** The creations waiting for the user's answer. Reads the records only: cheap enough to ask often. */
export function waiting(project) {
  return Object.entries(load(project)).filter(([rel, e]) => e.status === 'review' && fs.existsSync(path.join(project.dir, rel)))
    .map(([rel, { kind, name, agent, agentId, question, requestId, current }]) => ({ path: rel, kind, name: name || path.basename(rel), agent, agentId, question, requestId, current }));
}
/** The answers meant for an agent go to the one that took its task over. */
export function reassign(project, from, to) {
  const reg = load(project), mine = Object.values(reg).filter((e) => e.agentId === from);
  for (const e of mine) Object.assign(e, { agentId: to.id, agent: to.name });
  if (mine.length) save(project, reg);
}

/** True when the file still has the content the user accepted. */
export function isAccepted(project, rel) {
  const e = entryOf(project, rel);
  if (e?.status !== 'validated' || !e.current) return false;
  return createHash('sha256').update(fs.readFileSync(inside(project.dir, rel))).digest('hex').slice(0, 16) === e.current;
}

export function restoreRevision(project, rel, id) {
  register(project, rel, { fresh: false });
  if (fs.statSync(inside(project.dir, rel)).size > MAX_REVISION) throw new Error('Le fichier actuel dépasse 60 Mo et serait perdu : exporte-le, puis remplace-le à la main.');
  const rev = load(project)[rel].revisions.find((r) => r.id === id);
  if (!rev) throw new Error('Révision introuvable');
  fs.copyFileSync(inside(project.dir, rev.file), inside(project.dir, rel));
  return register(project, rel, { fresh: false });
}

export function forgetAsset(project, rel) {
  const reg = load(project);
  delete reg[rel];
  save(project, reg);
}
