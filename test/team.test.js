import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Projects } from '../src/main/projects.js';
import { Teams } from '../src/main/team.js';
import { Guest } from '../src/main/room.js';
import { merge, writeNote } from '../src/main/notes.js';
import { Profile } from '../src/main/profile.js';
import { fakeAccounts } from './fake-accounts.js';

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bwo-')));
const template = path.join(import.meta.dirname, '../template');

test('notes: two versions come together line by line, and nobody’s words are lost', () => {
  assert.equal(merge('a\nb\nc', 'A\nb\nc', 'a\nb\nC'), 'A\nb\nC');
  assert.equal(merge('a\nb', 'a\nb\nmoi', 'a\nb\ntoi'), 'a\nb\nmoi\ntoi');
  assert.equal(merge('a\nb\nc', 'a\nc', 'a\nb\nc\nd'), 'a\nc\nd'); // a removed line stays removed
  assert.equal(merge('a\nb\nc', 'a\nc', 'a\nB\nc'), 'a\nB\nc'); // unless the other has just changed it
  assert.equal(merge('a\r\nb', 'a\nb', 'a\r\nb\r\nc'), 'a\nb\nc');
  assert.equal(merge('a\nb', 'a\n\nb', 'a\nb'), 'a\n\nb');
  assert.equal(merge(undefined, '# Idée\nmoi', '# Idée\ntoi'), '# Idée\nmoi\ntoi'); // never seen together: common lines once
  assert.equal(merge(undefined, '', 'toi'), 'toi');
  const long = Array.from({ length: 6000 }, (_, i) => `l${i}`).join('\n');
  assert.equal(merge(long, `${long}\nfin`, `début\n${long}`), `début\n${long}\nfin`);
});

/** relay/worker.js, in memory. */
function fakeRelay(t) {
  const rooms = new Map(), real = globalThis.WebSocket;
  class Socket {
    static OPEN = 1; readyState = 0;
    constructor(url) {
      const u = new URL(url), pc = u.searchParams.get('side') === 'pc', key = u.pathname;
      const room = rooms.get(key) ?? rooms.set(key, { friends: new Map(), last: 0 }).get(key);
      Object.assign(this, { room, pc });
      setTimeout(() => {
        if (this.readyState) return;
        this.readyState = 1;
        if (pc) room.pc = this;
        else if (room.pc) { this.id = ++room.last; room.friends.set(this.id, this); room.pc.get(JSON.stringify({ open: this.id })); }
        this.onopen?.({});
        if (!room.pc) this.end(4404);
      });
    }
    get(data) { setTimeout(() => { if (this.readyState === 1) this.onmessage?.({ data }); }); }
    send(data) {
      if (data === 'ping') return this.get('pong');
      if (typeof data === 'string') return this.room.friends.get(JSON.parse(data).close)?.end(4404);
      if (this.pc) return this.room.friends.get(new DataView(data.buffer).getUint32(0))?.get(data.slice(4).buffer);
      const frame = new Uint8Array(4 + data.length);
      new DataView(frame.buffer).setUint32(0, this.id); frame.set(data, 4);
      this.room.pc?.get(frame.buffer);
    }
    close() { this.end(1000); }
    end(code) {
      if (this.readyState === 3) return;
      this.readyState = 3;
      if (this.pc && this.room.pc === this) { this.room.pc = null; for (const f of this.room.friends.values()) f.end(4404); }
      if (this.id) { this.room.friends.delete(this.id); this.room.pc?.get(JSON.stringify({ close: this.id })); }
      setTimeout(() => this.onclose?.({ code }));
    }
  }
  globalThis.WebSocket = Socket;
  t.after(() => { globalThis.WebSocket = real; });
}
const until = async (what, test) => { for (let i = 0; i < 400; i++) { if (test()) return; await new Promise((r) => { setTimeout(r, 10); }); } assert.fail(`jamais arrivé : ${what}`); };

test('team: notes follow each other through cuts and collisions; a friend sees the agents and nothing more', async (t) => {
  fakeRelay(t);
  const server = fakeAccounts(t);
  const pc = async (who, game, panes = []) => {
    const projects = new Projects(tmp(), tmp(), template), project = projects.create(game), said = [];
    // Signs in through the browser, as Electron would open it.
    const browse = async (url) => { const { searchParams } = new URL((await fetch(url, { redirect: 'manual' })).headers.get('location')); await profile.finish((await fetch(`${server.url}/compte/retour?code=${who}&state=${searchParams.get('state')}`)).headers.get('location').split('/').pop()); };
    const profile = new Profile({ relay: server.url, projects, browse, port: () => 5000, safe: { seal: (x) => `scellé ${x}`, open: (x) => x.slice(7) }, changed: () => teams.sync() });
    t.after(() => profile.stop());
    const added = [], teams = new Teams({ add: (_id, f, kind, from) => { added.push([path.basename(f), kind, from, fs.readFileSync(f)]); return 'ok'; }, profile, relay: 'http://relais', projects, agents: { list: () => panes }, emit: (type, p) => { if (type === 'toast') said.push(p.text); teams.forward(type, p); } });
    t.after(() => teams.stop());
    const file = (n) => path.join(project.dir, 'notes', n);
    await profile.connect(); teams.open(project.id);
    return { profile, added, share: (what, n, on = true) => teams.choose(project.id, what, n, on), id: project.id, project, projects, teams, said, status: () => teams.status(project.id), read: (n) => (fs.existsSync(file(n)) ? fs.readFileSync(file(n), 'utf8') : undefined),
      write: (n, text) => { fs.writeFileSync(file(n), text); teams.forward('files', { projectId: project.id }); } };
  };
  const agent = { type: 'claude', name: 'Codeur', state: 'working', mission: 'Coffre', activity: 'Lit x', sessionId: 'SECRET' };
  const [a, b, c, d] = await Promise.all([pc('ana', 'Jeu A', [agent, { type: 'terminal', name: 'Terminal' }]), pc('bob', 'Jeu B'), pc('zoe', 'Jeu C'), pc('max', 'Jeu D')]);
  a.write('prix.md', 'bois 50\nfer 400'); a.write('CLAUDE.md', 'règles de a'); b.write('b.md', 'de b'); b.write('AGENTS.override.md', 'piège');

  a.project.team = { owner: true, secret: 'x'.repeat(43), notes: { 'ancien.md': true } }; // a team of 0.9.0: closed, its choices kept
  assert.deepEqual([a.status().shared, a.status().before], [false, true]);
  await a.teams.share(a.id);
  const team = a.project.team.id;
  assert.deepEqual(a.project.team.notes, { 'ancien.md': true });
  await assert.rejects(b.teams.join(b.id, team)); // not invited
  for (const x of ['bob', 'zoe', 'max']) await a.teams.invite(a.id, x);
  for (const x of [b, c, d]) { await x.profile.refresh(0); assert.deepEqual(x.status().invitations.map((i) => [i.id, i.name, i.from]), [[team, 'Jeu A', 'Ana']]); }
  await b.teams.join(b.id, team); await c.teams.join(c.id, team);
  await assert.rejects(b.teams.invite(b.id, 'max'));
  const { secret } = a.profile.team(team);
  assert.throws(() => a.share('notes', 'CLAUDE.md'));
  a.write('privé.md', 'à moi'); a.write('même.md', 'secret de a'); b.write('même.md', 'texte de b');
  a.share('notes', 'prix.md'); a.share('notes', 'idee.md'); b.share('notes', 'b.md'); b.share('notes', 'même.md');
  await until('les notes de chacun', () => b.read('prix.md') === 'bois 50\nfer 400' && a.read('b.md') === 'de b' && c.read('b.md') === 'de b');
  assert.deepEqual([b.read('idee.md'), b.read('CLAUDE.md'), a.read('AGENTS.override.md'), b.read('privé.md')], [a.read('idee.md'), undefined, undefined, undefined]);
  // Two notes of the same name stay apart until both are shared.
  await until('le même nom', () => a.said.some((s) => s.includes('même')) && b.said.some((s) => s.includes('même')));
  assert.deepEqual([a.read('même.md'), b.read('même.md')], ['secret de a', 'texte de b']);
  a.share('notes', 'même.md');
  await until('les deux réunies', () => [a, b, c].every((x) => /secret de a/.test(x.read('même.md')) && /texte de b/.test(x.read('même.md'))));
  // No longer followed by one: the others go on without them.
  c.share('notes', 'même.md', false); a.write('même.md', 'suite');
  await until('la suite', () => b.read('même.md') === 'suite');
  assert.notEqual(c.read('même.md'), 'suite');

  // Files: only the chosen ones, fetched on request, through the owner's PC when needed.
  const film = Buffer.alloc(2.5e6, 7), put = (x, rel, data) => { const f = path.join(x.project.dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); return rel; };
  put(b, 'art/videos/film.mp4', film); put(b, 'art/images/non.png', 'non'); put(b, 'art/interfaces/hud.html', '<p>');
  const files = (x, name) => x.status().mates.find((m) => m.name === name)?.files ?? [], idOf = (x, name) => x.status().mates.find((m) => m.name === name).id;
  for (const bad of ['art/interfaces/hud.html', 'default.project.json', '../x.png', 'art/images/absent.png']) assert.throws(() => b.share('files', bad), undefined, bad);
  b.share('files', 'art/videos/film.mp4');
  await until('le film proposé', () => [a, c].every((x) => files(x, 'Bob').length === 1));
  for (const x of [a, c]) {
    await x.teams.fetch(x.id, idOf(x, 'Bob'), 'art/videos/film.mp4');
    assert.deepEqual(x.added.map(([n, kind, from, data]) => [n, kind, from, data.equals(film)]), [['film.mp4', 'video', 'Bob', true]]);
    assert.equal(files(x, 'Bob')[0].got, true);
  }
  await assert.rejects(a.teams.fetch(a.id, idOf(a, 'Bob'), 'art/images/non.png'));
  const { version } = files(a, 'Bob')[0], bob = idOf(a, 'Bob');
  b.share('files', 'art/videos/film.mp4', false);
  await until('le film retiré', () => !files(c, 'Bob').length);
  await until('les présents', () => a.status().mates.length === 2 && c.status().mates.length === 2);
  assert.deepEqual(b.status().mates.find((m) => m.name === 'Ana'), { id: a.profile.user.id, name: 'Ana', avatar: a.profile.user.avatar, files: [], panes: [{ name: 'Codeur', state: 'working', mission: 'Coffre', activity: 'Lit x' }] });
  assert.equal(a.said.filter((s) => s.includes('a rejoint')).length, 2);
  const hidden = [secret, ...a.profile.team(team).people.map((p) => p.key).filter(Boolean)]; assert.equal(hidden.length, 3);
  for (const x of [a, b, c]) assert.ok(!hidden.some((h) => JSON.stringify(x.status()).includes(h)));

  // Both write at once, in different places.
  a.write('prix.md', 'bois 60\nfer 400'); b.write('prix.md', 'bois 50\nfer 400\nor 900');
  await until('les deux changements', () => [a, b, c].every((x) => x.read('prix.md') === 'bois 60\nfer 400\nor 900'));

  // Written while the owner's PC is away.
  a.teams.close(a.id);
  await until('absence', () => b.status().state !== 'pret');
  b.write('prix.md', 'bois 60\nfer 400\nor 950'); a.write('prix.md', 'bois 70\nfer 400\nor 900');
  a.teams.open(a.id);
  await until('le retour', () => [a, b, c].every((x) => x.read('prix.md') === 'bois 70\nfer 400\nor 950'));

  // Someone who has the room's secret, but is not on the team: nothing opens.
  const thief = new Guest('http://relais');
  thief.joined = () => {}; thief.told = () => {};
  t.after(() => thief.stop());
  thief.start(secret);
  await until('connexion', () => thief.link);
  for (const [call, ...args] of [['me', { name: 'Bob' }], ['me', { name: 'Bob' }, 'faux'], ['note', 'prix.md'], ['write', 'prix.md', 'x', null], ['piece', a.profile.user.id, 'x', '', 0]]) await assert.rejects(thief.ask(call, ...args), /fais pas partie/, call);
  // A member, asking directly: only what was chosen. The name comes from the account, whatever is said.
  await d.profile.ask('repondre', { team, yes: true }); await a.profile.refresh(0);
  await thief.ask('me', { id: a.profile.user.id, name: 'Ana' }, d.profile.team(team).key);
  assert.ok(a.status().mates.some((m) => m.id === d.profile.user.id && m.name === 'Max'));
  for (const [call, ...args] of [['start', a.id, 'code', 'x'], ['init'], ['constructor'], ['note', 'CLAUDE.md'], ['note', 'privé.md'], ['piece', a.profile.user.id, 'notes/privé.md', '', 0], ['piece', bob, 'art/videos/film.mp4', version, 0], ['piece', bob, 'art/images/non.png', version, 0], ['piece', 'personne', 'x', '', 0], ['note', '../default.project.md'], ['write', 'claude.local.md', 'x', null], ['write', '..\\x.md', 'x', null], ['write', 'gros.md', 'x'.repeat(6e5), null]]) await assert.rejects(thief.ask(call, ...args), undefined, `${call} ${args[0]}`);
  assert.equal(await thief.ask('write', 'prix.md', 'effacé', 'autre'), false);

  // Put out of the team: the room moves, and the others follow.
  await a.teams.remove(a.id, d.profile.user.id);
  assert.notEqual(a.profile.team(team).secret, secret);
  await until('le vieux secret ne mène plus nulle part', () => !thief.link);
  for (const x of [b, c]) await x.profile.refresh(0);
  await until('les autres suivent', () => a.status().mates.length === 2 && b.status().state === 'pret');
  await d.teams.leave(d.id);
  await a.teams.remove(a.id, c.profile.user.id); await c.profile.refresh(0);
  assert.equal(c.status().shared, false); assert.ok(c.said.some((s) => s.includes('n’a plus d’équipe')));
  await b.profile.refresh(0); await until('Bob revient', () => b.status().state === 'pret');

  // The owner ends it: everyone keeps a copy, and nothing more arrives.
  await a.teams.leave(a.id);
  assert.equal(a.status().shared, false);
  await until('fin', () => b.status().state !== 'pret' && !b.status().mates.length);
  a.write('prix.md', 'secret');
  await new Promise((r) => { setTimeout(r, 100); });
  assert.equal(b.read('prix.md'), 'bois 70\nfer 400\nor 950');
});

test('a note saved from an older text keeps what changed since', () => {
  const projects = new Projects(tmp(), tmp(), template), project = projects.create('Note');
  writeNote(project, 'x.md', 'a\nb');
  writeNote(project, 'x.md', 'a\nb\nagent');
  assert.equal(writeNote(project, 'x.md', 'moi\nb', 'a\nb'), 'moi\nb\nagent');
});
