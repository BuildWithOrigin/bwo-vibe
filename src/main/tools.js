// Finds the external programs the app drives.
import fs from 'node:fs';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { approveHooks } from './codex.js';

export const run = promisify(execFile);
const LOCAL = process.env.LOCALAPPDATA ?? '';
export const STUDIO_MCP = path.join(LOCAL, 'Roblox', 'mcp.bat');
const PLUGINS = path.join(LOCAL, 'Roblox', 'Plugins');

/** Programs of that name on PATH. Not where.exe: its output garbles accented folders. */
const where = (name) => process.env.PATH.replaceAll('"', '').split(';').filter(Boolean).flatMap((d) => ['.exe', '.cmd', ''].map((ext) => path.join(d, name + ext))).filter((p) => fs.statSync(p, { throwIfNoEntry: false })?.isFile());

async function findClaude() {
  const home = path.join(process.env.USERPROFILE ?? '', '.local', 'bin', 'claude.exe');
  for (const p of [...where('claude'), home]) {
    if (/\.exe$/i.test(p) && fs.existsSync(p)) return p;
    const npm = path.join(path.dirname(p), 'node_modules/@anthropic-ai/claude-code/bin/claude.exe');
    if (fs.existsSync(npm)) return npm;
  }
  return null;
}

async function findCodex() {
  for (const p of [...where('codex'), path.join(LOCAL, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe')]) {
    if (/\.exe$/i.test(p) && fs.existsSync(p)) return p;
    try { // npm or pnpm shim: finds the program the way Codex's own launcher does
      const js = /"%(?:~dp0|dp0%)\\([^"]*codex\.js)"/.exec(fs.readFileSync(p, 'utf8'))[1];
      const pkg = createRequire(fs.realpathSync(path.join(path.dirname(p), js))).resolve('@openai/codex-win32-x64/package.json');
      const exe = path.join(path.dirname(pkg), 'vendor/x86_64-pc-windows-msvc/bin/codex.exe');
      if (fs.existsSync(exe)) return exe;
    } catch { /* another kind of file */ }
  }
  return null;
}

function findBlender() {
  const root = path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Blender Foundation');
  try {
    return fs.readdirSync(root).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .map((d) => path.join(root, d, 'blender.exe')).find((p) => fs.existsSync(p)) ?? null;
  } catch { return null; }
}

const rojoPlugin = () => { try { return fs.readdirSync(PLUGINS).some((f) => /rojo/i.test(f)); } catch { return false; } };

export let tools = {};
/** Folders added to PATH by an installer while the app was running. */
async function refreshPath() {
  const read = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Environment]::GetEnvironmentVariable('Path','Machine')+';'+[Environment]::GetEnvironmentVariable('Path','User')";
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-Command', read], { windowsHide: true }).catch(() => ({ stdout: '' }));
  const known = new Set(process.env.PATH.toLowerCase().split(';'));
  const added = stdout.trim().split(';').filter((d) => d && !known.has(d.toLowerCase()));
  if (added.length) process.env.PATH += `;${added.join(';')}`;
}

export async function detectTools(again = false) {
  if (again) await refreshPath();
  const [claude, codex, rojo, git] = await Promise.all([findClaude(), findCodex(), where('rojo'), where('git')]);
  await approveHooks(codex);
  tools = {
    claude, codex, git: git.find((p) => /\.exe$/i.test(p)) ?? null, rojo: rojo.find((p) => /\.exe$/i.test(p)) ?? null,
    rojoPlugin: rojoPlugin(), blender: findBlender(), studio: fs.existsSync(STUDIO_MCP) ? STUDIO_MCP : null,
  };
  return tools;
}

/** Shims (rokit, cmd) start the real program as a child: kill the whole tree. */
export function killTree(pid) {
  if (!pid) return;
  try { execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { /* already gone */ }
}
