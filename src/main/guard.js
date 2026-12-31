// Which agent may do what: in Roblox Studio, with the app's own files, with another agent. Rules only, tested in test/core.test.js and test/guard.test.js.
import fs from 'node:fs';
import path from 'node:path';

/** Documentation and listing tools: harmless whatever the window. */
export const FREE = new Set(['list_roblox_studios', 'list_roblox_skills', 'get_roblox_skill', 'get_best_practices', 'http_get', 'search_asset', 'submit_feedback', 'store_image', 'wait_job_finished']);
/** Reads the project's place without disturbing another agent. */
const READ = new Set(['get_studio_state', 'get_console_output', 'script_read', 'script_grep', 'script_search', 'search_game_tree', 'inspect_instance', 'get_permissions', 'list_plugin_guis', 'list_plugin_actions']);

/** The user may have registered Studio under any name: its tools are also known by their studio_id. */
export function studioTool(toolName, input) {
  const m = /^mcp__(.+?)__(\w+)$/.exec(toolName ?? '');
  return m && (/studio/i.test(m[1]) || input?.studio_id !== undefined && m[1] !== 'bwo') ? m[2] : null;
}

/**
 * @returns { deny: reason } | { take: boolean } — take: this agent must hold Studio, or wait for it in line.
 */
export function decide({ tool, studioId, linked }) {
  if (FREE.has(tool)) return { take: false };
  if (!linked) return { deny: "Aucune place Roblox Studio ouverte n'est reliée à ce projet. Ouvre-la avec l'outil open_studio." };
  if (studioId !== linked.id) return { deny: `Ce studio_id n'est pas celui de ce projet. Utilise studio_id="${linked.id}" (${linked.name}).` };
  return { take: !READ.has(tool) };
}

// --- The app's own files ---------------------------------------------------------------------------
// They hold the keys agents and Claude Desktop use to reach the app. An agent has the user's own rights on the disk, so this stops what names them, not a program made to find them.
const plain = (s) => {
  s = s.toLowerCase().replace(/["'`^]/g, '').replace(/[\\/]+/g, '/').replaceAll('/./', '/');
  for (let before; before !== s;) { before = s; s = s.replace(/[^/\s]+( [^/\s]+)*\/\.\.(?=\/|$)/, '').replace(/\/+/g, '/'); }
  return s;
};
const texts = (v) => (typeof v === 'string' ? v : v && typeof v === 'object' ? Object.values(v).map(texts).join(' ') : '');
const real = (p) => { let at = p; const rest = []; while (!fs.existsSync(at) && path.dirname(at) !== at) { rest.unshift(path.basename(at)); at = path.dirname(at); } try { return path.join(fs.realpathSync.native(at), ...rest); } catch { return p; } };
const within = (dir, p) => { const r = path.relative(dir, p); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
const KEYFILES = /[0-9a-f]{8}-[0-9a-f-]{27}\.(mcp|settings)\.json|claude-desktop\/(acces|pont|\S*\*)/;

/** Whether a tool call names the files that hold the keys. @param runDir the agents' folder, next to the others ; @param own what this agent may read there ; @param dir its project */
export function reachesKeys(tool, input, { runDir, own = [], dir }) {
  if (/^mcp__bwo__/.test(tool ?? '')) return false; // the app's tools check their own paths, and may well talk about these
  const home = path.dirname(runDir), secret = [runDir, path.join(home, 'claude-desktop'), path.join(home, 'etat.json')];
  let said = plain(texts(input));
  for (const p of own) said = said.replaceAll(plain(p), ' ');
  said = said.replaceAll(plain(dir), ' projet');
  const name = path.basename(home).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[/ ]*');
  // Without its drive: Git Bash writes /c/Users where Windows writes C:\Users.
  if (secret.some((p) => said.includes(plain(p).replace(/^[a-z]:/, ''))) || KEYFILES.test(said)) return true;
  // By way of a variable, a short name or a wildcard. The Claude accounts kept there read their own notes.
  if (new RegExp(`appdata[)}%\\s,+/]*(roaming[/\\s,+]*)?(${name}(?![\\w-])|bwo[^/\\s]{0,4}~\\d|[^/\\s]*\\*)(?!/comptes/)|${name}/(claude-desktop|etat\\.json)|appdata.*${name}/agents`).test(said)) return true;
  const paths = ['file_path', 'path', 'notebook_path'].map((k) => input?.[k]).filter((p) => typeof p === 'string' && p).map((p) => real(path.resolve(dir, p)));
  return paths.some((p) => !own.some((o) => real(o) === p) && secret.some((s) => within(real(s), p) || (tool === 'Grep' && within(p, real(s)))));
}

// --- An agent asking another ---------------------------------------------------------------------
export const SELF = 'Message de BWO Vibe : '; // starts what the app, or another agent, writes to an agent: anything else is the user's word
const LEVELS = { plan: 0, manual: 1, default: 1, dontAsk: 1, acceptEdits: 2, auto: 3, bypassPermissions: 4 };
/**
 * `opener` and the others: { mode, maker }. mode: the one the agent is in, undefined when it follows settings the app cannot read.
 * The agent opened gets the opener's own mode, never more; from one maker to another, unknown settings do not compare: it asks each time.
 */
export const modeFor = (opener, maker) => (LEVELS[opener.mode] === 1 ? 'manual' : opener.mode ?? (opener.maker === maker ? '' : 'manual'));
/** Whether giving work to `target` would let `caller` do more than it may itself. */
export const outranks = (target, caller) => (target.mode === undefined ? caller.mode !== undefined || caller.maker !== target.maker : LEVELS[target.mode] > (LEVELS[caller.mode] ?? 1));
