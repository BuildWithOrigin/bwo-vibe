// What the project contains: files found on disk + what the agents said about them (.bwo/assets.json).
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { readJson, writeJson, inside, slash } from './store.js';
import { SELF } from './guard.js';

export const SKIP = new Set(['node_modules', '.git', 'build', 'dist', 'Packages', 'ServerPackages', '.bwo', '.obsidian', '.claude', '__pycache__', '.vscode']);
const MAX_FILES = 20000;
const MAX_REVISION = 60e6;

export const KINDS = ['miniature', 'icone', 'image', 'modele', 'vfx', 'interface', 'charte', 'animation', 'son', 'video'];

/** Kind of asset for a project-relative path, or null when the file is not an asset. */
export function kindOf(rel) {
  const p = rel.toLowerCase();
  if (/\.vfx\.json$|(^|\/)(vfx|effets?)\/[^/]+\.json$/.test(p)) return 'vfx';
  if (/\.(glb|gltf|fbx|obj)$/.test(p)) return /(^|\/)anim(?!al|aux)/.test(p) ? 'animation' : 'modele';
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

// `current` names the content of a file, whoever wrote it. `seal` tells it is still the one recorded, without reading it again.
const sealOf = (st) => `${st.size} ${st.mtimeMs}`, bare = (st) => `~${st.size}-${Math.round(st.mtimeMs)}`; // bare: enough for a file without a record
const hash = (data) => createHash('sha256').update(data).digest('hex').slice(0, 16);
const digest = (abs, st = fs.statSync(abs)) => (st.size > MAX_REVISION ? `gros${bare(st)}` : hash(fs.readFileSync(abs)));
const digests = new Map(); // file -> { seal, id }
function currentOf(abs, e, st) {
  if (!e) return bare(st);
  const seal = sealOf(st);
  if (e.seal === seal) return e.current;
  if (digests.get(abs)?.seal !== seal) try { if (digests.size > 5000) digests.clear(); digests.set(abs, { seal, id: digest(abs, st) }); } catch { return e.current; } // held by another program
  return digests.get(abs).id;
}

export function listAssets(project) {
  const reg = load(project), out = [];
  walk(project.dir, (abs, rel) => {
    const { seal: _s, authors: _a, ...known } = reg[rel] ?? {};
    const kind = known.kind ?? kindOf(rel);
    if (!kind) return;
    const st = fs.statSync(abs, { throwIfNoEntry: false });
    if (!st) return;
    out.push({ name: path.basename(rel).replace(/\.vfx\.json$|\.[^.]+$/i, ''), status: 'draft', ...known, revisions: known.revisions ?? [], current: currentOf(abs, reg[rel], st), path: rel, kind, size: st.size, mtime: st.mtimeMs });
  });
  return out.sort((a, b) => (b.status === 'review') - (a.status === 'review') || b.mtime - a.mtime);
}

/** Keeps a copy of the current file as a revision (one per distinct content). */
function keepRevision(project, rel, entry) {
  const abs = inside(project.dir, rel), st = fs.statSync(abs);
  entry.seal = sealOf(st);
  if (st.size > MAX_REVISION) { entry.current = digest(abs, st); return; }
  const data = fs.readFileSync(abs), id = hash(data);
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

/** A known asset, even when its file is gone; throws for anything else. */
export function locate(project, p) {
  p = String(p);
  const reg = fs.existsSync(inside(project.dir, p)) ? {} : load(project);
  if (Object.hasOwn(reg, p) && reg[p].status !== 'deleted') return { rel: p, kind: reg[p].kind, gone: true };
  return identify(project, p);
}

/** info.authors: the agent that made it and the one that opened it: neither may judge it, whoever shows it later. expected: throws, nothing written, when the content is another one. */
export function register(project, p, info = {}, expected) {
  const { rel, kind } = identify(project, p, info.kind);
  const reg = load(project);
  const clean = Object.fromEntries(Object.entries(info).filter(([k, v]) => v !== undefined && k !== 'kind'));
  const was = reg[rel], entry = reg[rel] = { createdAt: Date.now(), ...was, ...clean, kind };
  const before = entry.current;
  keepRevision(project, rel, entry);
  if (expected && entry.current !== expected) throw new Error(CHANGED);
  entry.authors = [...new Set([...was?.authors ?? [was?.agentId], ...info.authors ?? [info.agentId]])].filter(Boolean).slice(-50);
  // Improved while the user is being asked: the question stands, and its answer goes to the one who asked.
  const asked = !info.status && was?.status === 'review' && was;
  if (asked) Object.assign(entry, { agent: asked.agent, agentId: asked.agentId });
  if (info.status && !info.by) delete entry.by; // no longer the one judged
  if (info.status === 'review') delete entry.untold;
  // A published id or a verdict belongs to the content it was given for.
  if (before && before !== entry.current) { delete entry.robloxId; if (!info.status && !asked) entry.status = 'draft'; }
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

/** The creations waiting for the user's answer. Cheap enough to ask often. None while the records cannot be read: the next look tells. */
export function waiting(project) {
  let reg; try { reg = load(project); } catch { return []; }
  const st = (rel) => fs.statSync(path.join(project.dir, rel), { throwIfNoEntry: false });
  return Object.entries(reg).filter(([rel, e]) => e.status === 'review' && st(rel))
    .map(([rel, e]) => [rel, e, st(rel)]).filter(([, , now]) => now)
    .map(([rel, e, now]) => [rel, { ...e, current: currentOf(path.join(project.dir, rel), e, now) }])
    .map(([rel, { kind, name, agent, agentId, question, requestId, current }]) => ({ path: rel, kind, name: name || path.basename(rel), agent, agentId, question, requestId, current }));
}
/** The answers meant for an agent go to the one that took its task over. */
export function reassign(project, from, to) {
  const reg = load(project), mine = Object.values(reg).filter((e) => e.agentId === from || e.authors?.includes(from));
  for (const e of mine) Object.assign(e, e.agentId === from && { agentId: to.id, agent: to.name }, { authors: [...e.authors ?? [from], to.id] });
  if (mine.length) save(project, reg);
}

// --- The user's answers ----------------------------------------------------------------------------
// The creations shown together share a requestId, and their agent gets one answer, once all are judged. Until then `untold` marks those that are.
// One deleted meanwhile leaves a record without a file, under a name no file can have, so that the answer can tell.
const CHANGED = 'La création vient de changer : regarde-la à nouveau.';
const SAID = {
  validated: 'ACCEPTÉ', refused: 'À REFAIRE', rejected: 'REFUSÉ (abandonné : ne le refais pas, passe à autre chose)',
  deleted: 'SUPPRIMÉ (abandonné : ne le refais pas)', draft: 'À REVOIR (modifié depuis sa réponse : redemande son avis)', review: 'INTROUVABLE (le fichier a disparu avant la réponse)',
};
const STATUS = (answer) => (answer === 'reject' ? 'rejected' : answer ? 'validated' : 'refused');
/** by: 'user', or the agent { id, name } that judged in their place. */
const line = (rel, { status, remark, by }) => `- ${rel} : ${SAID[status]}${by?.id ? ` (décision de « ${by.name} », pas de l’utilisateur)` : ''}${remark ? ` — ${remark}` : ''}`;
const onDisk = (project, rel) => fs.existsSync(path.join(project.dir, rel));
const groupOf = (reg, requestId) => Object.entries(reg).filter(([, e]) => e.requestId === requestId);

const judgedBy = (group) => [...new Set(group.filter((e) => e.by?.id).map((e) => e.by.name))].map((n) => `de l’agent « ${n} »`);
/** Whose answer this is. Only the user's own, and it alone, may pass for theirs: the agent's limits start again after it. */
function heading(group) {
  const said = group.filter((e) => e.untold || e.status === 'deleted'), judges = judgedBy(said), user = said.some((e) => !e.by?.id);
  if (!judges.length) return user ? 'Réponse de l\'utilisateur à ta demande d\'avis :' : `${SELF}ta demande d’avis est close, sans réponse :`;
  return `${SELF}réponse ${[...(user ? ['de l’utilisateur'] : []), ...judges].join(' et ')} à ta demande d’avis :`;
}

/** Closes a request nothing waits in any more. Returns how many still wait, and the answer for the agent once none does. */
function close(project, reg, requestId) {
  const group = groupOf(reg, requestId), pending = group.filter(([rel, e]) => e.status === 'review' && onDisk(project, rel)).length;
  if (pending) return { pending };
  const lines = group.filter(([, e]) => SAID[e.status] && (e.status !== 'draft' || e.untold)).map(([rel, e]) => line(e.was ?? rel, e));
  const title = heading(group.map(([, e]) => e));
  for (const [rel, e] of group) {
    delete e.untold;
    if (e.status === 'deleted') delete reg[rel];
    if (e.status === 'review') e.status = 'draft';
  }
  return { pending, reply: lines.length ? { agentId: group[0][1].agentId, text: `${title}\n${lines.join('\n')}` } : undefined };
}

/** True when deleting this creation sends an answer to the agent that asked. */
export function isAsked(project, rel) {
  const reg = load(project), { requestId } = reg[rel] ?? {};
  return !!requestId && groupOf(reg, requestId).some(([, x]) => x.status === 'review' || x.untold);
}

/**
 * The user's answer: true (accepted), false (to redo) or 'reject' (given up). Returns how many variants still wait, and what to tell the agents.
 * @param seen { [path]: `current` on screen }: throws, and judges nothing, when one of them has changed since
 */
export function judge(project, rels, answer, remark = '', by = 'user', seen = {}) {
  const requests = new Set(), replies = [], status = STATUS(answer), shown = (p) => (seen && Object.hasOwn(seen, p) && seen[p] ? String(seen[p]) : undefined);
  const changed = rels.filter((p) => {
    const { rel, gone } = locate(project, p), was = shown(p);
    if (gone || !was) return false;
    const abs = inside(project.dir, rel), known = entryOf(project, rel);
    if (was === (was.startsWith('~') ? bare(fs.statSync(abs)) : digest(abs))) return false;
    if (known) register(project, rel);
    return true;
  });
  if (changed.length) throw new Error(CHANGED);
  for (const p of rels) {
    const { rel, gone } = locate(project, p);
    const e = gone ? entryOf(project, rel) : register(project, rel, { status, remark: String(remark ?? ''), by, fresh: false }, shown(p)?.startsWith('~') ? undefined : shown(p));
    if (e.requestId) { requests.add(e.requestId); if (!gone) patch(project, rel, { untold: true }); }
    else if (e.agentId && !gone && status !== 'validated') replies.push({ agentId: e.agentId, text: `${by.id ? `${SELF}l’agent « ${by.name} »` : 'L\'utilisateur'} a regardé ton travail :\n${line(rel, e)}` });
  }
  const reg = load(project), ends = [...requests].map((id) => close(project, reg, id));
  save(project, reg);
  return { pending: ends.reduce((n, e) => n + e.pending, 0), replies: [...replies, ...ends.map((e) => e.reply).filter(Boolean)] };
}

/** To call once the file is gone. In the middle of a request, it counts as an answer. Returns the same as judge(). */
export function forgetAsset(project, rel, by = 'user') {
  const reg = load(project), e = reg[rel], { requestId } = e ?? {};
  const asked = requestId && groupOf(reg, requestId).some(([, x]) => x.status === 'review' || x.untold);
  delete reg[rel];
  if (asked && by.id !== e.agentId) reg[`?${requestId}/${rel}`] = { status: 'deleted', was: rel, requestId, by, agent: e.agent, agentId: e.agentId };
  const { pending, reply } = asked ? close(project, reg, requestId) : { pending: 0 };
  save(project, reg);
  return { pending, replies: reply ? [reply] : [] };
}

const missing = new Map(); // file waiting for an answer and no longer there -> since when
/**
 * Closes the requests left hanging: their last files vanished from the disk, or were shown again in another request.
 * @param idle (agent id) -> true for an agent doing nothing: told even when the user answered nothing, since it waits in vain
 * @returns {{ replies, later: boolean }} later: a file has just vanished, perhaps while being written again; to look at once more
 */
export function settle(project, idle, grace = 10000) {
  const reg = load(project), open = new Set(Object.values(reg).filter((e) => e.requestId && (e.status === 'review' || e.untold || e.status === 'deleted')).map((e) => e.requestId)), replies = [];
  let later = false, closed = false;
  for (const requestId of open) {
    const group = groupOf(reg, requestId);
    let recent = false;
    for (const [rel, e] of group) {
      const key = path.join(project.dir, rel);
      if (e.status !== 'review' || onDisk(project, rel)) { missing.delete(key); continue; }
      if (!missing.has(key)) missing.set(key, Date.now());
      if (Date.now() - missing.get(key) < grace) recent = true;
    }
    if (recent) { later = true; continue; }
    const answered = group.some(([, e]) => e.untold || e.status === 'deleted'), { pending, reply } = close(project, reg, requestId);
    if (pending) continue;
    closed = true;
    if (reply && (answered || idle(reply.agentId))) replies.push(reply);
  }
  if (closed) save(project, reg);
  return { replies, later };
}

/** True when the file still has the content the user accepted. */
export function isAccepted(project, rel) {
  const e = entryOf(project, rel);
  if (e?.status !== 'validated' || !e.current) return false;
  return digest(inside(project.dir, rel)) === e.current;
}

export function restoreRevision(project, rel, id) {
  register(project, rel, { fresh: false });
  if (fs.statSync(inside(project.dir, rel)).size > MAX_REVISION) throw new Error('Le fichier actuel dépasse 60 Mo et serait perdu : exporte-le, puis remplace-le à la main.');
  const rev = load(project)[rel].revisions.find((r) => r.id === id);
  if (!rev) throw new Error('Révision introuvable');
  fs.copyFileSync(inside(project.dir, rev.file), inside(project.dir, rel));
  return register(project, rel, { fresh: false });
}
