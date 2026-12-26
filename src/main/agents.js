// The terminals: agents (Claude Code, or Codex for ChatGPT) and plain shells, one pty per pane.
// type 'claude' means any agent, whatever its maker: saved projects already use it.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import pty from 'node-pty';
import headless from '@xterm/headless';
import { SerializeAddon } from '@xterm/addon-serialize';
import { tools, killTree } from './tools.js';
import { writeJson } from './store.js';
import { serverInfo } from './server.js';
import { ROLES, briefing } from './roles.js';
import { studioTool, decide, FREE } from './guard.js';
import { studioFor, findStudio } from './studio.js';
import { codexArgs } from './codex.js';
import { agentEnv } from './accounts.js';
import { limitOf, backAt, takeOver } from './limit.js';
import { reassign } from './assets.js';

const HOOKS = ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PermissionRequest', 'Notification', 'Stop', 'StopFailure', 'Interrupt', 'SubagentStop', 'SessionEnd'];
const READY = ['done', 'interrupted', 'error']; // turn over: a message can be typed in
const MODES = ['manual', 'acceptEdits', 'auto', 'plan', 'bypassPermissions'];
export const CHATGPT = 'chatgpt'; // this "model" starts Codex, which picks OpenAI's recommended model
const QUIET_TOOLS = ['set_status', 'show_asset', 'request_review', 'list_assets', 'render_image', 'studio_capture', 'open_studio', 'game_stats'];

/** Whether Codex currently has permission requests judged by its own reviewer rather than by the user. */
const selfReviewed = (transcript) => { try { const t = fs.readFileSync(transcript, 'utf8'); return t.lastIndexOf('"approvals_reviewer":"auto_review"') > t.lastIndexOf('"approvals_reviewer":"user"'); } catch { return false; } };
/** Codex's /side opens a second conversation next to the agent's own. */
const isSide = (transcript) => { try { return fs.readFileSync(transcript, 'utf8').split('\n', 1)[0].includes('"attached_thread":true'); } catch { return false; } };

const VERBS = { Read: 'Lit', Write: 'Écrit', Edit: 'Modifie', apply_patch: 'Modifie des fichiers', view_image: 'Regarde une image', Bash: 'Lance une commande', PowerShell: 'Lance une commande', Grep: 'Cherche dans le code', Glob: 'Cherche des fichiers', Task: 'Délègue une tâche', Agent: 'Délègue une tâche', WebSearch: 'Cherche sur le web', WebFetch: 'Lit une page web' };
export function describeTool(name, input = {}) {
  if (studioTool(name, input)) return 'Travaille dans Studio';
  const file = input.file_path ? ` ${path.basename(input.file_path)}` : '';
  if (/imagegen$/.test(name)) return 'Génère une image';
  return VERBS[name] ? VERBS[name] + file : null;
}

export class Agents {
  /** @param emit (type, payload) -> void ; @param onDone (project) -> void, after each finished turn */
  constructor(projects, runDir, emit, onDone) {
    Object.assign(this, { projects, runDir, emit, onDone });
    this.panes = new Map();
    this.holders = new Map(); // project id -> pane driving Studio
    this.lines = new Map(); // project id -> panes waiting for it, the first one next
  }

  static view(p) {
    const { id, projectId, type, role, name, tab, state, mission, activity, activityAt, started, job, account, lent, limit } = p;
    return { id, projectId, type, role, name, tab, state, mission, activity, activityAt, started, job, account, live: !!p.pty, lent, limit };
  }
  list(projectId) {
    const live = [...this.panes.values()].filter((p) => p.projectId === projectId);
    const saved = this.projects.get(projectId).panes.filter((s) => !this.panes.has(s.id)).map((s) => ({ ...s, projectId, state: 'paused' }));
    return [...live, ...saved].map(Agents.view);
  }
  /** Who drives the project's Studio, and who waits in line for it. */
  holder(projectId) { const h = this.holders.get(projectId); return h ? { id: h.id, name: h.name, line: (this.lines.get(projectId) ?? []).map(({ id, name }) => ({ id, name })) } : null; }
  byToken = (token) => [...this.panes.values()].find((p) => p.token === token);

  #changed(p) { this.emit('pane', Agents.view(p)); }
  #set(p, patch) { Object.assign(p, patch); if (patch.state && patch.state !== 'error') p.limit = undefined; this.#changed(p); }
  #persist(p) {
    const project = this.projects.get(p.projectId);
    const { id, type, role, name, tab, sessionId, started, mission, model, mode, job, queue, pending, account } = p;
    const saved = { id, type, role, name, tab, sessionId, started, mission, model, mode, job, queue, pending, account };
    const i = project.panes.findIndex((x) => x.id === id);
    if (i < 0) project.panes.push(saved); else project.panes[i] = saved;
    this.projects.save();
  }

  start({ projectId, type = 'claude', role = 'general', tab = 'principal', name, prompt = '', model, mode, job, command, account }) {
    const project = this.projects.get(projectId);
    if (type !== 'claude') role = 'terminal';
    const s = this.projects.state.settings;
    model ??= s.model;
    account = type === 'claude' && model !== CHATGPT ? account ?? s.account : undefined;
    const label = type === 'claude' ? (name || ROLES[role]?.label || 'Agent') + (model === CHATGPT ? ' ChatGPT' : '') : 'Terminal';
    const taken = new Set(this.list(projectId).map((p) => p.name));
    let unique = label;
    for (let i = 2; taken.has(unique); i++) unique = `${label} ${i}`;
    const pane = { id: randomUUID(), projectId, type, role, tab, job, account, name: unique, model, mode: mode ?? s.mode, sessionId: randomUUID(), started: false };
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
    // What had not reached the agent yet goes with it.
    const all = [saved.pending, ...saved.queue ?? [], prompt].filter(Boolean).join('\n\n');
    return this.#launch(project, pane, { prompt: all, resume: pane.started });
  }

  #launch(project, pane, { prompt, command, resume }) {
    let file, args;
    const accountDir = this.projects.accountDir(pane.account); // its conversation lives there too
    pane.token = randomUUID();
    if (pane.type === 'claude') {
      const codex = pane.model === CHATGPT;
      file = codex ? tools.codex : tools.claude;
      if (!file) throw new Error(codex ? 'Pour utiliser ChatGPT, installe d’abord Codex (Réglages, « Outils détectés »), puis réessaie.' : 'Claude Code n’est pas installé.');
      args = codex ? this.#codexArgs(project, pane, resume, prompt) : this.#claudeArgs(project, pane, resume, prompt);
    } else {
      file = 'powershell.exe';
      args = command ? ['-NoLogo', '-NoExit', '-Command', command] : ['-NoLogo'];
    }
    const term = pane.pty = pty.spawn(file, args, { name: 'xterm-256color', cols: 100, rows: 30, cwd: project.dir, env: { ...agentEnv(accountDir), COLORTERM: 'truecolor' } });
    Object.assign(pane, { state: pane.type === 'claude' ? 'idle' : 'shell', activity: '', queue: [], pending: prompt || undefined, asking: new Set() });
    pane.lent = undefined;
    pane.screen = new headless.Terminal({ cols: 100, rows: 30, scrollback: 1000, allowProposedApi: true }); // what a phone joining later is shown
    pane.screen.loadAddon(pane.serializer = new SerializeAddon());
    this.panes.set(pane.id, pane);
    term.onData((data) => { pane.screen.write(data); this.emit('data', { paneId: pane.id, data }); });
    term.onExit(() => {
      if (pane.pty !== term) return;
      pane.pty = null;
      this.release(pane);
      this.#cleanup(pane);
      this.#set(pane, { state: 'exited' });
    });
    this.#persist(pane);
    this.#changed(pane);
    // Still nothing after a while: the agent is asking something first (trust this folder, sign in…).
    if (prompt) setTimeout(() => { if (pane.pty === term && pane.state === 'idle') this.#set(pane, { state: 'waiting', activity: 'Une question t’attend dans ce terminal' }); }, 8000);
    return Agents.view(pane);
  }

  #brief(project, pane) { return briefing({ role: pane.role, project, studioName: studioFor(project)?.name, blender: tools.blender, chatgpt: pane.model === CHATGPT }); }
  #codexArgs(project, pane, resume, prompt) {
    if (prompt?.length > 8000) { // Windows refuses command lines over 32,767 characters
      const file = this.#files(pane)[2];
      fs.mkdirSync(this.runDir, { recursive: true });
      fs.writeFileSync(file, prompt);
      prompt = `Lis ce fichier en entier, c’est ma demande : ${file}`;
    }
    return codexArgs({ url: (route) => `http://127.0.0.1:${serverInfo.port}/${route}/${pane.token}`, quietTools: QUIET_TOOLS, studio: tools.studio, brief: this.#brief(project, pane), mode: pane.mode, sessionId: resume && pane.sessionId, prompt });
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
    fs.writeFileSync(brief, this.#brief(project, pane));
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
    // Codex says nothing when a subagent's request is refused: the key that answers it is the only sign.
    if (p.model === CHATGPT && p.state === 'waiting' && p.asking.size && /^[\r\x1bynp1-9]$/.test(data)) {
      p.asking.delete([...p.asking][0]);
      if (!p.asking.size) { this.#set(p, { state: p.over ? 'done' : 'working' }); this.#flushSoon(p); }
      return;
    }
    if (data === '\r' && p.state === 'waiting' && p.started) this.#set(p, { state: 'working' });
  }
  resize(id, cols, rows) {
    const p = this.panes.get(id);
    if (p?.pty && !p.lent && cols > 1 && rows > 1) this.#size(p, Math.floor(cols), Math.floor(rows));
  }
  #size(p, cols, rows) { p.pty?.resize(cols, rows); p.screen.resize(cols, rows); }
  /** Gives a pane the size of a phone, or gives it back (null): the window then sets its own size again. */
  lend(id, size) {
    const p = this.panes.get(id);
    if (!p) return;
    if (size) this.#size(p, size.cols, size.rows);
    this.#set(p, { lent: size ?? undefined });
  }
  /** What a pane shows now, as text that draws it again. */
  screen(id) {
    const p = this.panes.get(id);
    if (!p) throw new Error('Cet agent n’est pas ouvert.');
    return new Promise((resolve) => { p.screen.write('', () => resolve(p.serializer.serialize())); });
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
    const term = p.pty;
    const send = () => {
      const text = p.queue.splice(0).join('\n\n');
      this.#persist(p);
      term.write(`\x1b[200~${text}\x1b[201~`);
      // Not into a permission prompt that opened meanwhile: Enter would approve it.
      setTimeout(() => { if (p.pty === term && !p.asking.size && p.state !== 'waiting') term.write('\r'); }, 400);
    };
    if (p.model !== CHATGPT) return send();
    // Codex may end its turn on a menu (« Implement this plan? ») where Enter means yes: Esc closes it first.
    if (p.sending) return;
    p.sending = true;
    const free = () => p.pty === term && !p.asking.size && READY.includes(p.state);
    setTimeout(() => { if (free()) term.write('\x1b'); }, 500);
    setTimeout(() => { p.sending = false; if (free() && p.queue.length) send(); }, 900);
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
  pause(projectId) { this.lines.delete(projectId); for (const p of [...this.panes.values()].filter((x) => x.projectId === projectId)) this.#pause(p); }
  #pause(p) {
    this.#stop(p);
    this.panes.delete(p.id);
    this.emit('pane', { ...Agents.view(p), state: 'paused', limit: undefined });
  }
  /** Gives the task of an agent stopped by its account's limit to a new one. The first is paused: Claude Code would go on by itself once the limit is over. */
  handOver(projectId, paneId, { model, account }) {
    const p = this.panes.get(paneId);
    if (!p?.limit) throw new Error('Cet agent n’est plus arrêté par sa limite.');
    const next = this.start({ projectId, role: p.role, tab: p.tab, name: p.name.replace(/( ChatGPT)?( \d+)?$/, ''), model: model ?? p.model, account, mode: p.mode, job: p.job, prompt: takeOver(p.transcript, p.queue) });
    p.queue = [];
    this.#persist(p);
    reassign(this.projects.get(projectId), p.id, next);
    this.#pause(p);
    return next;
  }
  stopAll() { this.lines.clear(); for (const p of this.panes.values()) if (p.pty) this.#stop(p); }
  busy() { return [...this.panes.values()].filter((p) => p.pty && ['working', 'waiting'].includes(p.state)).length; }

  #held(projectId) { this.emit('holder', { projectId, holder: this.holder(projectId) }); }
  /** Gives Studio to this agent, or puts it in line. @returns what to tell it when it has to wait */
  takeStudio(p) {
    const h = this.holders.get(p.projectId);
    if (h?.id === p.id) { p.called = false; return; }
    if (!h) { this.holders.set(p.projectId, p); this.#held(p.projectId); return; }
    if (!this.lines.has(p.projectId)) this.lines.set(p.projectId, []);
    const line = this.lines.get(p.projectId);
    if (!line.some((x) => x.id === p.id)) { line.push(p); this.#held(p.projectId); }
    return `Studio est occupé par l’agent « ${h.name} ». Tu es n° ${line.findIndex((x) => x.id === p.id) + 1} dans la file d’attente. Avance sur ce qui ne demande pas Studio, puis TERMINE ton tour, sans réessayer en boucle : un message te préviendra quand Studio sera à toi.`;
  }
  /** The agent leaves Studio, or its place in line. The next one gets Studio. */
  release(p) {
    const line = this.lines.get(p.projectId) ?? [], i = line.findIndex((x) => x.id === p.id);
    if (i >= 0) { line.splice(i, 1); this.#held(p.projectId); }
    if (this.holders.get(p.projectId)?.id !== p.id) return;
    p.called = false;
    const next = line.shift();
    if (next) this.holders.set(p.projectId, next); else this.holders.delete(p.projectId);
    this.#held(p.projectId);
    if (!next) return;
    next.called = true; // it does not know yet: at work, it is told at the end of its turn
    if (READY.includes(next.state) || next.over) this.#call(next);
  }
  #call(p) {
    p.called = false;
    this.deliver(p.projectId, p.id, 'Message de BWO Vibe : c’est ton tour, Roblox Studio t’est réservé. Reprends ce que tu voulais y faire. Il passera à l’agent suivant à la fin de ton tour.');
  }
  /** A finished turn gives Studio back, but keeps a place in line, or a Studio obtained without knowing it. */
  #endTurn(p) {
    if (this.holders.get(p.projectId)?.id !== p.id) return;
    if (p.called) this.#call(p); else this.release(p);
  }
  freeStudio(projectId) { const h = this.holders.get(projectId); if (h) this.release(h); }

  status(p, { mission, activity }) {
    if (mission) p.mission = String(mission).slice(0, 60);
    if (activity) Object.assign(p, { activity: String(activity).slice(0, 160), activityAt: Date.now() });
    this.#persist(p);
    this.#changed(p);
  }

  /** Called for each Claude Code or Codex event of a pane. `input` is null when the event was too big to read. */
  async hook(p, event, input) {
    if (p.model === CHATGPT && input) { // Codex: a turn the user did not start is a subagent's
      // shortcut: Codex sends no end for /review, so the pane stays « Au travail » until the next prompt; handle it if people use it here.
      if (event === 'UserPromptSubmit') {
        if (p.started && input.session_id !== p.sessionId && isSide(input.transcript_path)) { p.side = input.turn_id; return; }
        p.turn = input.turn_id;
        p.over = false;
      } else if (input.turn_id === p.side && ['Stop', 'Interrupt', 'PostModelRequest'].includes(event)) return;
      else if (event === 'SubagentStop' || input.turn_id !== p.turn) input.agent_id ??= input.turn_id;
      else p.over = ['Stop', 'StopFailure', 'Interrupt'].includes(event) || event === 'PostModelRequest' && input.status !== 'completed';
    }
    if (input?.transcript_path && !input.agent_id) p.transcript = input.transcript_path;
    const sub = input?.agent_id; // set when the event comes from a subagent
    const busy = sub && p.over ? 'done' : 'working'; // a Codex subagent may outlive its agent's turn, which is not started again
    if (sub && !['PermissionRequest', 'Notification'].includes(event)) p.asking.delete(sub);
    if (input?.session_id && !input.agent_id && input.session_id !== p.sessionId) { p.sessionId = input.session_id; this.#persist(p); }
    switch (event) {
      case 'UserPromptSubmit':
        p.asking.clear();
        if (!p.started || p.pending) { p.started = true; p.pending = undefined; this.#persist(p); }
        this.#set(p, { state: 'working' });
        return;
      case 'PreToolUse': {
        const asks = ['AskUserQuestion', 'ExitPlanMode', 'request_user_input'].includes(input?.tool_name);
        const doing = describeTool(input?.tool_name, input?.tool_input);
        this.#set(p, { state: asks || p.asking.size ? 'waiting' : busy, ...(doing && { activity: doing, activityAt: Date.now() }) });
        return this.#guardStudio(p, input);
      }
      case 'PostToolUse':
        if (p.state !== busy && !p.asking.size) this.#set(p, { state: busy });
        if (busy === 'done') this.#flushSoon(p);
        return;
      case 'SubagentStop':
        if (busy !== 'done') return;
        this.#endTurn(p);
        if (!p.asking.size) this.#set(p, { state: 'done', activity: '' });
        this.#flushSoon(p);
        return;
      case 'PermissionRequest': if (p.model === CHATGPT && selfReviewed(input?.transcript_path)) return; if (sub) p.asking.add(sub); this.#set(p, { state: 'waiting' }); return;
      case 'Notification':
        if (input?.notification_type === 'permission_prompt') this.#set(p, { state: 'waiting' });
        else if (input?.notification_type === 'idle_prompt' && !p.asking.size && ['working', 'waiting'].includes(p.state)) { this.#set(p, { state: 'done', activity: '' }); this.#endTurn(p); }
        return;
      // Codex has no event for a turn that fails: its last sign is a failed request. If it tries again, the next one says so.
      case 'PostModelRequest':
        if (sub) return input.status === 'failed' ? this.hook(p, 'SubagentStop', input) : undefined;
        if (input?.status === 'failed') return this.hook(p, 'StopFailure', input);
        if (p.state === 'error') this.#set(p, { state: 'working', activity: '' });
        return;
      case 'Stop': case 'StopFailure': {
        // A background subagent may still be using Studio; Claude stops again after it.
        if (!input?.background_tasks?.some((t) => ['subagent', 'workflow', 'teammate'].includes(t.type))) { if (event === 'Stop') this.#endTurn(p); else this.release(p); }
        const limit = event === 'StopFailure' && p.model !== CHATGPT && input && await limitOf(input) || undefined;
        if (!this.panes.has(p.id)) return; // closed meanwhile
        if (!p.asking.size) this.#set(p, { state: event === 'Stop' ? 'done' : 'error', activity: event === 'Stop' ? '' : limit ? backAt(limit.until) : 'Arrêté par une erreur (voir le terminal)', limit });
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
    const linked = FREE.has(tool) ? null : await findStudio(project);
    if (!p.pty) return refuse('Agent arrêté.');
    const verdict = decide({ tool, studioId, linked });
    const wait = verdict.deny ?? (verdict.take && this.takeStudio(p));
    if (wait) return refuse(wait);
  }
}
