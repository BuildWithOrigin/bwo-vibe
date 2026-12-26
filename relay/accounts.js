// The accounts, made with Discord, and the teams. The app signs in through the browser, then talks to /compte/<action> with its session.
// Discord's tokens and the teams' secrets are sealed: a copy of the storage alone does not open them.
import { b64, unb64, newSecret, SECRET } from '../src/phone/link.js';

const MINUTE = 60e3, DAY = 864e5;
const FRIENDS = 5, TEAMS = 50; // FRIENDS: as many as a room lets in (worker.js)
const SCOPES = 'identify guilds.join'; // guilds.join: to add people to Discord servers later
const DISCORD = 'https://discord.com';
const TABLES = `
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, handle TEXT NOT NULL, name TEXT NOT NULL, avatar TEXT NOT NULL, tokens TEXT NOT NULL, read_at INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS users_handle ON users (handle);
CREATE TABLE IF NOT EXISTS codes (hash TEXT PRIMARY KEY, user TEXT NOT NULL, challenge TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user);
CREATE TABLE IF NOT EXISTS teams (id TEXT PRIMARY KEY, name TEXT NOT NULL, owner TEXT NOT NULL, secret TEXT NOT NULL, stale INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS teams_owner ON teams (owner);
CREATE TABLE IF NOT EXISTS members (team TEXT NOT NULL, user TEXT NOT NULL, key TEXT NOT NULL, joined INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (team, user));
CREATE INDEX IF NOT EXISTS members_user ON members (user);`;

class Refusal extends Error { constructor(message, status = 400) { super(message); this.status = status; } }
const hash = async (text) => b64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
const page = (text, status = 200) => new Response(`<!DOCTYPE html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>BWO Vibe</title><body style="font:18px system-ui;display:grid;place-content:center;min-height:90vh;text-align:center">${text}</body></html>`, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" } });

export class Accounts {
  /** @param sql a Durable Object's SQL storage ; @param env DISCORD_ID, DISCORD_SECRET, STORE_KEY, STATS_KEY */
  constructor(sql, env) { this.sql = sql; this.env = env; sql.exec(TABLES); }
  #all(query, ...values) { return this.sql.exec(query, ...values).toArray(); }

  async handle(request) {
    const url = new URL(request.url), action = url.pathname.slice('/compte/'.length);
    try {
      if (action === 'stats') return Response.json(await this.#stats(request));
      if (!this.env.DISCORD_ID || !this.env.DISCORD_SECRET || !this.env.STORE_KEY) throw new Refusal('Les comptes ne sont pas encore ouverts.', 503);
      if (request.method === 'GET') {
        if (action === 'connexion') return this.#toDiscord(url);
        if (action === 'retour') return await this.#fromDiscord(url);
      }
      if (request.method !== 'POST') throw new Refusal('Introuvable', 404);
      const text = await request.text();
      let body; try { body = JSON.parse(text.length < 5000 && text || '{}'); } catch { throw new Refusal('Demande illisible'); }
      if (action === 'session') return Response.json(await this.#session(body));
      const user = await this.#who(request);
      if (!Object.hasOwn(this.#actions, action)) throw new Refusal('Mets BWO Vibe à jour.', 404);
      const extra = await this.#actions[action](user, body, request);
      return Response.json(extra === null ? {} : { ...await this.#state(user), ...extra });
    } catch (e) {
      if (!(e instanceof Refusal)) console.error(e);
      const known = e instanceof Refusal, text = known ? e.message : 'Le serveur des comptes a eu un problème. Réessaie.';
      return request.method === 'GET' ? page(text, known ? e.status : 500) : Response.json({ error: text }, { status: known ? e.status : 500 });
    }
  }

  /** Totals for the site's admin page, which holds STATS_KEY: nobody's name. */
  async #stats(request) {
    const given = await hash(request.headers.get('authorization') ?? '');
    if (!this.env.STATS_KEY || given !== await hash(`Bearer ${this.env.STATS_KEY}`)) throw new Refusal('Introuvable', 404);
    const now = Date.now(), count = (query, ...values) => this.#all(`SELECT COUNT(*) AS n FROM ${query}`, ...values)[0].n;
    const since = (column, days) => count(`users WHERE ${column} > ?`, now - days * DAY);
    return {
      users: count('users'), new7: since('created_at', 7), new30: since('created_at', 30),
      active1: since('read_at', 1), active7: since('read_at', 7), active30: since('read_at', 30), // read_at: at most one day behind
      teams: count('teams'), teammates: count('(SELECT DISTINCT user FROM members WHERE joined = 1)'),
      days: Object.fromEntries(this.#all("SELECT date(created_at / 1000, 'unixepoch') AS day, COUNT(*) AS n FROM users WHERE created_at > ? GROUP BY day", now - 30 * DAY).map((d) => [d.day, d.n])),
    };
  }

  // --- Signing in ---------------------------------------------------------------------------------
  // The app keeps a random verifier and gives its hash (defi). Only the browser of the same computer can bring the code back to it
  // (127.0.0.1), and only the app that holds the verifier can use it: a link sent by someone else gives them nothing.
  #toDiscord(url) {
    const port = Number(url.searchParams.get('port')), challenge = url.searchParams.get('defi');
    if (!Number.isInteger(port) || port < 1024 || port > 65535 || !SECRET.test(challenge)) throw new Refusal('Ce lien n’est pas valide : reviens dans BWO Vibe et recommence.');
    return Response.redirect(`${this.env.DISCORD_URL ?? DISCORD}/oauth2/authorize?${new URLSearchParams({ client_id: this.env.DISCORD_ID, response_type: 'code', redirect_uri: `${url.origin}/compte/retour`, scope: SCOPES, state: `${port}.${challenge}` })}`, 302);
  }
  async #fromDiscord(url) {
    const [, port, challenge] = /^(\d{4,5})\.([\w-]{43})$/.exec(url.searchParams.get('state')) ?? [];
    if (!port || port < 1024 || port > 65535) throw new Refusal('Ce lien n’est pas valide : reviens dans BWO Vibe et recommence.');
    if (!url.searchParams.get('code')) throw new Refusal('Connexion annulée. Tu peux fermer cette page et recommencer dans BWO Vibe.');
    const tokens = await this.#tokens({ grant_type: 'authorization_code', code: url.searchParams.get('code'), redirect_uri: `${url.origin}/compte/retour` });
    const id = await this.#keep(await this.#me(tokens), tokens), code = newSecret(), now = Date.now();
    this.#all('DELETE FROM codes WHERE at < ?', now - 2 * MINUTE);
    this.#all('INSERT INTO codes (hash, user, challenge, at) VALUES (?, ?, ?, ?)', await hash(code), id, challenge, now);
    return new Response(null, { status: 302, headers: { location: `http://127.0.0.1:${port}/compte/${code}`, 'referrer-policy': 'no-referrer' } });
  }
  async #session({ code, verifier }) {
    const [known] = this.#all('DELETE FROM codes WHERE hash = ? AND at > ? RETURNING user, challenge', await hash(String(code)), Date.now() - 2 * MINUTE);
    if (!known || known.challenge !== await hash(String(verifier))) throw new Refusal('Cette connexion a expiré : recommence.');
    const session = newSecret(), now = Date.now();
    this.#all('DELETE FROM sessions WHERE at < ?', now - 365 * DAY);
    this.#all('INSERT INTO sessions (hash, user, at) VALUES (?, ?, ?)', await hash(session), known.user, now);
    return { ...await this.#state(known.user), session };
  }
  async #who(request) {
    const mine = await hash(/^Bearer (.+)$/.exec(request.headers.get('authorization'))?.[1] ?? ''), [s] = this.#all('SELECT user, at FROM sessions WHERE hash = ?', mine);
    if (!s) throw new Refusal('Reconnecte-toi avec Discord.', 401);
    if (s.at < Date.now() - DAY) this.#all('UPDATE sessions SET at = ? WHERE hash = ?', Date.now(), mine);
    return s.user;
  }

  // --- Discord ------------------------------------------------------------------------------------
  async #discord(path, init = {}) {
    const r = await fetch(`${this.env.DISCORD_URL ?? DISCORD}/api${path}`, { ...init, headers: { 'user-agent': 'DiscordBot (https://workers.dev, 1)', ...init.headers }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`Discord ${path} : ${r.status}`);
    return r;
  }
  #form(path, fields) { return this.#discord(path, { method: 'POST', body: new URLSearchParams(fields), headers: { authorization: `Basic ${btoa(`${this.env.DISCORD_ID}:${this.env.DISCORD_SECRET}`)}` } }); }
  async #tokens(grant) {
    const t = await (await this.#form('/oauth2/token', grant)).json();
    return { access: t.access_token, refresh: t.refresh_token ?? grant.refresh_token, until: Date.now() + t.expires_in * 1000 };
  }
  async #me({ access }) { return (await this.#discord('/users/@me', { headers: { authorization: `Bearer ${access}` } })).json(); }
  /** Writes what Discord says of someone, and their tokens. */
  async #keep(u, tokens) {
    const avatar = u.avatar ? `avatars/${u.id}/${u.avatar}.png?size=64` : `embed/avatars/${(BigInt(u.id) >> 22n) % 6n}.png`, now = Date.now(), handle = u.username.toLowerCase();
    const sealed = await this.#seal(JSON.stringify(tokens));
    this.#all("UPDATE users SET handle = '' WHERE handle = ? AND id <> ?", handle, u.id); // given up by its former owner
    this.#all('INSERT INTO users (id, handle, name, avatar, tokens, read_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET handle = excluded.handle, name = excluded.name, avatar = excluded.avatar, tokens = excluded.tokens, read_at = excluded.read_at',
      u.id, handle, u.global_name || u.username, `https://cdn.discordapp.com/${avatar}`, sealed, now, now);
    return u.id;
  }
  /** Names and pictures change: read again once a day. */
  async #refresh(id) {
    const now = Date.now(), [due] = this.#all('UPDATE users SET read_at = ? WHERE id = ? AND read_at < ? RETURNING tokens', now, id, now - DAY); // marked first: a refresh token is used once
    if (!due) return;
    try {
      let tokens = JSON.parse(await this.#open(due.tokens));
      if (tokens.until < now + MINUTE) {
        tokens = await this.#tokens({ grant_type: 'refresh_token', refresh_token: tokens.refresh });
        this.#all('UPDATE users SET tokens = ? WHERE id = ?', await this.#seal(JSON.stringify(tokens)), id);
      }
      const me = await this.#me(tokens);
      if (this.#all('SELECT id FROM users WHERE id = ?', id).length) await this.#keep(me, tokens); // not deleted meanwhile
    } catch (e) { console.error(e); } // Discord is away, or was told to forget the app: the last known name stays
  }

  #key() { return this.key ??= crypto.subtle.importKey('raw', unb64(this.env.STORE_KEY), 'AES-GCM', false, ['encrypt', 'decrypt']); }
  async #seal(text) {
    const iv = crypto.getRandomValues(new Uint8Array(12)), data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await this.#key(), new TextEncoder().encode(text)));
    return `${b64(iv)}.${b64(data)}`;
  }
  async #open(sealed) {
    const [iv, data] = sealed.split('.').map(unb64);
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await this.#key(), data));
  }

  // --- What the app sees and asks for ----------------------------------------------------------------
  /** Everything about someone: every action answers with it. Only the owner of a team has the keys its members prove themselves with. */
  async #state(id) {
    // Someone left: they still know the secret, so it changes, now that the owner's app is here to learn the new one.
    for (const { id: team } of this.#all('SELECT id FROM teams WHERE owner = ? AND stale = 1', id)) this.#all('UPDATE teams SET stale = 0, secret = ? WHERE id = ?', await this.#seal(newSecret()), team);
    const [user] = this.#all('SELECT id, handle, name, avatar FROM users WHERE id = ?', id);
    if (!user) throw new Refusal('Reconnecte-toi avec Discord.', 401);
    const rows = this.#all('SELECT t.id, t.name, t.owner, t.secret, m.key FROM teams t LEFT JOIN members m ON m.team = t.id AND m.user = ? WHERE t.owner = ? OR m.joined = 1', id, id);
    const teams = await Promise.all(rows.map(async (t) => {
      const owner = t.owner === id;
      const people = this.#all('SELECT u.id, u.name, u.avatar, u.handle, m.joined, m.key FROM members m JOIN users u ON u.id = m.user WHERE m.team = ?', t.id)
        .filter((p) => owner || p.joined).map(({ key, joined, ...p }) => ({ ...p, joined: !!joined, ...(owner && joined && { key }) }));
      return { id: t.id, name: t.name, owner: this.#all('SELECT id, name, avatar FROM users WHERE id = ?', t.owner)[0], mine: owner, secret: await this.#open(t.secret), key: t.key ?? undefined, people };
    }));
    const invitations = this.#all('SELECT t.id, t.name, u.name AS "from", u.handle, u.avatar FROM members m JOIN teams t ON t.id = m.team JOIN users u ON u.id = t.owner WHERE m.user = ? AND m.joined = 0', id);
    return { user, teams, invitations };
  }
  #owned(user, team) { if (!this.#all('SELECT id FROM teams WHERE id = ? AND owner = ?', String(team), user).length) throw new Refusal('Seul celui qui partage le projet peut faire ça.', 403); }
  #remove(team, user) { if (this.#all('DELETE FROM members WHERE team = ? AND user = ? RETURNING joined', String(team), String(user))[0]?.joined) this.#all('UPDATE teams SET stale = 1 WHERE id = ?', String(team)); }
  #end(team) { this.#all('DELETE FROM members WHERE team = ?', team); this.#all('DELETE FROM teams WHERE id = ?', team); }

  /** (user, body, request) -> more to answer ; null: nothing left to tell */
  #actions = {
    moi: (user) => this.#refresh(user),
    partager: async (user, { name }) => {
      name = String(name ?? '').trim().slice(0, 80);
      if (!name) throw new Refusal('Donne un nom au projet.');
      const id = crypto.randomUUID(), secret = await this.#seal(newSecret());
      if (this.#all('SELECT id FROM teams WHERE owner = ?', user).length >= TEAMS) throw new Refusal(`Tu partages déjà ${TEAMS} projets.`);
      this.#all('INSERT INTO teams (id, name, owner, secret) VALUES (?, ?, ?, ?)', id, name, user, secret);
      return { team: id };
    },
    inviter: (user, { team, handle }) => {
      this.#owned(user, team);
      handle = String(handle ?? '').trim().replace(/^@/, '').toLowerCase();
      const [friend] = handle ? this.#all('SELECT id FROM users WHERE handle = ?', handle) : [];
      if (!friend) throw new Refusal(`Personne n’a de compte BWO Vibe avec le pseudo Discord « ${handle.slice(0, 40)} ». Ton ami doit d’abord ouvrir BWO Vibe et se connecter.`, 404);
      if (friend.id === user) throw new Refusal('C’est toi !');
      const there = this.#all('SELECT user FROM members WHERE team = ?', team);
      if (there.some((m) => m.user === friend.id)) throw new Refusal('Cette personne est déjà invitée.');
      if (there.length >= FRIENDS) throw new Refusal(`Une équipe compte ${FRIENDS} amis au plus.`);
      this.#all('INSERT INTO members (team, user, key) VALUES (?, ?, ?)', team, friend.id, newSecret());
    },
    repondre: (user, { team, yes }) => {
      const done = this.#all(yes ? 'UPDATE members SET joined = 1 WHERE team = ? AND user = ? AND joined = 0 RETURNING team' : 'DELETE FROM members WHERE team = ? AND user = ? AND joined = 0 RETURNING team', String(team), user);
      if (yes && !done.length) throw new Refusal('Cette invitation n’est plus valable.', 404);
    },
    retirer: (user, { team, who }) => { this.#owned(user, team); this.#remove(team, who); },
    quitter: (user, { team }) => { if (this.#all('SELECT id FROM teams WHERE id = ? AND owner = ?', String(team), user).length) this.#end(team); else this.#remove(team, user); },
    deconnexion: async (_user, _body, request) => { this.#all('DELETE FROM sessions WHERE hash = ?', await hash(request.headers.get('authorization').slice(7))); return null; },
    supprimer: async (user) => {
      const [{ tokens }] = this.#all('SELECT tokens FROM users WHERE id = ?', user);
      for (const { id } of this.#all('SELECT id FROM teams WHERE owner = ?', user)) this.#end(id);
      for (const { team } of this.#all('SELECT team FROM members WHERE user = ?', user)) this.#remove(team, user);
      for (const table of ['sessions', 'codes']) this.#all(`DELETE FROM ${table} WHERE user = ?`, user);
      this.#all('DELETE FROM users WHERE id = ?', user);
      try { await this.#form('/oauth2/token/revoke', { token: JSON.parse(await this.#open(tokens)).refresh, token_type_hint: 'refresh_token' }); } catch (e) { console.error(e); } // forgotten here in any case
      return null;
    },
  };
}
