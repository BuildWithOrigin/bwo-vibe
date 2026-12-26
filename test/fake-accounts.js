// relay/accounts.js in memory, with a pretend Discord: `code` is the person's name.
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { Accounts } from '../relay/accounts.js';

export function fakeAccounts(t) {
  const url = 'http://relais', db = new DatabaseSync(':memory:'), real = globalThis.fetch, revoked = [];
  const people = Object.fromEntries(['ana', 'bob', 'zoe', 'max'].map((n, i) => [n, { id: `10000000000000000${i + 1}`, username: n, global_name: n[0].toUpperCase() + n.slice(1), avatar: 'photo' }]));
  const sql = { exec: (query, ...values) => { const rows = /^\s*CREATE/.test(query) ? db.exec(query) : db.prepare(query).all(...values).map((r) => ({ ...r })); return { toArray: () => rows }; } };
  let turn = 0;
  const discord = async (path, init) => {
    const form = init.body && Object.fromEntries(init.body), auth = init.headers.authorization;
    if (path === '/api/users/@me') { const [, name, n] = /^Bearer access-(\w+)-(\d+)$/.exec(auth); return +n === turn ? Response.json(people[name]) : new Response('', { status: 401 }); }
    if (auth !== `Basic ${btoa('app:secret')}`) return new Response('', { status: 401 });
    if (path.endsWith('/revoke')) { revoked.push(form.token); return new Response(''); }
    const name = form.code ?? /^refresh-(\w+)$/.exec(form.refresh_token)[1];
    return Response.json({ access_token: `access-${name}-${turn}`, refresh_token: `refresh-${name}`, expires_in: turn ? 600000 : 1 });
  };
  const accounts = new Accounts(sql, { DISCORD_ID: 'app', DISCORD_SECRET: 'secret', STORE_KEY: randomBytes(32).toString('base64url'), STATS_KEY: 'stats' });
  globalThis.fetch = async (to, init = {}) => { const u = new URL(to); return u.origin === 'https://discord.com' ? discord(u.pathname, init) : u.origin === url ? accounts.handle(new Request(to, init)) : real(to, init); };
  t.after(() => { globalThis.fetch = real; });
  const ask = (action, body = {}, session = '') => fetch(`${url}/compte/${action}`, { method: 'POST', body: JSON.stringify(body), headers: !session ? {} : { authorization: `Bearer ${session}` } });
  /** Through the browser, as the app does. */
  const signIn = async (name) => {
    const verifier = randomBytes(32).toString('base64url'), challenge = createHash('sha256').update(verifier).digest('base64url');
    const r = await fetch(`${url}/compte/retour?code=${name}&state=5000.${challenge}`), code = r.headers.get('location').split('/').pop();
    const first = await (await ask('session', { code, verifier })).json(), { session } = first;
    return { session, first, ok: async (action, body) => { const answer = await (await ask(action, body, session)).json(); if (answer.error) throw new Error(answer.error); return answer; } };
  };
  return { url, db, people, revoked, ask, signIn, expire: () => { turn++; } };
}
