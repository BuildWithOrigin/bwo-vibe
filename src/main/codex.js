// ChatGPT agents: OpenAI's Codex CLI, given the same hooks, tools and briefing as Claude Code.
import { spawn } from 'node:child_process';

// Each event calls the app's "hook" tool with these fields; a field missing from the event would make the call fail.
const EVENTS = {
  UserPromptSubmit: ['session_id', 'turn_id', 'transcript_path'], PreToolUse: ['turn_id', 'tool_name', 'tool_input'], PostToolUse: ['turn_id'], PostModelRequest: ['turn_id', 'status'],
  PermissionRequest: ['turn_id', 'transcript_path'], Stop: ['turn_id'], Interrupt: ['turn_id'], SubagentStop: ['turn_id'],
};
// onFailure: a tool call the app could not check is refused.
const HOOKS = Object.entries(EVENTS).map(([event, fields]) => `${event}=[{hooks=[{type="mcp_tool",server="bwo_hooks",tool="hook",input={event="${event}",${fields.map((f) => `${f}="\${${f}}"`).join(',')}}${event === 'PreToolUse' ? ',onFailure="block"' : ''}}]}]`).join(',');
const ON = ['-c', 'features.hooks=true']; // a project's own settings could otherwise turn the Studio guard off
const ASK = ['-a', 'on-request', '-c', 'approvals_reviewer="user"', '-s'];
const MODES = {
  manual: [...ASK, 'read-only'], plan: [...ASK, 'read-only'], acceptEdits: [...ASK, 'workspace-write'],
  auto: ['-a', 'on-request', '-c', 'approvals_reviewer="auto_review"', '-s', 'workspace-write'], bypassPermissions: ['--dangerously-bypass-approvals-and-sandbox'],
};

let trusted = null; // our hooks with their approval, or null when this Codex cannot run them

/** Codex only runs approved hooks. Asks it for the fingerprints of ours, to approve these and no others. */
export async function approveHooks(exe) {
  trusted = exe && await new Promise((resolve) => {
    const p = spawn(exe, ['app-server', ...ON, '-c', `hooks={${HOOKS}}`], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const end = (value) => { clearTimeout(timer); p.kill(); resolve(value); };
    const timer = setTimeout(end, 15000, null);
    const send = (o) => p.stdin.write(`${JSON.stringify(o)}\n`);
    let buf = '';
    p.on('error', () => end(null));
    p.on('exit', () => end(null));
    p.stdin.on('error', () => {});
    p.stdout.on('data', (d) => {
      const lines = (buf += d).split('\n');
      buf = lines.pop();
      for (const line of lines) {
        let m; try { m = JSON.parse(line); } catch { continue; }
        if (m.id === 1) { send({ method: 'initialized' }); send({ id: 2, method: 'hooks/list', params: { cwds: [process.cwd()] } }); }
        if (m.id !== 2) continue;
        const ours = m.result?.data?.[0]?.hooks?.filter((x) => x.source === 'sessionFlags') ?? [];
        end(ours.length === Object.keys(EVENTS).length ? `hooks={${HOOKS},state={${ours.map((x) => `${JSON.stringify(x.key)}={trusted_hash=${JSON.stringify(x.currentHash)}}`).join(',')}}}` : null);
      }
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'bwo-vibe', title: 'BWO Vibe', version: '1' } } });
  }).catch(() => null); // spawn throws on a damaged program
}

export const codexReady = () => !!trusted;

export function codexArgs({ url, quietTools, studio, brief, mode, sessionId, prompt }) {
  if (!trusted) throw new Error('Codex ne démarre pas correctement. Lance « codex » dans un terminal pour voir l’erreur, ou « codex update » s’il est trop ancien, puis réessaie.');
  const set = (key, value) => ['-c', `${key}=${value}`];
  return [
    ...(sessionId ? ['resume'] : []), '--no-daemon', ...ON, '-c', trusted,
    ...set('developer_instructions', JSON.stringify(mode === 'plan' ? `${brief}\nCommence par présenter un plan et termine ton tour ; ne modifie rien avant que l’utilisateur l’ait accepté.` : brief)),
    ...set('project_doc_fallback_filenames', '["CLAUDE.md"]'), // read when the project has no AGENTS.md
    ...set('mcp_servers.bwo_hooks', `{url=${JSON.stringify(url('hooks'))},default_tools_approval_mode="approve",omit_tools_from=["code_mode","deferred","direct"]}`),
    ...set('mcp_servers.bwo', `{url=${JSON.stringify(url('mcp'))},tools={${quietTools.map((t) => `${t}={approval_mode="approve"}`).join(',')}}}`),
    ...(studio ? set('mcp_servers.Roblox_Studio', `{command="cmd.exe",args=["/c",${JSON.stringify(studio)}]}`) : []),
    ...(MODES[mode] ?? []), ...(sessionId || prompt ? ['--'] : []), ...(sessionId ? [sessionId] : []), ...(prompt ? [prompt] : []),
  ];
}
