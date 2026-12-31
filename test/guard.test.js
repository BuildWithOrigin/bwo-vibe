import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { reachesKeys } from '../src/main/guard.js';
import { readJson, writeJson, onDamaged } from '../src/main/store.js';
import { register, entryOf, judge, waiting, listAssets, patch, forgetAsset, settle, reassign, isAccepted } from '../src/main/assets.js';

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bwo-')));

test('the files that hold the app’s keys are out of the agents’ reach, however they are named', () => {
  const root = tmp(), home = path.join(root, 'AppData', 'Roaming', 'BWO Vibe'), runDir = path.join(home, 'agents'), dir = path.join(root, 'Documents', 'BWO Vibe', 'Mon-Jeu'), own = [path.join(runDir, 'moi.md')];
  for (const d of [runDir, dir, path.join(home, 'claude-desktop')]) fs.mkdirSync(d, { recursive: true });
  const reaches = (tool, input) => reachesKeys(tool, input, { runDir, own, dir }), sh = (command) => reaches('Bash', { command });
  for (const command of [
    `cat "${home}/claude-desktop/acces.json"`, 'type %APPDATA%\\BWO Vibe\\claude-desktop\\acces.json', 'Get-Content "$env:APPDATA\\BWO Vibe\\etat.json"', 'gc ${env:AppData}\\bwo vibe\\AGENTS\\x.mcp.json',
    'cat ~/AppData/Roaming/BWO\\ Vibe/agents/*', 'dir "C:\\Users\\Moi\\AppData\\Roaming\\BWO Vibe"', 'cd "$env:APPDATA"; cd "BWO Vibe\\claude-desktop"; type acces.json', 'Join-Path $env:APPDATA "BWO Vibe"', 'cat $APPDATA/BWOVIB~1/etat.json', 'cat $APPDATA/BWO*/etat.json',
    'cat /c/Users/Moi/AppData/Roaming/"BWO Vibe"/agents/x', `cat "${home}/comptes/../agents/x"`, 'cat 01234567-89ab-cdef-0123-456789abcdef.mcp.json', `cat ../../../AppData/Roaming/./BWO^ Vibe//etat.json`.replace('^ ', ' '),
  ]) assert.equal(sh(command), true, command);
  assert.equal(reaches('shell', { command: ['bash', '-lc', `cat '${runDir}/x.settings.json'`] }), true);
  assert.equal(reaches('Read', { file_path: path.join(runDir, 'x.mcp.json') }), true);
  assert.equal(reaches('Read', { file_path: '../../../AppData/Roaming/BWO Vibe/etat.json' }), true);
  fs.symlinkSync(home, path.join(dir, 'lien'), 'junction'); assert.equal(reaches('Read', { file_path: 'lien/etat.json' }), true);
  assert.equal(reaches('Grep', { pattern: 'token', path: path.join(root, 'AppData') }), true);
  // The project's own life goes on, though it sits in a folder of the same name.
  for (const command of ['npm test', `cat "${dir}/src/agents/init.luau"`, 'ls src/agents', `ls "${path.dirname(dir)}"`, 'echo "BWO Vibe"', 'cat %APPDATA%\\npm\\x', `cat "${home}/comptes/abc/projects/memoire.md"`]) assert.equal(sh(command), false, command);
  assert.equal(reaches('Read', { file_path: own[0] }), false); assert.equal(reaches('Read', { file_path: 'src/agents/a.luau' }), false); assert.equal(reaches('Grep', { pattern: 'x', path: dir }), false); assert.equal(reaches('Grep', { pattern: 'x' }), false);
  assert.equal(reaches('mcp__bwo__write_note', { text: '%APPDATA%\\BWO Vibe' }), false); assert.equal(reaches('Bash', undefined), false);
});

/** fs[name] fails `times` times for this file. */
function failing(t, name, file, code, times) {
  const was = fs[name]; let n = 0;
  fs[name] = (p, ...a) => { if (String(p).startsWith(file) && n++ < times) throw Object.assign(new Error(code), { code }); return was(p, ...a); };
  t.after(() => { fs[name] = was; });
  return () => { fs[name] = was; };
}

test('a file held by another program is never taken for an empty one', (t) => {
  const dir = tmp(), file = path.join(dir, 'x.json');
  assert.deepEqual(readJson(file, {}), {});
  let free = failing(t, 'renameSync', `${file}.tmp`, 'EPERM', 2); writeJson(file, { a: 1 }); free();
  free = failing(t, 'readFileSync', file, 'EBUSY', 2); assert.deepEqual(readJson(file, {}), { a: 1 }); free();
  free = failing(t, 'readFileSync', file, 'EBUSY', 99); assert.throws(() => readJson(file, {}), /Impossible de lire .*EBUSY/); free();
  assert.deepEqual(readJson(file, {}), { a: 1 });
  // Damaged: a copy is kept, and the user told.
  const told = []; onDamaged((...a) => told.push(a)); t.after(() => onDamaged(() => {}));
  for (const bad of ['{"a":', '', 'null', '[]']) { fs.writeFileSync(file, bad); assert.deepEqual(readJson(file, {}), {}); assert.equal(fs.readFileSync(told.at(-1)[1], 'utf8'), bad); }
  // The records of a project: no verdict lost, and what only looks does not fail.
  const project = { dir }, reg = path.join(dir, '.bwo', 'assets.json');
  for (const n of ['a', 'b']) { fs.writeFileSync(path.join(dir, `${n}.png`), n); register(project, `${n}.png`, { status: 'review' }); }
  free = failing(t, 'readFileSync', reg, 'EACCES', 99); assert.throws(() => patch(project, 'a.png', { fresh: false })); assert.deepEqual(waiting(project), []); free();
  assert.equal(waiting(project).length, 2);
});

test('the user only judges what is on screen', () => {
  const project = { dir: tmp() }, put = (n, text) => fs.writeFileSync(path.join(project.dir, `${n}.png`), text), seen = () => Object.fromEntries(waiting(project).map((a) => [a.path, a.current]));
  for (const n of ['a', 'b']) { put(n, n); register(project, `${n}.png`, { status: 'review', agentId: 'g', requestId: 'r' }); }
  const before = seen();
  put('b', 'PAS VU'); // without a word to the app
  assert.throws(() => judge(project, ['a.png', 'b.png'], true, '', 'user', before), /vient de changer/);
  assert.deepEqual(waiting(project).map((a) => a.path), ['a.png', 'b.png']); // none judged
  const now = seen(); assert.notEqual(now['b.png'], before['b.png']); assert.equal(now['a.png'], before['a.png']);
  assert.equal(listAssets(project).find((a) => a.path === 'b.png').current, now['b.png']);
  assert.equal(judge(project, ['a.png', 'b.png'], true, '', 'user', now).pending, 0); assert.ok(isAccepted(project, 'b.png'));
  put('b', 'ENCORE'); assert.equal(isAccepted(project, 'b.png'), false); assert.notEqual(listAssets(project).find((a) => a.path === 'b.png').current, now['b.png']);
  // A file the app has no record of, and an interface that does not tell what it shows.
  put('c', 'c'); const c = listAssets(project).find((a) => a.path === 'c.png').current; put('c', 'plus long');
  assert.throws(() => judge(project, ['c.png'], true, '', 'user', { 'c.png': c }), /vient de changer/);
  judge(project, ['c.png'], true, '', 'user', { 'c.png': listAssets(project).find((a) => a.path === 'c.png').current }); judge(project, ['c.png'], true);
  assert.equal(listAssets(project)[0].seal, undefined);
});

test('an answer passes for the user’s only when it is theirs alone', () => {
  const project = { dir: tmp() }, A = { id: 'x', name: 'X' };
  const ask = (...names) => names.forEach((n) => { fs.writeFileSync(path.join(project.dir, `${n}.png`), n); register(project, `${n}.png`, { status: 'review', agentId: 'g', requestId: 'r' }); });
  ask('a', 'b'); judge(project, ['a.png'], true); assert.match(judge(project, ['b.png'], false, '', A).replies[0].text, /^Message de BWO Vibe : réponse de l’utilisateur et de l’agent « X »/);
  ask('a'); assert.match(judge(project, ['a.png'], true).replies[0].text, /^Réponse de l'utilisateur/);
  ask('a'); fs.rmSync(path.join(project.dir, 'a.png')); fs.rmSync(path.join(project.dir, 'b.png')); assert.match(settle(project, () => true, 0).replies[0].text, /^Message de BWO Vibe : ta demande d’avis est close, sans réponse/);
  ask('c'); fs.rmSync(path.join(project.dir, 'c.png')); assert.match(forgetAsset(project, 'c.png', A).replies[0].text, /^Message de BWO Vibe : réponse de l’agent « X »/);
  ask('d'); reassign(project, 'g', { id: 'h', name: 'H' }); assert.deepEqual([entryOf(project, 'd.png').agentId, entryOf(project, 'd.png').authors], ['h', ['g', 'h']]);
});
