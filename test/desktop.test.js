import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { Projects } from '../src/main/projects.js';
import { Desktop, configFiles, setEntry } from '../src/main/desktop.js';
import { startServer, serverInfo } from '../src/main/server.js';

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bwo-')));
const template = path.join(import.meta.dirname, '../template');
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

test('Claude Desktop: every place its settings may be in is found', () => {
  const APPDATA = tmp(), LOCALAPPDATA = tmp();
  assert.deepEqual(configFiles({ APPDATA, LOCALAPPDATA }), []);
  const dirs = [path.join(APPDATA, 'Claude'), path.join(LOCALAPPDATA, 'Packages/Claude_x/LocalCache/Roaming/Claude'), path.join(LOCALAPPDATA, 'Claude-Data/claude_x')];
  for (const d of dirs) fs.mkdirSync(d, { recursive: true });
  assert.deepEqual(configFiles({ APPDATA, LOCALAPPDATA }), dirs.map((d) => path.join(d, 'claude_desktop_config.json')));
});

test('Claude Desktop: its settings lose nothing, and an unreadable file is left alone', () => {
  const file = path.join(tmp(), 'claude_desktop_config.json'), entry = { command: 'x', args: [] };
  setEntry(file, entry); assert.deepEqual(read(file), { mcpServers: { 'bwo-vibe': entry } }); // no file yet
  const mine = { theme: 'dark', mcpServers: { autre: { command: 'y', env: { A: '1' } } }, inconnu: [1, { a: null }] };
  fs.writeFileSync(file, `\uFEFF${JSON.stringify(mine)}`);
  setEntry(file, entry);
  assert.deepEqual(read(file), { ...mine, mcpServers: { ...mine.mcpServers, 'bwo-vibe': entry } });
  assert.match(fs.readFileSync(`${file}.bwo-copie`, 'utf8'), /autre/);
  setEntry(file); assert.deepEqual(read(file), mine);
  for (const bad of ['{ "mcpServers": {', '[]', '{"mcpServers":[]}']) {
    fs.writeFileSync(file, bad);
    assert.throws(() => setEntry(file, entry), /mal écrit/); assert.equal(fs.readFileSync(file, 'utf8'), bad);
  }
});

test('Claude Desktop: through its bridge, the app closed, opened again, then taken back', async (t) => {
  const userData = tmp(), config = path.join(tmp(), 'claude_desktop_config.json'), projects = new Projects(userData, tmp(), template);
  const a = projects.create('Un'), b = projects.create('Deux'), released = [], calls = [], opened = [];
  const make = () => new Desktop({ projects, agents: { release: (p) => released.push(p.id) }, userData, program: process.execPath, port: () => serverInfo.port, files: () => [config], openIds: () => opened, open: (id, acting) => acting && calls.push(['ouvre', id]) });
  const schema = { type: 'object', properties: { x: { type: 'string' } } };
  const toolset = [{ name: 'lire', annotations: { readOnlyHint: true }, description: 'd', inputSchema: schema, on: () => false, run: (p, args) => `${p.name} ${p.projectId} ${JSON.stringify(args)}` }, { name: 'agir', annotations: {}, description: 'd', inputSchema: schema, run: () => { throw new Error('non'); } }, { name: 'set_status', description: 'd', inputSchema: schema, run: () => '' }];
  let desktop = make(), server;
  const listen = async () => { server = await startServer(() => undefined, () => {}, toolset, undefined, desktop); desktop.start(toolset); };
  await listen();
  assert.deepEqual(desktop.status(), { installed: true, on: false, connected: false, error: undefined });
  const post = (key, headers = {}) => fetch(`http://127.0.0.1:${serverInfo.port}/desktop`, { method: 'POST', headers: { ...(key && { authorization: `Bearer ${key}` }), ...headers }, body: '{"id":1,"method":"tools/list"}' }).then((r) => r.status);
  assert.equal(await post(''), 401); assert.equal(await post('undefined'), 401);
  desktop.set(true);
  const entry = read(config).mcpServers['bwo-vibe'], access = () => read(entry.args[1]);
  assert.ok(!JSON.stringify(entry).includes(access().token)); // nothing secret in Claude Desktop's settings
  assert.deepEqual([await post(access().token), await post(access().token, { origin: 'https://exemple.fr' }), await post('faux')], [200, 403, 401]);

  const child = spawn(entry.command, [...entry.args, '200'], { env: { ...process.env, ...entry.env } }), answers = new Map(), notices = [];
  t.after(() => { child.kill(); server.closeAllConnections(); server.close(); });
  readline.createInterface({ input: child.stdout }).on('line', (l) => { const m = JSON.parse(l); if (m.id === undefined) notices.push(m.method); else answers.get(m.id)(m); });
  let n = 0;
  const rpc = (method, params) => new Promise((resolve) => { answers.set(++n, resolve); child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`); });
  const call = async (name, args = {}) => { const { result } = await rpc('tools/call', { name, arguments: args }); return (result.isError ? 'REFUS ' : '') + result.content[0].text; };
  assert.equal((await rpc('initialize', { protocolVersion: '2025-06-18' })).result.serverInfo.name, 'bwo-vibe');
  assert.deepEqual((await rpc('tools/list')).result.tools.map((x) => x.name), ['list_projects', 'lire', 'agir']);
  assert.equal(desktop.status().connected, true);
  assert.deepEqual(JSON.parse(await call('list_projects')).map((p) => p.name).sort(), ['Deux', 'Un']);
  assert.match(await call('lire', { x: 'y' }), /REFUS Dis sur quel projet/);
  opened.push(a.id); assert.equal(await call('lire', { x: 'y' }), `Claude Desktop ${a.id} {"x":"y"}`);
  assert.match(await call('lire', { project: 'deux' }), new RegExp(b.id)); assert.match(await call('lire', { project: '../..' }), /REFUS Projet inconnu/);
  released.length = 0;
  assert.equal(await call('agir'), 'REFUS non'); assert.deepEqual([released, calls], [['claude-desktop'], [['ouvre', a.id]]]); // Studio is given back even so

  const old = access().token;
  server.closeAllConnections(); await new Promise((r) => { server.close(r); });
  assert.match(await call('lire'), /REFUS BWO Vibe est fermé\. Ouvre BWO Vibe/);
  assert.equal((await rpc('tools/list')).result.tools.length, 3); // still offered
  await new Promise((r) => { setTimeout(r, 400); });
  desktop = make(); await listen();
  assert.notEqual(access().token, old); assert.equal(await post(old), 401);
  assert.match(await call('lire'), /^Claude Desktop/);
  await new Promise((r) => { setTimeout(r, 400); });
  assert.ok(notices.includes('notifications/tools/list_changed'));

  const last = access().token;
  assert.equal(desktop.set(false).on, false);
  assert.equal(await post(last), 401); assert.match(await call('lire'), /REFUS L’accès de Claude Desktop est désactivé/);
  assert.deepEqual([read(config).mcpServers, fs.existsSync(entry.args[1])], [{}, false]);
  const closed = new Promise((r) => { child.on('exit', r); }); child.stdin.end(); assert.equal(await closed, 0);
});

test('Claude Desktop’s bridge leaves before an update, and does not come back at once', async () => {
  const userData = tmp(), config = path.join(tmp(), 'claude_desktop_config.json'), projects = new Projects(userData, tmp(), template);
  const desktop = new Desktop({ projects, agents: { release: () => {} }, userData, program: process.execPath, port: () => serverInfo.port, files: () => [config] });
  const server = await startServer(() => undefined, () => {}, [], undefined, desktop); desktop.start([]); desktop.set(true);
  const entry = read(config).mcpServers['bwo-vibe'], begin = () => { const child = spawn(entry.command, entry.args); return { child, gone: new Promise((r) => { child.on('exit', r); }) }; };
  const { child, gone } = begin();
  child.stdin.write('{"jsonrpc":"2.0","id":1,"method":"initialize"}\n'); await new Promise((r) => { child.stdout.once('data', r); });
  while (!desktop.status().connected) await new Promise((r) => { setTimeout(r, 20); });
  const from = Date.now(); await desktop.leave();
  assert.ok(Date.now() - from < 3000); assert.equal(await gone, 0);
  assert.equal(await begin().gone, 0); // Claude Desktop tries again during the update
  desktop.start([]); // the new version
  const again = begin(); await new Promise((r) => { setTimeout(r, 800); });
  assert.equal(again.child.exitCode, null); again.child.kill();
  server.closeAllConnections(); server.close(); desktop.stop();
});
