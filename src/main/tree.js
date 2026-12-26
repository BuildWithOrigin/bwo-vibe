// Turns the project's files into the instances they stand for, by the rules of Rojo's default.project.json.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { looseJson, slash } from './store.js';

const SCRIPT = /^(.+?)(?:\.(server|client|plugin))?\.luau?$/;
const INIT = ['init.luau', 'init.lua', 'init.server.luau', 'init.server.lua', 'init.client.luau', 'init.client.lua', 'init.plugin.luau', 'init.plugin.lua'];
const PLACED = { StarterPlayer: ['StarterPlayerScripts', 'StarterCharacterScripts'], Workspace: ['Terrain'] }; // named like their class, besides services
const sha = (data) => createHash('sha1').update(data).digest('hex').slice(0, 20);
const read = (file) => fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');

const json = (file) => { try { return looseJson(file); } catch (e) { if (e.code) throw e; throw new Error(`${path.basename(file)} est illisible : ${e.message}`); } };
const text = (s) => JSON.stringify(s).replace(/\\(u[0-9a-f]{4}|.)/g, (all, c) => (c.length > 1 ? `\\u{${c.slice(1)}}` : all));
const lua = (v) => (v === null ? 'nil' : typeof v === 'string' ? text(v) : typeof v !== 'object' ? String(v)
  : `{${(Array.isArray(v) ? v.map(lua) : Object.entries(v).map(([k, x]) => `[${text(k)}] = ${lua(x)}`)).join(', ')}}`);

function script(file, name, kind, legacy) {
  const properties = { Source: read(file) };
  if (kind === 'plugin') properties.RunContext = 'Plugin';
  else if (kind && !legacy) properties.RunContext = kind === 'server' ? 'Server' : 'Client';
  return { name, className: !kind ? 'ModuleScript' : kind === 'client' && legacy ? 'LocalScript' : 'Script', properties };
}

/** Applies the .meta.json beside a file, or inside a folder. */
function withMeta(node, file) {
  if (!fs.existsSync(file)) return node;
  const m = json(file);
  return { ...node, className: (node.className === 'Folder' && m.className) || node.className, keep: m.ignoreUnknownInstances ?? node.keep, properties: { ...node.properties, ...m.properties }, attributes: { ...node.attributes, ...m.attributes } };
}

const fromModel = (m, name) => ({
  name, className: m.className ?? m.ClassName, properties: m.properties ?? m.Properties, attributes: m.attributes ?? m.Attributes, keep: m.ignoreUnknownInstances,
  children: (m.children ?? m.Children ?? []).map((c) => fromModel(c, c.name ?? c.Name ?? c.className ?? c.ClassName)),
});

function fromFile(file, ctx) {
  const base = path.basename(file), meta = (name) => path.join(path.dirname(file), `${name}.meta.json`);
  const s = SCRIPT.exec(base);
  if (s) return withMeta(script(file, s[1], s[2], ctx.legacy), meta(s[1]));
  const [, name, type] = /^(.+?)(\.(?:project|model|meta)\.jsonc?|\.[^.]+)$/.exec(base) ?? [];
  switch (type?.replace(/c$/, '')) {
    case '.project.json': return fromProject(file, name, ctx);
    case '.model.json': return fromModel(json(file), name);
    case '.json': return withMeta({ name, className: 'ModuleScript', properties: { Source: `return ${lua(json(file))}` } }, meta(name));
    case '.txt': return withMeta({ name, className: 'StringValue', properties: { Value: read(file) } }, meta(name));
    case '.rbxm': case '.rbxmx': {
      const model = sha(fs.readFileSync(file));
      ctx.models.set(model, file);
      return withMeta({ name, model }, meta(name));
    }
    // shortcut: these three are named to the user instead of sent, add their readers when a game needs them.
    case '.csv': case '.toml': case '.yaml': case '.yml': ctx.skipped.push(slash(path.relative(ctx.root, file)));
  }
  return null;
}

function fromDir(dir, ctx) {
  const name = path.basename(dir), names = fs.readdirSync(dir).sort();
  const project = names.find((n) => /^default\.project\.jsonc?$/.test(n));
  if (project) return fromProject(path.join(dir, project), name, ctx);
  const init = INIT.find((n) => names.includes(n));
  const node = init ? script(path.join(dir, init), name, SCRIPT.exec(init)[2], ctx.legacy) : { name, className: 'Folder' };
  node.children = names.filter((n) => !INIT.includes(n)).map((n) => fromPath(path.join(dir, n), ctx)).filter(Boolean);
  return withMeta(node, path.join(dir, 'init.meta.json'));
}

function fromPath(file, ctx) {
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (!stat || ctx.ignore.some((glob) => path.matchesGlob(slash(path.relative(ctx.root, file)), glob))) return null;
  return stat.isDirectory() ? fromDir(file, ctx) : fromFile(file, ctx);
}

function fromSpec(spec, name, dir, ctx, parent) {
  const optional = typeof spec.$path === 'object', rel = optional ? spec.$path.optional : spec.$path;
  const base = rel ? fromPath(path.resolve(dir, rel), ctx) : null;
  if (rel && !base && !optional) throw new Error(`default.project.json parle de « ${rel} », qui n’existe pas ou n’est pas un fichier connu.`);
  const guess = parent === 'DataModel' || PLACED[parent]?.includes(name) ? name : undefined;
  const className = base?.model ? undefined : base && base.className !== 'Folder' ? base.className : spec.$className ?? guess ?? base?.className;
  if (!className && !base) {
    if (optional) return null;
    throw new Error(`default.project.json ne dit pas ce qu’est « ${name} » : il lui faut $className ou $path.`);
  }
  const children = Object.entries(spec).filter(([k]) => !k.startsWith('$')).map(([k, v]) => fromSpec(v, k, dir, ctx, className)).filter(Boolean);
  return {
    ...base, name, className, children: [...(base?.children ?? []), ...children],
    properties: { ...base?.properties, ...spec.$properties }, attributes: { ...base?.attributes, ...spec.$attributes },
    keep: spec.$ignoreUnknownInstances ?? (base ? base.keep : true),
  };
}

function fromProject(file, name, ctx) {
  const root = path.dirname(file), { tree = {}, emitLegacyScripts = true, globIgnorePaths = [] } = json(file);
  const { models, skipped } = ctx;
  return fromSpec(tree, name, root, { root, models, skipped, legacy: emitLegacyScripts, ignore: globIgnorePaths });
}

/** Marks each node with a hash of itself and of all it holds: the plugin skips those it already has. */
function seal(node) {
  node.children?.forEach(seal);
  node.hash = sha(JSON.stringify({ ...node, children: node.children?.map((c) => c.hash) }));
  return node;
}

/** @returns {{ tree, models: Map<string, string>, skipped: string[] }} models: hash -> file. Throws a message for the user when the project cannot be read whole. */
export function readTree(dir) {
  const models = new Map(), skipped = [];
  const tree = fromProject(path.join(dir, 'default.project.json'), 'game', { models, skipped });
  if (tree.className !== 'DataModel') throw new Error('default.project.json décrit un module, pas un jeu : il lui faut "$className": "DataModel".');
  return { tree: seal(tree), models, skipped };
}
