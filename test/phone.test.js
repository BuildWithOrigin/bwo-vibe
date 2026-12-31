import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Projects } from '../src/main/projects.js';
import { Link, SECRET, newSecret, roomOf } from '../src/phone/link.js';
import { phoneCommands } from '../src/main/phone.js';
import { register } from '../src/main/assets.js';
import { limitOf, backAt, takeOver } from '../src/main/limit.js';
import { NEWS } from '../src/ui/news.js';

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bwo-')));
const template = path.join(import.meta.dirname, '../template');

test('phone link: only the secret opens it; a message replayed, moved or changed breaks it', async () => {
  const wire = [], got = { pc: [], phone: [] }, broken = [];
  const make = (secret, side) => new Link(secret, side, (b) => wire.push(b), (m) => got[side].push(m), () => broken.push(side));
  const settle = () => new Promise((r) => { setTimeout(r, 30); });
  const secret = newSecret(), pc = make(secret, 'pc'), phone = make(secret, 'phone');
  assert.match(secret, SECRET);
  assert.match(await roomOf(secret), SECRET);
  assert.notEqual(await roomOf(secret), secret);
  phone.send({ n: 1 }); phone.send({ n: 2 }); // before the hello: they wait
  pc.read(phone.hello); phone.read(pc.hello);
  await settle();
  const [a, b] = wire.splice(0);
  pc.read(a); pc.read(b);
  pc.send('é'); await settle();
  phone.read(wire.splice(0)[0]); await settle();
  assert.deepEqual(got, { pc: [{ n: 1 }, { n: 2 }], phone: ['é'] });
  assert.deepEqual(broken, []);
  pc.read(b); await settle();
  assert.deepEqual([got.pc.length, broken.length], [2, 1]);

  // The same recording on a new connection, even with the same hello.
  const again = make(secret, 'pc');
  again.read(phone.hello); again.read(a); await settle();
  assert.deepEqual([got.pc.length, broken.length], [2, 2]);
  // A stranger who knows the room but not the secret.
  const own = make(secret, 'pc'), stranger = make(newSecret(), 'phone');
  own.read(stranger.hello); stranger.read(own.hello); stranger.send('x'); await settle();
  own.read(wire.splice(0)[0]); await settle();
  assert.deepEqual([got.pc.length, broken.length], [2, 3]);
});

test('phone: a message never answers a question it was not written for', async (t) => {
  const { Agents } = await import('../src/main/agents.js');
  const projects = new Projects(tmp(), tmp(), template), project = projects.create('Telephone');
  const agents = new Agents(projects, tmp(), () => {}, () => {}), opened = [], started = [];
  t.after(() => agents.panes.clear());
  const written = [], pane = { id: 'p1', projectId: project.id, type: 'claude', name: 'A', state: 'waiting', started: true, queue: [], asking: new Set(), pty: { write: (d) => written.push(d) } };
  agents.panes.set('p1', pane);
  const does = phoneCommands({ version: '1', projects, agents, open: (id) => opened.push(id), api: { startAgent: (o) => started.push(o), hasChatgpt: () => false, verdict: (...a) => { judged.push(a); return 0; }, runJob: (...a) => made.push(a) }, push: { key: 'k' }, picture: (_p, a) => a.path }), judged = [], made = [];
  assert.throws(() => does.say('p1', '1 chose à changer', false));
  assert.deepEqual(written, []);
  assert.equal(does.say('p1', 'oui\x1b[201~\r\n', true), 'tapé'); // no key hidden in the text, and no Enter
  assert.deepEqual(written.splice(0), ['oui[201~']);
  does.key('p1', 'entree'); does.key('p1', 'toString'); does.key('p1', 'dir');
  assert.deepEqual(written, ['\r']);
  assert.equal(pane.state, 'working');
  assert.throws(() => does.say('p1', 'oui', true));
  assert.equal(does.say('p1', 'plus tard', false), 'en attente');
  assert.throws(() => does.start(project.id, 'terminal', 'dir'));
  does.start(project.id, 'code', ' Fais un saut ');
  assert.deepEqual([opened, started], [[project.id], [{ projectId: project.id, role: 'code', prompt: 'Fais un saut', model: undefined, account: undefined, mode: undefined }]]);
  assert.throws(() => does.start(project.id, 'code', 'x', { model: 'constructor' }));

  // The workshop only takes the photos the phone has sent.
  const photo = '.bwo/references/photo-1a.jpg';
  does.make(project.id, 'icone', ' Un dragon ', { variants: 2, refs: [photo] });
  assert.deepEqual(made, [[project.id, { kind: 'icone', description: 'Un dragon', variants: 2, refs: [photo], model: undefined, account: undefined, mode: undefined }]]);
  for (const [kind, refs] of [['constructor', []], ['icone', ['C:/secret.txt']], ['icone', ['.bwo/references/../../x.jpg']]]) assert.throws(() => does.make(project.id, kind, 'x', { refs }));

  // Only the project's own assets can be seen and judged.
  for (const f of ['a', 'b']) { fs.mkdirSync(path.join(project.dir, 'art/icones'), { recursive: true }); fs.writeFileSync(path.join(project.dir, `art/icones/${f}.png`), f); }
  register(project, 'art/icones/a.png', { status: 'review', question: 'Bien ?', agentId: 'p1' }); register(project, 'art/icones/b.png', {});
  assert.deepEqual(does.init().projects[0].reviews.map((a) => a.path), ['art/icones/a.png']);
  assert.equal(does.picture(project.id, 'art/icones/a.png'), 'art/icones/a.png');
  for (const bad of ['art/icones/absent.png', '../x.png', 'default.project.json', '.bwo/assets.json']) { assert.throws(() => does.picture(project.id, bad)); assert.throws(() => does.verdict(project.id, bad, true)); }
  does.verdict(project.id, 'art/icones/a.png', 'oui', ' plus rouge ');
  assert.deepEqual(judged, [[project.id, ['art/icones/a.png'], true, 'plus rouge', {}]]);
});

test('phone: assets are read piece by piece, and nothing outside the project’s assets', async () => {
  const projects = new Projects(tmp(), tmp(), template), project = projects.create('Morceaux'), calls = [], put = (rel, data) => { fs.mkdirSync(path.dirname(path.join(project.dir, rel)), { recursive: true }); fs.writeFileSync(path.join(project.dir, rel), data); };
  const api = new Proxy({ hasChatgpt: () => false, game: async () => ({ linked: null }), saveSettings: (s) => Object.assign(projects.state.settings, s), savePresets: (l) => l, accounts: async () => [{ id: '', name: 'P', connected: true, org: 'secret' }] }, { get: (o, k) => o[k] ?? ((...a) => { calls.push([k, ...a]); return 0; }) });
  const does = phoneCommands({ version: '1', projects, agents: { list: () => [], holder: () => null, panes: new Map() }, open: (id) => calls.push(['open', id]), api, push: { key: 'k' }, picture: (_p, a) => a.path, thumb: (_p, a) => a.path }), { id } = project;
  const big = Buffer.alloc(2.5e6, 7); big[2e6] = 9;
  put('art/modeles/a.glb', big); put('src/shared/vfx/e.json', JSON.stringify({ emitters: [{ previewTexture: 'build/t.png' }] })); put('build/t.png', 't'); put('build/autre.png', 'x');
  const parts = []; for (let at = 0; at !== null;) { const p = does.piece(id, 'art/modeles/a.glb', at); assert.equal(p.size, big.length); parts.push(Buffer.from(p.data, 'base64')); at = p.next; }
  assert.equal(parts.length, 3); assert.ok(Buffer.concat(parts).equals(big));
  assert.equal(Buffer.from(does.piece(id, 'build/t.png', 0).data, 'base64').toString(), 't'); // an effect's own picture
  assert.deepEqual(does.piece(id, 'art/modeles/a.glb', 9e9).next, null);
  for (const bad of ['build/autre.png', '../x.glb', path.join(project.dir, '..', 'x.glb'), 'default.project.json', '.bwo/assets.json', '.env', undefined, { a: 1 }]) for (const f of ['piece', 'picture', 'thumb', 'verdict', 'deleteAsset', 'seenAsset', 'publishAsset', 'restoreRevision']) assert.throws(() => does[f](id, bad, 0), `${f} ${bad}`);
  put('art/modeles/lourd.glb', ''); fs.truncateSync(path.join(project.dir, 'art/modeles/lourd.glb'), 41e6);
  assert.throws(() => does.piece(id, 'art/modeles/lourd.glb', 0), /Trop lourd/);
  assert.throws(() => does.thumb(id, 'art/modeles/a.glb', 'absente'), /Révision/);

  calls.length = 0;
  does.verdictAll(id, ['art/modeles/a.glb'], 'reject', ' non ', { 'art/modeles/a.glb': 'vu', autre: 'x', __proto__: null }); does.verdict(id, 'art/modeles/a.glb', true, '', 'faux'); does.deleteAsset(id, 'art/modeles/a.glb');
  assert.deepEqual(calls.filter(([k]) => k !== 'open'), [['verdict', id, ['art/modeles/a.glb'], 'reject', 'non', { 'art/modeles/a.glb': 'vu' }], ['verdict', id, ['art/modeles/a.glb'], true, '', {}], ['deleteAsset', id, 'art/modeles/a.glb']]);
  assert.throws(() => does.verdictAll(id, 'art/modeles/a.glb', true)); assert.throws(() => does.verdictAll(id, [], true));
  await assert.rejects(does.linkPlace(id, 'C:/x.rbxl')); await does.linkPlace(id, null); await does.linkPlace(id, 'place:12');
  assert.throws(() => does.start(id, 'code', 'x', { mode: 'toString' })); assert.throws(() => does.settings({ account: 'inconnu' })); assert.throws(() => does.settings({ model: 'x' }));
  const changed = does.settings({ mode: 'plan', projectsDir: 'C:/' }); assert.equal(changed.mode, 'plan'); assert.notEqual(projects.state.settings.projectsDir, 'C:/');
  assert.deepEqual(does.savePresets([{ name: ' A ', counts: { code: 2, constructor: 1, vfx: 99 }, accounts: { code: 'inconnu' } }, {}]), [{ name: 'A', counts: { code: 2 }, accounts: {} }]);
  assert.equal(JSON.stringify(await does.accounts()).includes('secret'), false);
  for (const never of ['desktop', 'setDesktop', 'setPhone', 'signIn', 'eraseAccount', 'exportAsset', 'readText']) assert.equal(Object.hasOwn(does, never), false);
  const init = does.init(); assert.equal(init.api, 2); assert.doesNotMatch(JSON.stringify(init), /secret/); assert.deepEqual([init.projects[0].sync, init.projects[0].shared, init.spawn, init.agentApp], [false, false, true, true]);
});

test('usage limit: told apart from other errors, with its end; the task goes on without the tools’ output', async () => {
  const soon = (Math.floor(Date.now() / 1000) + 3600) * 1000, file = path.join(tmp(), 't.jsonl'), line = (type, content, more) => JSON.stringify({ type, message: { content }, ...more });
  const hit = line('assistant', [{ type: 'text', text: 'You\'ve hit your 5-hour limit' }], { isApiErrorMessage: true, apiError: 'usage_limit_reached', quotaLimits: { resetsAt: soon / 1000 } });
  const talk = [line('user', 'Fais un coffre'), line('user', '<command-name>/clear</command-name>'), line('assistant', [{ type: 'text', text: 'Je commence' }, { type: 'tool_use', input: 'SECRET' }]), line('user', [{ type: 'tool_result', content: 'SECRET' }]), line('assistant', [{ type: 'text', text: 'ailleurs' }], { isSidechain: true })];
  fs.writeFileSync(file, [...talk, hit, '{ coupé'].join('\n'));
  assert.deepEqual(await limitOf({ error: 'rate_limit', transcript_path: file }), { until: soon });
  assert.equal(await limitOf({ error: 'server_error', transcript_path: file }), null);
  fs.writeFileSync(file, [hit, ...talk].join('\n')); // an older limit, now over
  assert.equal(await limitOf({ error: 'rate_limit', transcript_path: file, last_assistant_message: 'API Error: Rate limit reached' }), null);
  assert.deepEqual(await limitOf({ error: 'rate_limit', last_assistant_message: 'You\'ve hit your weekly limit · resets Dec 15' }), { until: null });
  const text = takeOver(file, ['et en bois']);
  for (const kept of ['Utilisateur : Fais un coffre', 'Agent : Je commence', 'et en bois']) assert.ok(text.includes(kept), kept);
  for (const left of ['SECRET', 'clear', 'ailleurs', 'hit your']) assert.ok(!text.includes(left), left);
  fs.writeFileSync(file, [line('user', 'Le but'), line('assistant', 'x'.repeat(50000)), line('user', 'La fin')].join('\n'));
  const long = takeOver(file);
  assert.ok(long.length < 10500 && long.includes('Le but') && long.includes('La fin'));
  assert.match(backAt(new Date(2026, 11, 26, 9, 5).getTime(), new Date(2026, 11, 25)), /samedi 26 décembre à 09:05$/);
});

test('every release tells what it changes', () => {
  const { version } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../package.json'), 'utf8'));
  assert.ok(NEWS.some((n) => n.version === version && n.items.length), `src/ui/news.js ne dit rien de la version ${version}`);
});

test('phone: a terminal is lent at the phone’s size, drawn as it is, then given back', async (t) => {
  const { Agents } = await import('../src/main/agents.js');
  const projects = new Projects(tmp(), tmp(), template), project = projects.create('Ecran'), events = [];
  const agents = new Agents(projects, tmp(), (type, p) => events.push([type, p]), () => {});
  t.after(() => agents.stopAll());
  const { id } = agents.start({ projectId: project.id, type: 'terminal', command: 'Write-Output bonjour' }), pane = agents.panes.get(id);
  for (let i = 0; i < 100 && !(await agents.screen(id)).includes('bonjour'); i++) await new Promise((r) => { setTimeout(r, 100); });
  assert.match(await agents.screen(id), /bonjour/);
  agents.lend(id, { cols: 50, rows: 20 });
  agents.resize(id, 120, 40); // the window's size waits
  assert.deepEqual([pane.pty.cols, pane.screen.cols, agents.list(project.id)[0].lent], [50, 50, { cols: 50, rows: 20 }]);
  agents.lend(id, null);
  agents.resize(id, 120, 40);
  assert.deepEqual([pane.pty.cols, pane.screen.rows, agents.list(project.id)[0].lent], [120, 40, undefined]);
});
