import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeAccounts } from './fake-accounts.js';

const sha = (t) => createHash('sha256').update(t).digest('base64url');

test('accounts: a sign-in reaches only the app that asked for it, once', async (t) => {
  const s = fakeAccounts(t), verifier = 'v'.repeat(43), get = (p) => fetch(`${s.url}${p}`, { redirect: 'manual' });
  for (const bad of ['port=80&defi=' + sha(verifier), 'port=evil.com&defi=' + sha(verifier), 'port=5000&defi=x']) assert.equal((await get(`/compte/connexion?${bad}`)).status, 400, bad);
  const go = new URL((await get(`/compte/connexion?port=5000&defi=${sha(verifier)}`)).headers.get('location'));
  assert.equal(go.origin + go.pathname, 'https://discord.com/oauth2/authorize');
  assert.equal(go.searchParams.get('scope'), 'identify guilds.join');
  const back = (state) => get(`/compte/retour?code=ana&state=${encodeURIComponent(state)}`);
  assert.equal((await back('5000@evil.com.' + sha(verifier))).status, 400);
  assert.equal((await get(`/compte/retour?error=access_denied&state=${go.searchParams.get('state')}`)).status, 400);
  const home = new URL((await back(go.searchParams.get('state'))).headers.get('location'));
  assert.equal(home.origin, 'http://127.0.0.1:5000');
  const code = home.pathname.split('/').pop();
  assert.equal((await s.ask('session', { code, verifier: 'w'.repeat(43) })).status, 400); // another app: the code is burnt
  assert.equal((await s.ask('session', { code, verifier })).status, 400);
  const ana = await s.signIn('ana');
  assert.deepEqual(ana.first.user, { id: '100000000000000001', handle: 'ana', name: 'Ana', avatar: 'https://cdn.discordapp.com/avatars/100000000000000001/photo.png?size=64' });
  assert.equal((await s.ask('moi', {}, 'faux')).status, 401); assert.equal((await s.ask('moi')).status, 401);
  // Neither Discord's tokens nor the session can be read in what is kept.
  assert.doesNotMatch(JSON.stringify(s.db.prepare('SELECT * FROM users').all()) + JSON.stringify(s.db.prepare('SELECT * FROM sessions').all()), new RegExp(`access-|refresh-|${ana.session}`));
});

test('accounts: teams go by invitation; whoever leaves loses the secret', async (t) => {
  const s = fakeAccounts(t), [ana, bob, zoe] = [await s.signIn('ana'), await s.signIn('bob'), await s.signIn('zoe')];
  const { team } = await ana.ok('partager', { name: 'Jeu' });
  await assert.rejects(ana.ok('inviter', { team, handle: 'personne' }), /Personne/);
  await assert.rejects(ana.ok('inviter', { team, handle: 'ana' }), /toi/);
  await assert.rejects(bob.ok('inviter', { team, handle: 'zoe' }), /Seul/);
  await assert.rejects(bob.ok('repondre', { team, yes: true }), /plus valable/); // nobody joins uninvited
  await ana.ok('inviter', { team, handle: ' @BOB ' });
  let b = await bob.ok('moi');
  assert.deepEqual([b.teams, b.invitations.map((i) => [i.id, i.name, i.from])], [[], [[team, 'Jeu', 'Ana']]]);
  b = await bob.ok('repondre', { team, yes: true });
  const secret = b.teams[0].secret, a = await ana.ok('moi');
  assert.equal(a.teams[0].secret, secret); assert.equal(a.teams[0].people[0].key, b.teams[0].key);
  await ana.ok('inviter', { team, handle: 'zoe' }); await zoe.ok('repondre', { team, yes: true });
  assert.ok((await bob.ok('moi')).teams[0].people.every((p) => !p.key)); // a member cannot pass for another
  await assert.rejects(zoe.ok('retirer', { team, who: b.user.id }), /Seul/);
  const after = await ana.ok('retirer', { team, who: b.user.id });
  assert.notEqual(after.teams[0].secret, secret); assert.deepEqual((await bob.ok('moi')).teams, []);
  assert.equal((await zoe.ok('moi')).teams[0].secret, after.teams[0].secret);
  await zoe.ok('quitter', { team }); assert.notEqual((await ana.ok('moi')).teams[0].secret, after.teams[0].secret);
  await ana.ok('inviter', { team, handle: 'bob' }); await ana.ok('quitter', { team });
  assert.deepEqual((await bob.ok('moi')).invitations, []);
});

test('accounts: name and picture follow Discord; a deleted account leaves nothing', async (t) => {
  const s = fakeAccounts(t), ana = await s.signIn('ana'), bob = await s.signIn('bob');
  s.people.ana.global_name = 'Ana 2'; s.people.ana.avatar = null;
  assert.equal((await ana.ok('moi')).user.name, 'Ana'); // not more than once a day
  s.db.exec('UPDATE users SET read_at = 1'); s.expire();
  assert.deepEqual((({ name, avatar }) => [name, avatar])((await ana.ok('moi')).user), ['Ana 2', `https://cdn.discordapp.com/embed/avatars/${(100000000000000001n >> 22n) % 6n}.png`]);
  s.people.bob.username = 'ana'; s.db.exec('UPDATE users SET read_at = 1'); await bob.ok('moi'); // the pseudo changed hands
  const { team } = await ana.ok('partager', { name: 'Jeu' });
  await assert.rejects(ana.ok('inviter', { team, handle: 'bob' }), /Personne/);
  await ana.ok('inviter', { team, handle: 'ana' }); await bob.ok('repondre', { team, yes: true });
  await ana.ok('supprimer');
  for (const table of ['teams', 'members']) assert.equal(s.db.prepare(`SELECT count(*) n FROM ${table}`).get().n, 0, table);
  assert.equal(s.db.prepare('SELECT count(*) n FROM users').get().n, 1); assert.equal(s.revoked.length, 1);
  assert.equal((await s.ask('moi', {}, ana.session)).status, 401);
  await bob.ok('deconnexion'); assert.equal((await s.ask('moi', {}, bob.session)).status, 401);
});

test('accounts: the totals are for the holder of the key, and name nobody', async (t) => {
  const s = fakeAccounts(t), ana = await s.signIn('ana'), bob = await s.signIn('bob'); await s.signIn('zoe');
  const { team } = await ana.ok('partager', { name: 'Jeu' }); await ana.ok('inviter', { team, handle: 'bob' }); await bob.ok('repondre', { team, yes: true });
  s.db.prepare("UPDATE users SET created_at = ?, read_at = ? WHERE handle = 'zoe'").all(Date.now() - 40 * 864e5, Date.now() - 10 * 864e5);
  for (const key of ['', 'faux', ana.session]) assert.equal((await s.ask('stats', {}, key)).status, 404);
  const { days, ...totals } = await (await s.ask('stats', {}, 'stats')).json();
  assert.deepEqual(totals, { users: 3, new7: 2, new30: 2, active1: 2, active7: 2, active30: 3, teams: 1, teammates: 1 });
  assert.deepEqual(days, { [new Date().toISOString().slice(0, 10)]: 2 });
});
