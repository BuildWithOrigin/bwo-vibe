import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

// A pretend Studio server, which answers with what is in studio.json; mcp.bat on Windows, a cmd.exe of ours elsewhere.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bwo-studio-')), state = path.join(root, 'studio.json'), fake = path.join(root, 'faux.mjs');
fs.writeFileSync(fake, `import fs from 'node:fs'; import readline from 'node:readline';
const mine = fs.readFileSync(${JSON.stringify(state)}, 'utf8'); fs.appendFileSync(${JSON.stringify(path.join(root, 'starts'))}, 'x');
readline.createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l), s = JSON.parse(mine); if (m.id === undefined || (s.mute && m.method !== 'initialize')) return;
  console.log(JSON.stringify({ id: m.id, result: m.method === 'initialize' ? {} : { content: [{ type: 'text', text: JSON.stringify({ studios: s.studios }) }] } })); });`);
fs.mkdirSync(path.join(root, 'Roblox'));
fs.writeFileSync(path.join(root, 'Roblox', 'mcp.bat'), `@"${process.execPath}" "${fake}"\r\n`);
if (process.platform !== 'win32') { fs.writeFileSync(path.join(root, 'cmd.exe'), `#!/bin/sh\nexec "${process.execPath}" "${fake}"\n`, { mode: 0o755 }); process.env.PATH = `${root}:${process.env.PATH}`; }
process.env.LOCALAPPDATA = root;
const { studio, listStudios, reconnect, studioFor, findStudio } = await import('../src/main/studio.js');
const { Sync } = await import('../src/main/sync.js');
const now = (s) => fs.writeFileSync(state, JSON.stringify(s)), starts = () => fs.readFileSync(path.join(root, 'starts'), 'utf8').length;
const game = (more) => ({ id: 'p', name: 'Jeu', dir: root, ...more });

test('reconnecting starts Studio’s server again and never throws', async (t) => {
  t.after(() => studio.stop());
  now({ studios: [] });
  assert.deepEqual(await listStudios(), []);
  now({ studios: [{ id: 's1', name: 'Jeu.rbxl' }] }); // the server started before still sees nothing
  assert.deepEqual(await listStudios(), []); assert.equal(starts(), 1);
  const p = game();
  await reconnect(p, { patience: 3000, wait: 50 });
  assert.equal((await findStudio(p)).id, 's1'); assert.equal(starts(), 2);
  // Stuck in the middle of a question: whoever waits is told at once, and the next one gets an answer.
  now({ mute: true }); studio.stop();
  const stuck = listStudios();
  await new Promise((r) => { setTimeout(r, 300); });
  now({ studios: [{ id: 's1', name: 'Mon monde', placeId: 9, universeId: 8 }] });
  await reconnect(p, { patience: 3000, wait: 50 });
  assert.deepEqual(await stuck, []);
  assert.deepEqual([p.place, p.online], ['place:9', { placeId: 9, universeId: 8 }]); // published under another name: the same window
  now({ studios: [] });
  await reconnect(p, { patience: 100, wait: 20 });
  const other = game({ id: 'q', name: 'Autre' });
  await reconnect(other, { patience: 100, wait: 20 }); assert.equal(other.place, undefined);
});

test('a place linked as a file, then published, stays linked', async () => {
  const p = game({ place: 'nom:Mon Jeu.rbxl' }), online = { id: '1', name: 'Mon-Jeu', placeId: 5, universeId: 6 };
  assert.equal(studioFor(p, [online, { id: '2', name: 'Autre', placeId: 7 }]).id, '1');
  assert.equal(studioFor(p, [{ id: '2', name: 'Autre', placeId: 7 }]), null);
  await findStudio(p, [online]);
  assert.equal(p.place, 'place:5');
  assert.equal(studioFor(game({ place: 'place:9' }), [online]), null);
});

test('sync: a fallen watch is set again, a taken port is told and tried again', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwo-sync-')), real = fs.watch, watchers = [];
  fs.writeFileSync(path.join(dir, 'default.project.json'), JSON.stringify({ name: 'Jeu', tree: { $className: 'DataModel' } }));
  fs.watch = (...a) => { const w = real(...a); if (a[1]?.recursive && a[0] === dir) watchers.push(w); return w; }; // Linux watches each folder in turn
  const busy = http.createServer(); await new Promise((r) => { busy.listen(0, '127.0.0.1', r); });
  const sync = new Sync({ port: busy.address().port, plugins: path.join(dir, 'plugins'), remember: () => {}, changed: () => {} }), p = game({ dir });
  t.after(() => { fs.watch = real; sync.close(); busy.close(); });
  await assert.rejects(sync.start(p), /déjà pris/);
  assert.equal(sync.status('p').state, 'off');
  await new Promise((r) => { busy.close(r); });
  await sync.start(p); await sync.start(p); assert.equal(watchers.length, 1);
  watchers[0].emit('error', new Error('dossier parti'));
  assert.equal(sync.status('p').state, 'on');
  await new Promise((r) => { setTimeout(r, 3300); });
  assert.equal(watchers.length, 2);
  await sync.restart(p);
  assert.deepEqual([sync.status('p').state, watchers.length], ['on', 3]);
});

test('a connection that failed does not take the next one down, and an agent’s reconnection cuts nothing', async (t) => {
  t.after(() => studio.stop());
  now({ studios: [{ id: 's1', name: 'Jeu.rbxl' }] }); studio.stop();
  const first = studio.call('get_console_output').catch((e) => e.message);
  studio.stop();
  const second = studio.call('get_console_output', {}, 5000); // started before the first one's failure is known
  assert.match(await first, /perdue/); await second;
  assert.equal(studio.busy, false);
  now({ mute: true }); studio.stop(); const sending = studio.call('upload_image', {}, 5000).then(() => 'fini', (e) => e.message);
  await new Promise((r) => { setTimeout(r, 300); });
  assert.equal(studio.busy, true);
  await assert.rejects(reconnect(game(), { gentle: true, patience: 50, wait: 20 }), /en cours dans Studio/);
  now({ studios: [] });
  await reconnect(game(), { patience: 50, wait: 20 }); assert.match(await sending, /perdue/); // the user may
});
