import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { register, listAssets, entryOf, waiting, judge, forgetAsset, settle, locate, restoreRevision, isAccepted, kindOf } from '../src/main/assets.js';

const project = (...names) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bwo-')));
  fs.mkdirSync(path.join(dir, 'art/images'), { recursive: true });
  for (const n of names) fs.writeFileSync(path.join(dir, `art/images/${n}.png`), n);
  return { dir };
};
const at = (n) => `art/images/${n}.png`, erase = (p, n) => fs.rmSync(path.join(p.dir, at(n)));
const ask = (p, requestId, ...names) => { for (const n of names) register(p, at(n), { status: 'review', requestId, agentId: 'g', agent: 'Graphiste', remark: '' }); };

test('verdicts: accepted, to redo, refused or deleted, the agent hears once, when all is judged', () => {
  const p = project('a', 'b', 'c', 'd');
  ask(p, 'r', 'a', 'b', 'c', 'd');
  assert.deepEqual(judge(p, [at('a')], true), { pending: 3, replies: [] });
  assert.deepEqual(judge(p, [at('b')], 'reject', 'non'), { pending: 2, replies: [] });
  assert.equal(entryOf(p, at('b')).status, 'rejected');
  erase(p, 'c');
  assert.deepEqual(forgetAsset(p, at('c')), { pending: 1, replies: [] });
  assert.ok(!listAssets(p).some((a) => a.path.includes('c.png')) && !waiting(p).some((a) => a.path.includes('c.png')));
  const { pending, replies: [{ agentId, text }] } = judge(p, [at('d')], false, 'plus rouge');
  assert.deepEqual([pending, agentId], [0, 'g']);
  for (const line of [/a\.png : ACCEPTÉ/, /b\.png : REFUSÉ .*— non/, /c\.png : SUPPRIMÉ/, /d\.png : À REFAIRE — plus rouge/]) assert.match(text, line);
  assert.doesNotMatch(fs.readFileSync(path.join(p.dir, '.bwo/assets.json'), 'utf8'), /c\.png|untold/); // nothing is left of the deleted one
  assert.deepEqual(settle(p, () => true, 0), { replies: [], later: false });
  // Deleted last, or long after the answer.
  ask(p, 'r2', 'a'); erase(p, 'a');
  assert.match(forgetAsset(p, at('a')).replies[0].text, /SUPPRIMÉ/);
  erase(p, 'b');
  assert.deepEqual(forgetAsset(p, at('b')), { pending: 0, replies: [] });
});

test('verdicts: outside a request, only what the agent must know is said', () => {
  const p = project('a');
  register(p, at('a'), { agentId: 'g' });
  assert.deepEqual(judge(p, [at('a')], true).replies, []);
  assert.match(judge(p, [at('a')], 'reject').replies[0].text, /REFUSÉ/);
});

test('verdicts: a file that vanishes never blocks a request', () => {
  const p = project('a', 'b', 'c', 'd');
  ask(p, 'r', 'a', 'b');
  judge(p, [at('a')], true); erase(p, 'b');
  assert.deepEqual(settle(p, () => false, 60000), { replies: [], later: true }); // perhaps being written again
  assert.match(settle(p, () => false, 0).replies[0].text, /a\.png : ACCEPTÉ\n- .*b\.png : INTROUVABLE/);
  // Judged or deleted from a list that is out of date.
  ask(p, 'r2', 'c', 'd'); erase(p, 'c');
  assert.equal(judge(p, [at('c'), at('d')], true).pending, 0);
  assert.equal(locate(p, at('c')).gone, true);
  assert.throws(() => locate(p, at('jamais'))); assert.throws(() => locate(p, '../x.png'));
  // Shown again in another request: the answer already given is not lost.
  const q = project('a', 'b');
  ask(q, 'r', 'a', 'b'); judge(q, [at('a')], true); ask(q, 'r2', 'b');
  assert.match(settle(q, () => false, 0).replies[0].text, /a\.png : ACCEPTÉ$/);
  assert.equal(waiting(q).length, 1);
});

test('a creation improved or restored while it is judged still waits, for the agent that asked', () => {
  const p = project('a');
  ask(p, 'r', 'a');
  fs.writeFileSync(path.join(p.dir, at('a')), 'mieux');
  register(p, at('a'), { agentId: 'autre', agent: 'Autre' });
  assert.deepEqual([entryOf(p, at('a')).status, entryOf(p, at('a')).agentId], ['review', 'g']);
  restoreRevision(p, at('a'), entryOf(p, at('a')).revisions[1].id);
  assert.equal(entryOf(p, at('a')).status, 'review');
  // Who judged is kept, until it is shown again.
  judge(p, [at('a')], true, '', { id: 'x', name: 'X' });
  assert.deepEqual([entryOf(p, at('a')).by.id, isAccepted(p, at('a'))], ['x', true]);
  judge(p, [at('a')], true); assert.equal(entryOf(p, at('a')).by, 'user');
  ask(p, 'r2', 'a'); assert.equal(entryOf(p, at('a')).by, undefined);
  assert.equal(kindOf('art/animaux/ours.glb'), 'modele');
});
