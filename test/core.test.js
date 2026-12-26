import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inside, readRojo } from '../src/main/store.js';
import { kindOf, listAssets, register, patch, isAccepted, restoreRevision } from '../src/main/assets.js';
import { readSystem } from '../src/main/map.js';
import { decide, studioTool } from '../src/main/guard.js';
import { Projects, slug } from '../src/main/projects.js';
import { studioFor, findStudio, windowOf, openStudio } from '../src/main/studio.js';
import { History } from '../src/main/history.js';
import { detectTools, run } from '../src/main/tools.js';
import { ROLES, KIND_JOBS, briefing } from '../src/main/roles.js';
import { agentEnv, createAccountDir } from '../src/main/accounts.js';
import { startServer, serverInfo } from '../src/main/server.js';
import { Simulation, sample } from '../src/ui/vfxsim.js';

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bwo-')));
const template = path.join(import.meta.dirname, '../template');

test('paths cannot leave the project', () => {
  const root = tmp();
  assert.equal(inside(root, 'a/b.png'), path.join(root, 'a', 'b.png'));
  for (const bad of ['../x', 'a/../../x', 'C:\\Windows\\x', '\\\\host\\x']) assert.throws(() => inside(root, bad));
  fs.symlinkSync(os.tmpdir(), path.join(root, 'lien'), 'junction');
  assert.throws(() => inside(root, 'lien/x'));
});

test('asset kinds follow folders and extensions', () => {
  const cases = { 'art/miniatures/a.png': 'miniature', 'art/icones/a.png': 'icone', 'art/silicone.png': 'icone', 'art/x.png': 'image', 'art/modeles/a.glb': 'modele', 'art/animations/a.glb': 'animation', 'src/shared/vfx/Boom.json': 'vfx', 'x/boom.vfx.json': 'vfx', 'art/interfaces/shop.html': 'interface', 'docs/a.html': null, 'default.project.json': null, 'a.wav': 'son' };
  delete cases['art/silicone.png'];
  for (const [p, k] of Object.entries(cases)) assert.equal(kindOf(p), k, p);
});

test('programs are found in folders with accents', async () => {
  const dir = path.join(tmp(), 'Hélène & co'), before = process.env.PATH;
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'claude.exe'), '');
  process.env.PATH = `${dir};${before}`;
  try { assert.equal((await detectTools()).claude, path.join(dir, 'claude.exe')); } finally { process.env.PATH = before; await detectTools(); }
});

test('each Claude account has its own folder, and nothing overrides its sign-in', () => {
  const from = { PATH: 'x', ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: 'https://autre', CLAUDE_CODE_OAUTH_TOKEN: 't', Claude_Config_Dir: 'main', CLAUDE_CODE_NO_FLICKER: '1' };
  assert.deepEqual(agentEnv(undefined, from), from); // the main account keeps the user's own set-up
  assert.deepEqual(agentEnv('d', from), { PATH: 'x', CLAUDE_CODE_NO_FLICKER: '1', CLAUDE_CONFIG_DIR: 'd' });

  const root = tmp(), main = path.join(root, 'main'), dir = path.join(root, 'comptes', 'a');
  fs.mkdirSync(path.join(main, 'skills', 's'), { recursive: true });
  fs.writeFileSync(path.join(main, 'skills', 's', 'SKILL.md'), 'x');
  fs.writeFileSync(path.join(main, '.credentials.json'), 'secret');
  fs.writeFileSync(path.join(main, 'settings.json'), JSON.stringify({ apiKeyHelper: 'h', permissions: { defaultMode: 'plan' }, env: { ANTHROPIC_API_KEY: 'k', A: '1' } }));
  createAccountDir(dir, main);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['.claude.json', 'settings.json', 'skills']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')), { permissions: { defaultMode: 'plan' }, env: { A: '1' } });
  createAccountDir(path.join(root, 'comptes', 'b'), path.join(root, 'absent'));
  fs.writeFileSync(path.join(main, 'settings.json'), '{ // mal écrit');
  createAccountDir(path.join(root, 'comptes', 'c'), main);
  assert.equal(fs.readFileSync(path.join(main, 'settings.json'), 'utf8'), '{ // mal écrit'); // the user's own file stays

  fs.writeFileSync(path.join(root, 'etat.json'), JSON.stringify({ settings: { theme: 'clair' } })); // saved by 0.5.0
  const projects = new Projects(root, root, root);
  assert.equal(projects.state.settings.theme, 'auto');
  projects.state.settings.theme = 'clair';
  projects.save();
  assert.equal(new Projects(root, root, root).state.settings.theme, 'clair'); // chosen since: kept
  assert.equal(projects.accountDir(''), undefined);
  assert.throws(() => projects.accountDir('../..'), /n’existe plus/);
  projects.state.accounts.push({ id: 'a', name: 'Pro' });
  assert.equal(projects.accountDir('a'), dir);
});

test('ChatGPT gets the visual work, Claude keeps the code and the 3D', () => {
  const visual = Object.keys(KIND_JOBS).filter((k) => ROLES[KIND_JOBS[k].role].visual);
  assert.deepEqual(visual, ['charte', 'miniature', 'icone', 'image', 'interface']);
  const brief = (role, chatgpt) => briefing({ role, project: { name: 'Jeu' }, blender: 'blender.exe', chatgpt });
  assert.match(brief('interface', true), /image_gen[\s\S]*Ne code pas l’interface en Luau/);
  assert.match(brief('interface', false), /Ne code pas l’interface en Luau/);
  assert.doesNotMatch(brief('graphiste', true), /Exporte en GLB/);
  assert.match(brief('artiste3d', false), /Exporte en GLB/);
  assert.match(brief('code', false), /ChatGPT le fait mieux/);
  assert.doesNotMatch(brief('graphiste', false), /ChatGPT le fait mieux/);
  for (const role in ROLES) assert.match(brief(role, false), /notes\/charte-graphique\.md/);
  for (const p of ['art/charte/charte.html', 'art/charte/v1/charte.html']) assert.equal(kindOf(p), 'charte');
});

test('revisions, verdicts and published ids follow the content', () => {
  const project = { dir: tmp() }, file = path.join(project.dir, 'art/images/a.png');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'un');
  register(project, 'art/images/a.png', { status: 'validated', agent: 'X' });
  patch(project, 'art/images/a.png', { robloxId: 'rbxassetid://1' });
  assert.equal(isAccepted(project, 'art/images/a.png'), true);
  fs.writeFileSync(file, 'deux');
  assert.equal(isAccepted(project, 'art/images/a.png'), false);
  register(project, 'art/images/a.png', {});
  let [a] = listAssets(project);
  assert.equal(a.status, 'draft'); assert.equal(a.robloxId, undefined); assert.equal(a.revisions.length, 2);
  restoreRevision(project, 'art/images/a.png', a.revisions[1].id);
  assert.equal(fs.readFileSync(file, 'utf8'), 'un');
  assert.equal(listAssets(project)[0].revisions.length, 2);
  // Same file whatever the letter case; folders absent from Assets are refused.
  assert.equal(register(project, 'ART/Images/A.PNG', {}).path, 'art/images/a.png');
  fs.mkdirSync(path.join(project.dir, 'build')); fs.writeFileSync(path.join(project.dir, 'build/b.png'), 'b');
  assert.throws(() => register(project, 'build/b.png', {}), /n'apparaît pas/);
});

test('studio guard: right place, reading never waits', () => {
  const linked = { id: 's1', name: 'Jeu' };
  assert.equal(studioTool('mcp__Roblox_Studio__execute_luau'), 'execute_luau');
  assert.equal(studioTool('mcp__bwo__studio_capture'), null);
  assert.equal(studioTool('mcp__roblox__execute_luau', { studio_id: 's1' }), 'execute_luau');
  assert.equal(studioTool('mcp__bwo__studio_capture', { studio_id: 's1' }), null);
  assert.equal(studioTool('Bash'), null);
  assert.ok(decide({ tool: 'execute_luau', studioId: 's1', linked: null }).deny);
  assert.ok(decide({ tool: 'execute_luau', studioId: 'autre', linked }).deny);
  assert.ok(decide({ tool: 'script_read', studioId: 'autre', linked }).deny);
  assert.deepEqual(decide({ tool: 'script_read', studioId: 's1', linked }), { take: false });
  assert.deepEqual(decide({ tool: 'execute_luau', studioId: 's1', linked }), { take: true });
  assert.deepEqual(decide({ tool: 'get_roblox_skill', linked: null }), { take: false });
});

test('a new project gets its own folder, port and name; nothing is overwritten', () => {
  const data = tmp(), docs = tmp(), projects = new Projects(data, docs, template);
  const a = projects.create('Mon Été !'), b = projects.create('Deux');
  assert.equal(path.basename(a.dir), 'Mon-Ete');
  const conf = JSON.parse(fs.readFileSync(path.join(a.dir, 'default.project.json'), 'utf8'));
  assert.equal(conf.name, 'Mon-Ete'); assert.equal(conf.servePort, a.port); assert.notEqual(a.port, b.port);
  assert.ok(fs.existsSync(path.join(a.dir, '.gitignore')));
  assert.throws(() => projects.create('Mon Été'), /existe déjà/);
  assert.equal(new Projects(data, docs, template).list().length, 2);
  // Added again, a project finds its history; a new game in the same folder does not.
  projects.forget(b.id); assert.equal(projects.add(b.dir).id, b.id);
  projects.forget(b.id); fs.rmSync(b.dir, { recursive: true }); assert.notEqual(projects.create('Deux').id, b.id);
  // The user's Rojo file may hold comments, and is never touched.
  fs.writeFileSync(path.join(a.dir, 'default.project.json'), '{ // nom\n "name": "a//b,]", /* x */ "servePort": 1, }');
  assert.deepEqual(readRojo(a.dir), { name: 'a//b,]', servePort: 1 });
  fs.writeFileSync(path.join(a.dir, 'default.project.json'), '{'); assert.equal(readRojo(a.dir), null);
  assert.equal(fs.readdirSync(a.dir).filter((f) => f.includes('illisible')).length, 0);
  assert.equal(slug('../..'), '');
  assert.equal(studioFor(a, [{ id: '1', name: 'Mon-Ete.rbxl' }, { id: '2', name: 'Autre' }]).id, '1');
  assert.equal(studioFor({ ...a, place: 'place:9' }, [{ id: '1', name: 'Mon-Ete.rbxl' }]), null);
});

test('history restores content without touching the project’s own git', async () => {
  await detectTools();
  const project = { id: 'p', dir: tmp() }, history = new History(tmp()), f = path.join(project.dir, 'a.txt');
  fs.writeFileSync(f, 'un'); assert.equal(await history.snapshot(project, 'v1'), true);
  assert.equal(await history.snapshot(project, 'rien'), false);
  fs.writeFileSync(f, 'deux'); fs.writeFileSync(path.join(project.dir, 'b.txt'), 'b');
  const [v1] = await history.list(project);
  await history.restore(project, v1.sha);
  assert.equal(fs.readFileSync(f, 'utf8'), 'un');
  assert.ok(fs.existsSync(path.join(project.dir, 'b.txt')));
  assert.equal(fs.existsSync(path.join(project.dir, '.git')), false);
  assert.deepEqual((await history.list(project)).map((v) => v.label).slice(1), ['Avant restauration', 'v1']);
});

test('history survives nested repositories and keeps source folders named Build', async () => {
  const { stdout } = await run('git', ['--version']); assert.ok(stdout);
  const project = { id: 'n', dir: tmp() }, history = new History(tmp()), at = (f) => path.join(project.dir, f);
  fs.mkdirSync(at('src/Build'), { recursive: true }); fs.writeFileSync(at('src/Build/a.luau'), 'un');
  fs.mkdirSync(at('lib')); fs.writeFileSync(at('lib/x'), 'x'); await run('git', ['init', '-q', at('lib')]);
  assert.equal(await history.snapshot(project, 'v1'), true);
  fs.writeFileSync(at('src/Build/a.luau'), 'deux');
  await history.restore(project, (await history.list(project))[0].sha);
  assert.equal(fs.readFileSync(at('src/Build/a.luau'), 'utf8'), 'un');
});

test('map reads tags and requires', () => {
  const s = readSystem('src/server/Boutique.luau', '--!strict\n--@systeme Économie / Boutique\nlocal D = require(script.Parent.Donnees)\nlocal E = require(Shared:WaitForChild("Economie"))');
  assert.equal(s.category, 'Économie'); assert.equal(s.name, 'Boutique'); assert.deepEqual(s.uses, ['Donnees', 'Economie']);
  assert.equal(readSystem('src/server/init.server.luau', '').file, 'server');
});

test('local server: token, host and origin are checked; tools answer over MCP', async (t) => {
  const seen = [];
  const server = await startServer((k) => (k === 'bon' ? { id: 'p' } : undefined), async (p, ev, input) => { seen.push([ev, input]); return { ok: 1 }; }, [{ name: 'echo', description: 'd', inputSchema: { type: 'object' }, run: (_p, a) => { if (a.boom) throw new Error('non'); return a.x; } }]);
  t.after(() => server.close());
  const url = `http://127.0.0.1:${serverInfo.port}`, post = (p, body, headers) => fetch(url + p, { method: 'POST', body: JSON.stringify(body), headers });
  assert.equal((await post('/hook/mauvais/Stop', {})).status, 404);
  assert.equal((await post('/hook/bon/Stop', {}, { origin: 'https://evil.example' })).status, 403);
  assert.deepEqual(await (await post('/hook/bon/Stop', { a: 1 })).json(), { ok: 1 });
  assert.deepEqual(seen, [['Stop', { a: 1 }]]);
  assert.equal((await post('/mcp/bon', { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  const rpc = async (method, params) => (await (await post('/mcp/bon', { jsonrpc: '2.0', id: 1, method, params })).json()).result;
  assert.equal((await rpc('tools/list')).tools[0].name, 'echo');
  assert.equal((await rpc('tools/call', { name: 'echo', arguments: { x: 'oui' } })).content[0].text, 'oui');
  assert.equal((await rpc('tools/call', { name: 'echo', arguments: { boom: 1 } })).isError, true);
});

test('vfx: sequences, bursts, rates and seeking', () => {
  assert.equal(sample([[0, 0], [1, 10]], 0.5), 5); assert.deepEqual(sample([[0, [0, 0, 0]], [1, [10, 20, 30]]], 0.5), [5, 10, 15]);
  const s = new Simulation({ duration: 1, emitters: [{ Burst: 10, Lifetime: [0.5, 0.5], Speed: [5, 5] }, { Rate: 60, Duration: 0.5, Lifetime: [0.2, 0.2] }] });
  s.seek(0.1); assert.equal(s.particles[0].length, 10); assert.ok(s.particles[0][0].y > 0.3);
  s.seek(0.45); assert.ok(Math.abs(s.particles[1].length - 12) <= 2);
  s.seek(1); assert.equal(s.particles[0].length + s.particles[1].length, 0);
  const loop = new Simulation({ duration: 1, loop: true, emitters: [{ Burst: 3, Lifetime: 0.1 }] });
  loop.seek(1.05); assert.equal(loop.particles[0].length, 3);
});

/** Waits for what a terminal should receive, however slow the machine. */
const wrote = async (written, n) => { for (let i = 0; i < 500 && written.length < n; i++) await new Promise((r) => { setTimeout(r, 10); }); };

test('answers wait for the end of the turn; a pane blocked on a question gets nothing', async (t) => {
  const { Agents } = await import('../src/main/agents.js');
  const projects = new Projects(tmp(), tmp(), template), project = projects.create('Agents'), done = [];
  const agents = new Agents(projects, tmp(), () => {}, () => done.push(1));
  t.after(() => agents.panes.clear());
  const written = [], pane = { id: 'p1', projectId: project.id, type: 'claude', name: 'A', state: 'waiting', started: true, queue: [], asking: new Set(), pty: { write: (d) => written.push(d) } };
  agents.panes.set('p1', pane);
  assert.equal(agents.deliver(project.id, 'p1', 'refais'), 'en attente');
  await agents.hook(pane, 'PostToolUse', {});
  assert.deepEqual(written, []);
  await agents.hook(pane, 'Stop', {});
  await wrote(written, 2);
  assert.deepEqual(written, ['\x1b[200~refais\x1b[201~', '\r']);
  assert.equal(agents.deliver('inconnu-pane', 'p1', 'x'), 'envoyé');
  const deny = await agents.hook(pane, 'PreToolUse', null);
  assert.equal(deny.hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(done.length, 1);

  // A subagent's open question blocks the message until it is answered.
  await new Promise((r) => { setTimeout(r, 500); }); // the previous message's Enter
  written.length = 0;
  await agents.hook(pane, 'PermissionRequest', { agent_id: 's' });
  await agents.hook(pane, 'Stop', {});
  assert.equal(pane.state, 'waiting');
  assert.equal(agents.deliver(project.id, 'p1', 'plus tard'), 'en attente');
  assert.deepEqual(written, []);
  assert.deepEqual(project.panes.find((x) => x.id === 'p1').queue, ['plus tard']); // survives a restart
  await agents.hook(pane, 'Interrupt', {});
  await wrote(written, 1);
  assert.deepEqual(written, ['\x1b[200~plus tard\x1b[201~']);

  // Studio stays with the pane while its background subagent works.
  agents.holders.set(project.id, pane);
  await agents.hook(pane, 'Stop', { background_tasks: [{ type: 'subagent' }] }); assert.ok(agents.holder(project.id));
  await agents.hook(pane, 'Stop', { background_tasks: [] }); assert.equal(agents.holder(project.id), null);
});

test('ChatGPT: a failed request ends the turn unless it is tried again; subagents are told apart by their turn', async (t) => {
  const { Agents } = await import('../src/main/agents.js');
  const projects = new Projects(tmp(), tmp(), template), project = projects.create('ChatGPT');
  const agents = new Agents(projects, tmp(), () => {}, () => {});
  t.after(() => agents.panes.clear());
  const written = [], pane = { id: 'p1', projectId: project.id, type: 'claude', model: 'chatgpt', mode: 'manual', name: 'A', state: 'idle', queue: [], asking: new Set(), pty: { write: (d) => written.push(d) } };
  agents.panes.set('p1', pane);
  await agents.hook(pane, 'UserPromptSubmit', { session_id: 's1', turn_id: 'mien' });
  assert.equal(pane.sessionId, 's1');
  await agents.hook(pane, 'PostModelRequest', { turn_id: 'fille', status: 'failed' }); assert.equal(pane.state, 'working');
  await agents.hook(pane, 'PostModelRequest', { turn_id: 'mien', status: 'failed' }); assert.equal(pane.state, 'error');
  await agents.hook(pane, 'PostModelRequest', { turn_id: 'mien', status: 'completed' }); assert.equal(pane.state, 'working');
  await agents.hook(pane, 'PermissionRequest', { turn_id: 'fille' });
  await agents.hook(pane, 'Stop', { turn_id: 'mien' });
  assert.equal(agents.deliver(project.id, 'p1', 'x'), 'en attente'); // Enter would approve the subagent's request
  assert.equal(pane.state, 'waiting');
  await new Promise((r) => { setTimeout(r, 600); });
  assert.deepEqual(written, []);
  agents.write('p1', 'n'); // refused: Codex sends nothing, and the agent's own turn is over
  assert.equal(pane.state, 'done');
  await new Promise((r) => { setTimeout(r, 2000); });
  assert.deepEqual(written, ['n', '\x1b', '\x1b[200~x\x1b[201~', '\r']); // Esc first: a menu left open would take Enter as a yes
  agents.holders.set(project.id, pane);
  await agents.hook(pane, 'PreToolUse', { turn_id: 'fille', tool_name: 'Bash', tool_input: {} }); assert.equal(pane.state, 'done');
  await agents.hook(pane, 'SubagentStop', { turn_id: 'fille' }); assert.equal(agents.holder(project.id), null);
});

test('Studio line: each agent in turn, told when it is its turn, and other projects apart', async (t) => {
  const { Agents } = await import('../src/main/agents.js');
  const projects = new Projects(tmp(), tmp(), template), project = projects.create('File'), other = projects.create('Autre');
  const agents = new Agents(projects, tmp(), () => {}, () => {});
  t.after(() => agents.panes.clear());
  const make = (id, projectId = project.id) => {
    const p = { id, projectId, type: 'claude', name: id, started: true, state: 'working', queue: [], asking: new Set(), got: [], pty: { write: (d) => p.got.push(d) } };
    agents.panes.set(id, p);
    return p;
  };
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => make(id)), x = make('x', other.id);
  const line = () => agents.holder(project.id)?.line.map((p) => p.id).join(''), told = (p) => /c’est ton tour/.test(p.got.join(''));
  assert.equal(agents.takeStudio(a), undefined);
  assert.equal(agents.takeStudio(x), undefined); // another project has its own window
  assert.match(agents.takeStudio(b), /n° 1 /); assert.match(agents.takeStudio(c), /n° 2 /); assert.match(agents.takeStudio(d), /n° 3 /);
  assert.match(agents.takeStudio(b), /n° 1 /); assert.equal(line(), 'bcd'); // asking again changes nothing
  await agents.hook(b, 'Stop', {}); assert.equal(line(), 'bcd'); // waiting is done with the turn over
  await agents.hook(a, 'Stop', {});
  assert.equal(agents.holder(project.id).id, 'b'); assert.ok(told(b)); assert.ok(!told(c));
  await agents.hook(b, 'UserPromptSubmit', {}); assert.equal(agents.takeStudio(b), undefined);
  // c is still at work when Studio comes to it: its turn ends without giving Studio away, and it is told.
  await agents.hook(b, 'Stop', {}); assert.equal(agents.holder(project.id).id, 'c'); assert.ok(!told(c));
  await agents.hook(c, 'Stop', {}); assert.equal(agents.holder(project.id).id, 'c');
  await new Promise((r) => { setTimeout(r, 600); }); assert.ok(told(c));
  await agents.hook(c, 'UserPromptSubmit', {}); await agents.hook(c, 'Stop', {});
  // d finds Studio by itself before the end of its turn: nothing to tell it.
  assert.equal(agents.holder(project.id).id, 'd'); assert.equal(agents.takeStudio(d), undefined);
  agents.takeStudio(a); agents.takeStudio(b);
  await agents.hook(a, 'Interrupt', {}); assert.equal(line(), 'b'); // stopped by the user: out of the line
  await agents.hook(d, 'Stop', {}); assert.ok(!told(d)); assert.equal(agents.holder(project.id).id, 'b');
  agents.freeStudio(project.id); assert.equal(agents.holder(project.id), null);
  assert.equal(agents.holder(other.id).id, 'x');
});

test('each project opens its own Studio window, once', async () => {
  const projects = new Projects(tmp(), tmp(), template), p = projects.create('Mon Jeu'), opened = [];
  assert.equal(windowOf(p), null); // never built: the user chooses
  const file = path.join(p.dir, 'build', 'Mon-Jeu.rbxl');
  fs.mkdirSync(path.dirname(file)); fs.writeFileSync(file, '');
  assert.equal(windowOf(p), file);
  assert.equal(windowOf({ ...p, place: 'place:9' }), null); // the local copy may be older than the published game
  fs.writeFileSync(`${file}.lock`, ''); assert.equal(windowOf(p), null); fs.rmSync(`${file}.lock`);
  const seen = { id: 's', name: 'Mon-Jeu.rbxl' }, find = async () => (opened.length ? seen : null), opts = { find, wait: 200, step: 5 };
  const both = await Promise.all([1, 2].map(() => openStudio(p, async (f) => { await new Promise((r) => { setTimeout(r, 20); }); opened.push(f); }, opts)));
  assert.deepEqual(both, [seen, seen]); assert.deepEqual(opened, [file]);
  await findStudio(p, [{ id: 's', name: 'Mon Jeu (placeId: 9)', placeId: 9, universeId: 8 }]);
  assert.equal(windowOf(p), 'roblox-studio:1+task:EditPlace+placeId:9+universeId:8');
  assert.equal(windowOf({ ...p, place: 'place:7' }), null); // linked to another place since
});
