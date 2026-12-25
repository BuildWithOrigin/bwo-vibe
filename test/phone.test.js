import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Projects } from '../src/main/projects.js';
import { Link, SECRET, newSecret, roomOf } from '../src/phone/link.js';
import { phoneCommands } from '../src/main/phone.js';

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
  const does = phoneCommands({ version: '1', projects, agents, open: (id) => opened.push(id), startAgent: (o) => started.push(o), resumeAgent() {} });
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
  assert.deepEqual([opened, started], [[project.id], [{ projectId: project.id, role: 'code', prompt: 'Fais un saut' }]]);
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
