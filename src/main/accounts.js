// Several Claude accounts side by side: one Claude Code configuration folder each, as its documentation describes.
// The user signs in with Claude Code itself; the app never reads the credentials.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tools, run } from './tools.js';
import { writeJson } from './store.js';

// These win over the account signed in in the folder, or would send its sign-in to another provider (ANTHROPIC_BASE_URL).
const OVERRIDES = /^(CLAUDE_CONFIG_DIR|ANTHROPIC_\w+|CLAUDE_CODE_(OAUTH_\w+|USE_(BEDROCK|VERTEX|FOUNDRY|MANTLE|ANTHROPIC_\w+)))$/i;

/** Environment of an agent; `dir` is its account's folder, undefined for the main account. */
export function agentEnv(dir, from = process.env) {
  const nested = from.CLAUDECODE; // an app started from inside Claude Code must not pass that session's identity on
  const kept = Object.entries(from).filter(([k]) => !/^ELECTRON_/.test(k) && !(nested && /^(CLAUDECODE$|CLAUDE_CODE_)/.test(k)) && !(dir && OVERRIDES.test(k)));
  return { ...Object.fromEntries(kept), ...(dir && { CLAUDE_CONFIG_DIR: dir }) };
}

/** Makes an account's folder, with the user's habits copied from the main account but never its sign-in. */
export function createAccountDir(dir, main = process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude')) {
  fs.mkdirSync(dir, { recursive: true });
  let own = {};
  try { own = JSON.parse(fs.readFileSync(path.join(main, 'settings.json'), 'utf8')); } catch { /* none, or unreadable: never touched */ }
  // Plugins are left out: their files belong to the main folder.
  const { apiKeyHelper, enabledPlugins, extraKnownMarketplaces, forceLoginMethod, forceLoginOrgUUID, env = {}, ...settings } = own;
  writeJson(path.join(dir, 'settings.json'), { ...settings, env: Object.fromEntries(Object.entries(env).filter(([k]) => !OVERRIDES.test(k))) });
  for (const name of ['CLAUDE.md', 'skills', 'agents', 'commands', 'rules']) {
    try { fs.cpSync(path.join(main, name), path.join(dir, name), { recursive: true, dereference: true }); } catch { /* absent or unreadable: the account works without it */ }
  }
  writeJson(path.join(dir, '.claude.json'), { hasCompletedOnboarding: true }); // otherwise each first agent opens the welcome screens
}

/** Who is signed in. connected is null when Claude Code cannot tell. */
export async function accountStatus(dir) {
  let out;
  try { out = (await run(tools.claude, ['auth', 'status'], { env: agentEnv(dir), windowsHide: true, timeout: 15000 })).stdout; } catch (e) { out = e.stdout; } // exit code 1: signed out
  try {
    const s = JSON.parse(out);
    return { connected: s.loggedIn, email: s.email, org: s.orgId, plan: s.authMethod === 'claude.ai' ? s.subscriptionType : 'clé API ou jeton' };
  } catch { return { connected: null }; }
}

/** Opens Claude Code's own sign-in in a window; ends when that window closes. */
export const signIn = (dir) => run('cmd.exe', ['/d', '/s', '/c', `"start "" /wait "${tools.claude}" auth login"`], { env: agentEnv(dir), windowsHide: true, windowsVerbatimArguments: true }).catch(() => {}); // closed or refused: the status tells

export async function signOut(dir) {
  if (tools.claude) await run(tools.claude, ['auth', 'logout'], { env: agentEnv(dir), windowsHide: true, timeout: 15000 }).catch(() => {});
  fs.rmSync(path.join(dir, '.credentials.json'), { force: true }); // offline: at least nothing stays here
}
