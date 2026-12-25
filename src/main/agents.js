// The terminals: Claude Code CLIs and plain shells, one pty per pane.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import pty from 'node-pty';
import { tools, killTree } from './tools.js';
import { writeJson } from './store.js';
import { serverInfo } from './server.js';
import { ROLES, briefing } from './roles.js';
import { studioTool, decide, FREE } from './guard.js';
import { studioFor, listStudios } from './studio.js';

const HOOKS = ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PermissionRequest', 'Notification', 'Stop', 'StopFailure', 'Interrupt', 'SubagentStop', 'SessionEnd'];
const READY = ['done', 'interrupted', 'error']; // turn over: a message can be typed in
const MODES = ['manual', 'acceptEdits', 'auto', 'plan', 'bypassPermissions'];
const QUIET_TOOLS = ['set_status', 'show_asset', 'request_review', 'list_assets', 'render_image', 'studio_capture'];

const VERBS = { Read: 'Lit', Write: 'Écrit', Edit: 'Modifie', Bash: 'Lance une commande', PowerShell: 'Lance une commande', Grep: 'Cherche dans le code', Glob: 'Cherche des fichiers', Task: 'Délègue une tâche', Agent: 'Délègue une tâche', WebSearch: 'Cherche sur le web', WebFetch: 'Lit une page web' };
export function describeTool(name, input = {}) {
  if (studioTool(name, input)) return 'Travaille dans Studio';
  const file = input.file_path ? ` ${path.basename(input.file_path)}` : '';
  return VERBS[name] ? VERBS[name] + file : null;
}

export class Agents {
  /** @param emit (type, payload) -> void ; @param onDone (project) -> void, after each finished turn */
  constructor(projects, runDir, emit, onDone) {
    Object.assign(this, { projects, runDir, emit, onDone });
    this.panes = new Map();
    this.holders = new Map(); // project id -> pane driving Studio
  }

  static view(p) {
    const { id, projectId, type, role, name, tab, state, mission, activity, activityAt, started, job } = p;
    return { id, projectId, type, role, name, tab, state, mission, activity, activityAt, started, job, live: !!p.pty };
  }
  list(projectId) {
    const live = [...this.panes.values()].filter((p) => p.projectId === projectId);
    const saved = this.projects.get(projectId).panes.filter((s) => !this.panes.has(s.id)).map((s) => ({ ...s, projectId, state: 'paused' }));
    return [...live, ...saved].map(Agents.view);
  }
  holder(projectId) { const h = this.holders.get(projectId); return h ? { id: h.id, name: h.name } : null; }
  byToken = (token) => [...this.panes.values()].find((p) => p.token === token);

  #changed(p) { this.emit('pane', Agents.view(p)); }
  #set(p, patch) { Object.assign(p, patch); this.#changed(p); }
  #persist(p) {
    const project = this.projects.get(p.projectId);
    const { id, type, role, name, tab, sessionId, started, mission, model, mode, job, queue, pending } = p;
    const saved = { id, type, role, name, tab, sessionId, started, mission, model, mode, job, queue, pending };
    const i = project.panes.findIndex((x) => x.id === id);
    if (i < 0) project.panes.push(saved); else project.panes[i] = saved;
    this.projects.save();
  }

  start({ projectId, type = 'claude', role = 'general', tab = 'principal', name, prompt = '', model, mode, job, command }) {
    const project = this.projects.get(projectId);
    if (type !== 'claude') role = 'terminal';
    const label = type === 'claude' ? (name || ROLES[role]?.label || 'Agent') : 'Terminal';
    const taken = new Set(this.list(projectId).map((p) => p.name));
    let unique = label;
    for (let i = 2; taken.has(unique); i++) unique = `${label} ${i}`;
    const s = this.projects.state.settings;
    const pane = { id: randomUUID(), projectId, type, role, tab, job, name: unique, model: model ?? s.model, mode: mode ?? s.mode, sessionId: randomUUID(), started: false };
    return this.#launch(project, pane, { prompt, command });
  }

  /** Restarts a pane, picking its conversation up again when it has one. */
  resume(projectId, paneId, prompt = '') {
    const project = this.projects.get(projectId);
    const live = this.panes.get(paneId);
    if (live?.pty) { this.#stop(live); this.#changed(live); }
    const saved = project.panes.find((p) => p.id === paneId);
    if (!saved) throw new Error('Cet agent n’existe plus.');
    const pane = { ...saved, projectId };
    if (!pane.started) pane.sessionId = randomUUID();
    // What had not reached Claude yet goes with it.
    const all = [saved.pending, ...saved.queue ?? [], prompt].filter(Boolean).join('\n\n');
    return this.#launch(project, pane, { prompt: all, resume: pane.started });
  }

  #launch(project, pane, { prompt, command, resume }) {
    let file, args;
    pane.token = randomUUID();
    if (pane.type === 'claude') {
      if (!tools.claude) throw new Error('Claude Code n’est pas installé.');
      file = tools.claude;
      args = this.#claudeArgs(project, pane, resume, prompt);
    } else {
      file = 'powershell.exe';
      args = command ? ['-NoLogo', '-NoExit', '-Command', command] : ['-NoLogo'];
    }
    // An app started from inside Claude Code must not pass that session's identity on.
    const nested = process.env.CLAUDECODE;
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^ELECTRON_/.test(k) && !(nested && /^(CLAUDECODE$|CLAUDE_CODE_)/.test(k))));
    const term = pane.pty = pty.spawn(file, args, { name: 'xterm-256color', cols: 100, rows: 30, cwd: project.dir, env: { ...env, COLORTERM: 'truecolor' } });
    Object.assign(pane, { state: pane.type === 'claude' ? 'idle' : 'shell', activity: '', queue: [], pending: prompt || undefined, asking: new Set() });
    this.panes.set(pane.id, pane);
    term.onData((data) => this.emit('data', { paneId: pane.id, data }));
    term.onExit(() => {
      if (pane.pty !== term) return;
      pane.pty = null;
      this.release(pane);
      this.#cleanup(pane);
      this.#set(pane, { state: 'exited' });
    });
    this.#persist(pane);
    this.#changed(pane);
    // Still nothing after a while: Claude Code is asking something first (trust this folder, sign in…).
    if (prompt) setTimeout(() => { if (pane.pty === term && pane.state === 'idle') this.#set(pane, { state: 'waiting', activity: 'Une question t’attend dans ce terminal' }); }, 8000);
    return Agents.view(pane);
  }

  #files(pane) { return ['settings', 'mcp'].map((n) => path.join(this.runDir, `${pane.id}.${n}.json`)).concat(path.join(this.runDir, `${pane.id}.md`)); }
  #cleanup(pane) { for (const f of this.#files(pane)) fs.rmSync(f, { force: true }); }

  #claudeArgs(project, pane, resume, prompt) {
    const [settings, mcp, brief] = this.#files(pane);
    const base = `http://127.0.0.1:${serverInfo.port}`;
    writeJson(settings, {
      hooks: Object.fromEntries(HOOKS.map((h) => [h, [{ hooks: [{ type: 'http', url: `${base}/hook/${pane.token}/${h}`, timeout: 15 }] }]])),
      permissions: { allow: QUIET_TOOLS.map((t) => `mcp__bwo__${t}`) },
    });
    const servers = { bwo: { type: 'http', url: `${base}/mcp/${pane.token}` } };
    let own = ''; try { own = fs.readFileSync(path.join(project.dir, '.mcp.json'), 'utf8'); } catch { /* none */ }
    if (tools.studio && !/mcp\.bat|StudioMCP/i.test(own)) servers.Roblox_Studio = { command: 'cmd.exe', args: ['/c', tools.studio] };
    writeJson(mcp, { mcpServers: servers });
    fs.writeFileSync(brief, briefing({ role: pane.role, project, studioName: studioFor(project)?.name, blender: tools.blender }));
    const args = ['--mcp-config', mcp, '--settings', settings, '--append-system-prompt-file', brief, '--system-prompt-snapshot', 'off']; // off: a resumed agent reads today's briefing
    if (pane.model) args.push('--model', pane.model);
    if (MODES.includes(pane.mode)) args.push('--permission-mode', pane.mode);
    args.push(resume ? '--resume' : '--session-id', pane.sessionId);
    if (prompt) args.push('--', prompt);
    return args;
  }

  write(id, data) {
    const p = this.panes.get(id);
    if (!p?.pty) return;
    p.pty.write(data);
    if (p.type !== 'claude') return;
    if (data === '\r' && p.state === 'waiting' && p.started) this.#set(p, { state: 'working' });
  }
  resize(id, cols, rows) {
    const p = this.panes.get(id);
    if (p?.pty && cols > 1 && rows > 1) p.pty.resize(Math.floor(cols), Math.floor(rows));
  }

  /** Sends a message once the agent's turn is over, never into an open permission prompt. */
  deliver(projectId, paneId, text) {
    const p = this.panes.get(paneId);
    if (!p?.pty) {
      if (!this.projects.get(projectId).panes.some((x) => x.id === paneId)) return 'absent';
      this.resume(projectId, paneId, text);
      return 'relancé';
    }
    // Resumed and still silent: hand the message over at start-up, whatever its screen shows.
    if (p.state === 'idle' && p.started) { this.resume(projectId, paneId, text); return 'relancé'; }
    p.queue.push(text);
    this.#persist(p);
    this.#flush(p);
    return p.queue.length ? 'en attente' : 'envoyé';
  }
  #flushSoon(p) { setTimeout(() => { if (p.pty) this.#flush(p); }, 500); }
  #flush(p) {
    if (!p.queue.length || p.asking.size || !READY.includes(p.state)) return;
    const text = p.queue.splice(0).join('\n\n');
    this.#persist(p);
    const term = p.pty;
    term.write(`\x1b[200~${text}\x1b[201~`);
    // Not into a permission prompt that opened meanwhile: Enter would approve it.
    setTimeout(() => { if (p.pty === term && !p.asking.size && p.state !== 'waiting') term.write('\r'); }, 400);
  }

  #stop(p) {
    const term = p.pty;
    p.pty = null;
    this.release(p);
    killTree(term?.pid);
    try { term?.kill(); } catch { /* already gone */ }
    this.#cleanup(p);
  }
  close(projectId, paneId) {
    const p = this.panes.get(paneId);
    if (p) { this.#stop(p); this.panes.delete(paneId); }
    const project = this.projects.get(projectId);
    project.panes = project.panes.filter((x) => x.id !== paneId);
    this.projects.save();
    this.emit('paneGone', { projectId, paneId });
  }
  /** Stops the project's agents but keeps them resumable. */
  pause(projectId) {
    for (const p of [...this.panes.values()].filter((x) => x.projectId === projectId)) {
      this.#stop(p);
      this.panes.delete(p.id);
      this.emit('pane', { ...Agents.view(p), state: 'paused' });
    }
  }
  stopAll() { for (const p of this.panes.values()) if (p.pty) this.#stop(p); }
  busy() { return [...this.panes.values()].filter((p) => p.pty && ['working', 'waiting'].includes(p.state)).length; }

  release(p) {
    if (this.holders.get(p.projectId)?.id !== p.id) return;
    this.holders.delete(p.projectId);
    this.emit('holder', { projectId: p.projectId, holder: null });
  }
  freeStudio(projectId) { const h = this.holders.get(projectId); if (h) this.release(h); }

  status(p, { mission, activity }) {
    if (mission) p.mission = String(mission).slice(0, 60);
    if (activity) Object.assign(p, { activity: String(activity).slice(0, 160), activityAt: Date.now() });
    this.#persist(p);
    this.#changed(p);
  }

  /** Called for each Claude Code event of a pane. `input` is null when the event was too big to read. */
  async hook(p, event, input) {
    const sub = input?.agent_id; // set when the event comes from a subagent
    if (sub && !['PermissionRequest', 'Notification'].includes(event)) p.asking.delete(sub);
    if (input?.session_id && !input.agent_id && input.session_id !== p.sessionId) { p.sessionId = input.session_id; this.#persist(p); }
    switch (event) {
      case 'UserPromptSubmit':
        p.asking.clear();
        if (!p.started || p.pending) { p.started = true; p.pending = undefined; this.#persist(p); }
        this.#set(p, { state: 'working' });
        return;
      case 'PreToolUse': {
        const asks = ['AskUserQuestion', 'ExitPlanMode'].includes(input?.tool_name);
        const doing = describeTool(input?.tool_name, input?.tool_input);
        this.#set(p, { state: asks || p.asking.size ? 'waiting' : 'working', ...(doing && { activity: doing, activityAt: Date.now() }) });
        return this.#guardStudio(p, input);
      }
      case 'PostToolUse': if (p.state !== 'working' && !p.asking.size) this.#set(p, { state: 'working' }); return;
      case 'PermissionRequest': if (sub) p.asking.add(sub); this.#set(p, { state: 'waiting' }); return;
      case 'Notification':
        if (input?.notification_type === 'permission_prompt') this.#set(p, { state: 'waiting' });
        else if (input?.notification_type === 'idle_prompt' && !p.asking.size && ['working', 'waiting'].includes(p.state)) { this.release(p); this.#set(p, { state: 'done', activity: '' }); }
        return;
      case 'Stop': case 'StopFailure': {
        // A background subagent may still be using Studio; Claude stops again after it.
        if (!input?.background_tasks?.some((t) => ['subagent', 'workflow', 'teammate'].includes(t.type))) this.release(p);
        if (!p.asking.size) this.#set(p, { state: event === 'Stop' ? 'done' : 'error', activity: event === 'Stop' ? '' : 'Arrêté par une erreur (voir le terminal)' });
        this.#flushSoon(p);
        this.onDone(this.projects.get(p.projectId), p);
        return;
      }
      case 'Interrupt':
        p.asking.clear();
        this.release(p);
        this.#set(p, { state: 'interrupted', activity: '' });
        this.#flushSoon(p);
        return;
      case 'SessionEnd': this.release(p);
    }
  }

  async #guardStudio(p, input) {
    const refuse = (reason) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });
    if (!input) return refuse('Appel trop volumineux pour être vérifié : découpe-le.');
    const tool = studioTool(input.tool_name, input.tool_input);
    if (!tool) return;
    const project = this.projects.get(p.projectId);
    const studioId = input.tool_input?.studio_id;
    // Asked again each time: the same window may have opened another game.
    const linked = FREE.has(tool) ? null : studioFor(project, await listStudios());
    if (!p.pty) return refuse('Agent arrêté.');
    const verdict = decide({ tool, studioId, linked, holder: this.holders.get(p.projectId), pane: p });
    if (verdict.deny) return refuse(verdict.deny);
    if (verdict.take && this.holders.get(p.projectId)?.id !== p.id) {
      this.holders.set(p.projectId, p);
      this.emit('holder', { projectId: p.projectId, holder: { id: p.id, name: p.name } });
    }
  }
}
