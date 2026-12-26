import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { readTree } from '../src/main/tree.js';

process.env.LOCALAPPDATA = os.tmpdir(); // no Studio here: the real one stays out of the tests
const { Sync } = await import('../src/main/sync.js');

const project = (files) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwo-sync-'));
  for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), typeof text === 'object' && !Buffer.isBuffer(text) ? JSON.stringify(text) : text); }
  return dir;
};
const at = (node, ...names) => names.reduce((n, name) => n.children.find((c) => c.name === name), node);
const TREE = { $className: 'DataModel', ServerScriptService: { Serveur: { $path: 'src/server' } }, ReplicatedStorage: { Commun: { $path: 'src/shared' }, Boite: { $path: 'src/boite.rbxm', Dedans: { $path: 'src/seul.luau' } } }, Lighting: { $properties: { ClockTime: 3 } } };

test('the files become the same instances as with Rojo', () => {
  const dir = project({
    'default.project.json': { name: 'Jeu', tree: TREE },
    'src/server/init.server.luau': 'print(1)\r\n', 'src/server/Boutique.luau': 'return {}', 'src/server/Boutique.meta.json': { properties: { Archivable: false } }, 'src/server/lent.client.lua': '',
    'src/shared/vfx/eclat.json': { nom: 'É"\u0001\\u0041', liste: [1, null, true] }, 'src/shared/Point.model.json': { ClassName: 'Folder', Children: [{ Name: 'Départ', ClassName: 'Part' }] },
    'src/shared/note.txt': 'salut', 'src/shared/textes.csv': 'a', 'src/shared/LISEZ.md': '#', 'src/boite.rbxm': Buffer.from([1, 2]), 'src/seul.luau': '-- x',
  });
  const { tree, models, skipped } = readTree(dir);
  const server = at(tree, 'ServerScriptService', 'Serveur');
  assert.equal(server.className, 'Script'); assert.equal(server.properties.Source, 'print(1)\n');
  assert.deepEqual(server.children.map((c) => [c.name, c.className]), [['Boutique', 'ModuleScript'], ['lent', 'LocalScript']]);
  assert.equal(at(server, 'Boutique').properties.Archivable, false);
  assert.equal(at(tree, 'ReplicatedStorage', 'Commun', 'vfx', 'eclat').properties.Source, 'return {["nom"] = "É\\"\\u{0001}\\\\u0041", ["liste"] = {1, nil, true}}');
  assert.equal(at(tree, 'ReplicatedStorage', 'Commun', 'Point', 'Départ').className, 'Part');
  assert.deepEqual(skipped, ['src/shared/textes.csv']);
  const box = at(tree, 'ReplicatedStorage', 'Boite');
  assert.equal(models.get(box.model), path.join(dir, 'src', 'boite.rbxm')); assert.equal(at(box, 'Dedans').className, 'ModuleScript');
  // Only a folder of the project may lose what the files do not have; never a service.
  assert.equal(at(tree, 'ServerScriptService').keep, true); assert.ok(!server.keep); assert.equal(at(tree, 'Lighting').properties.ClockTime, 3);
  fs.rmSync(path.join(dir, 'src/shared'), { recursive: true });
  assert.throws(() => readTree(dir), /src\/shared/);
});

test('a Studio window gets its project, then each change, and nothing is erased without a yes', async () => {
  const dir = project({ 'default.project.json': { name: 'Mon Jeu', tree: { $className: 'DataModel', ServerScriptService: { Serveur: { $path: 'src' } } } }, 'src/A.luau': 'return 1' });
  const plugins = fs.mkdtempSync(path.join(os.tmpdir(), 'bwo-plugins-')), p = { id: 'p1', name: 'Mon Jeu', dir };
  const sync = new Sync({ port: 0, hold: 300, plugins, remember: (_id, patch) => Object.assign(p, patch), changed: () => {} });
  await sync.start(p);
  const post = (body, headers = {}) => new Promise((resolve, reject) => {
    const req = http.request({ port: sync.port, host: '127.0.0.1', method: 'POST', path: '/sync', headers: { host: `localhost:${sync.port}`, ...headers } }, async (res) => { let t = ''; for await (const c of res) t += c; resolve({ code: res.statusCode, ...JSON.parse(t) }); });
    req.on('error', reject); req.end(JSON.stringify({ window: 'w', placeId: 0, name: 'Mon-Jeu.rbxl', ...body }));
  });
  try {
    assert.ok(fs.existsSync(path.join(plugins, 'BWO-Vibe.lua')));
    assert.equal((await post({}, { origin: 'https://exemple.fr' })).code, 403); assert.equal((await post({}, { host: 'exemple.fr' })).code, 403);
    assert.equal((await post({ name: 'Autre' })).tree, undefined);
    const first = await post({});
    assert.deepEqual([first.agreed, first.known], [false, false]); assert.equal(at(first.tree, 'ServerScriptService', 'Serveur', 'A').properties.Source, 'return 1');
    const ask = { count: 1, names: ['ServerScriptService.Serveur.Vieux'] };
    assert.equal((await post({ project: 'p1', ask })).tree, undefined); // still waiting for the user
    assert.deepEqual(sync.status('p1').places[0].ask, ask);
    const answer = post({ project: 'p1', ask }); setTimeout(() => sync.accept('p1'), 50);
    assert.equal((await answer).agreed, true);
    const seen = first.tree.hash;
    sync.hold = 5000;
    const news = post({ project: 'p1', seen }); setTimeout(() => fs.writeFileSync(path.join(dir, 'src/A.luau'), 'return 2'), 50);
    const { tree } = await news;
    // Opened again, its scripts are updated without a question; only what the files do not have is asked about.
    const again = await post({ window: 'w2' }); assert.deepEqual([again.agreed, again.known], [false, true]);
    assert.equal(at(tree, 'ServerScriptService', 'Serveur', 'A').properties.Source, 'return 2');
    // A project that cannot be read whole changes nothing in Studio.
    sync.hold = 600;
    const quiet = post({ project: 'p1', seen: tree.hash }); fs.writeFileSync(path.join(dir, 'default.project.json'), '{');
    assert.equal((await quiet).tree, undefined); assert.match(sync.status('p1').error, /illisible/);
  } finally { sync.close(); }
});
