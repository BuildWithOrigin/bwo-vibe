// A game made with friends. Each keeps their own copy on their PC and chooses what the others get: notes, that follow one another, and files, that friends fetch if they want them. Everyone sees what the others' agents do.
// The PC that shares the game waits on the relay, as it does for phones, and its copy of the shared notes is the reference. Nothing that was not chosen can be read.
// Who is on the team is decided by the accounts (profile.js): they give its members the room's secret, and each a key that proves to the owner's PC who they are.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Host, Guest } from './room.js';
import { readJson, writeJson, inside } from './store.js';
import { identify, kindOf } from './assets.js';
import { listNotes, readNote, writeNote, merge, lf } from './notes.js';

const RULES = /^(claude|agents)(\.(local|override))?\.md$/i; // Claude Code and Codex obey these files: friends must not write them
const MAX_TEXT = 500e3, MAX_NOTES = 200, PACE = 2000;
const MAX_FILE = 100e6, MAX_FILES = 100, PIECE = 1e6; // the relay refuses messages over 4 MB
const PAGES = ['interface', 'charte']; // web pages: several files each, and scripts
const PATIENCE = 30000;

const hash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);
/** A shared document's text, or undefined. */
function textOf(project, name) {
  if (RULES.test(name)) throw new Error('Ce document ne se partage pas.');
  try { return lf(readNote(project, name)); } catch (e) { if (e.code) return; throw e; }
}
/** Whether a note is shared here: true or false once chosen, undefined before. */
const chosen = (project, name) => project.team?.notes?.[name.toLowerCase()];
const sharedNotes = (project) => listNotes(project).filter((n) => chosen(project, n) && !RULES.test(n));
/** { name: hash } of the shared notes. */
function hashes(project) {
  const all = sharedNotes(project).slice(0, MAX_NOTES).map((n) => [n, textOf(project, n)]);
  return Object.fromEntries(all.filter(([, t]) => t !== undefined && t.length <= MAX_TEXT).map(([n, t]) => [n, hash(t)]));
}
/** A note someone shares may land here unless another one, with words of its own, already has its name: it stays private. */
const fits = (mine, theirs) => mine === undefined || merge(undefined, mine, theirs) === theirs;

/** The files chosen for the friends, as they are now. version: changes with the content. */
function sharedFiles(project) {
  return (project.team?.files ?? []).flatMap((rel) => {
    let st; try { st = fs.statSync(inside(project.dir, rel)); } catch { return []; } // deleted since
    return st.isFile() && st.size <= MAX_FILE ? [{ path: rel, kind: kindOf(rel), size: st.size, version: `${st.size}-${Math.round(st.mtimeMs)}` }] : [];
  });
}
function piece(project, rel, version, at) {
  if (sharedFiles(project).find((f) => f.path === rel)?.version !== version) throw new Error('Ce fichier vient de changer ou n’est plus partagé.');
  const fd = fs.openSync(inside(project.dir, rel), 'r');
  try { const data = Buffer.alloc(PIECE); return data.subarray(0, fs.readSync(fd, data, 0, PIECE, Math.max(0, Math.floor(at) || 0))).toString('base64'); } finally { fs.closeSync(fd); }
}
const short = (v, n) => String(v ?? '').slice(0, n);
/** Someone, as another PC describes them: only what is shown, at a sane size. */
const mate = (m) => ({ id: short(m?.id, 40), name: short(m?.name, 40) || 'Ami', files: (Array.isArray(m?.files) ? m.files : []).slice(0, MAX_FILES).map((f) => ({ path: short(f?.path, 400), kind: short(f?.kind, 20), size: Number(f?.size) || 0, version: short(f?.version, 60) })), panes: (Array.isArray(m?.panes) ? m.panes : []).slice(0, 30).map((p) => ({ name: short(p?.name, 80), state: short(p?.state, 20), mission: short(p?.mission, 200), activity: short(p?.activity, 200) })) });

/** ctx: { project, me () -> mate, myId (), friend (key) -> who has it on the team, refresh (age), the account ; changed (), when notes were written here ; mark (name), when a friend's note is now shared here too ; redraw () ; say (text) } */
class Owner extends Host {
  #asked = new Map(); #last = 0;
  constructor(relay, ctx) { super(relay); this.ctx = ctx; }
  changed() { this.ctx?.redraw(); }
  left(s) {
    for (const a of this.#asked.values()) if (a.s === s) a.reject(new Error('Ton ami s’est déconnecté.'));
    if (s.me) this.agents();
  }
  /** A piece of a file, from this PC or from a friend's. */
  piece(from, ...ask) {
    if (from === this.ctx.myId()) return piece(this.ctx.project, ...ask);
    const s = this.known().find((o) => o.me?.id === from), key = ++this.#last;
    if (!s) throw new Error('Ton ami n’est plus connecté.');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Ton ami ne répond pas.')), PATIENCE);
      this.#asked.set(key, { s, resolve, reject, timer });
      s.link.send({ event: 'piece', payload: { key, ask } });
    }).finally(() => { clearTimeout(this.#asked.get(key)?.timer); this.#asked.delete(key); });
  }
  mates() { return this.known().filter((s) => s.me).map((s) => s.me); }

  commandOf(s, call) {
    const { project } = this.ctx;
    if (!s.me && call !== 'me') return () => { throw new Error('Tu ne fais pas partie de cette équipe.'); };
    return new Map(Object.entries({
      me: async (m, key) => {
        if (!this.ctx.friend(key) && !s.checked) { s.checked = true; await this.ctx.refresh(0); } // may have just accepted
        const who = this.ctx.friend(key);
        if (!who) throw new Error('Tu ne fais pas partie de cette équipe.');
        for (const o of this.known()) if (o !== s && o.me?.id === who.id) o.me = undefined; // back before the old connection was seen as lost
        const first = !s.me;
        s.me = { ...mate(m), id: who.id, name: who.name };
        if (first) { this.ctx.say(`${s.me.name} a rejoint « ${project.name} ».`); this.files(); }
        this.agents();
      },
      piece: (from, ...ask) => this.piece(from, ...ask),
      gave: (key, data, error) => { const a = this.#asked.get(key); if (a?.s === s) error ? a.reject(new Error(short(error, 200))) : a.resolve(data); },
      note: (name) => { const text = chosen(project, name) ? textOf(project, name) : undefined; if (text === undefined) throw new Error('Document introuvable'); return text; },
      /** Returns false when the note is no longer the one the friend had seen: they bring both together, then try again. null: it is not followed here. */
      write: (name, text, seen) => {
        const now = textOf(project, name);
        const here = chosen(project, name);
        if (here && (now === undefined ? null : hash(now)) !== seen) return false;
        if (here === false) return null;
        if (typeof text !== 'string' || text.length > MAX_TEXT || (now === undefined && listNotes(project).length >= MAX_NOTES)) throw new Error('Document trop gros ou trop nombreux.');
        if (!here && !fits(now, text)) { this.ctx.clash(s.me?.name ?? 'Un ami', name); return null; }
        this.ctx.mark(name);
        writeNote(project, name, text);
        this.ctx.changed();
        return true;
      },
    })).get(call);
  }
  /** Tells everyone about everyone else. */
  agents() {
    const me = this.ctx.me();
    for (const s of this.known()) if (s.me) this.#send(s, 'team', [me, ...this.known().filter((o) => o !== s && o.me).map((o) => o.me)]);
    this.ctx.redraw();
  }
  files() { const all = hashes(this.ctx.project); for (const s of this.known()) if (s.me) this.#send(s, 'notes', all); }
  #send(s, event, payload) {
    const key = JSON.stringify(payload);
    if ((s.sent ??= {})[event] === key) return;
    s.sent[event] = key;
    s.link.send({ event, payload });
  }
}

class Friend extends Guest {
  #mates = []; #remote; #busy = false; #again = false; #done;
  #refused = new Set(); // told once
  /** @param file where the texts last seen on the owner's PC are kept: they tell who changed what */
  constructor(relay, ctx, file) { super(relay); this.ctx = ctx; this.file = file; try { this.base = readJson(file, {}); } catch { this.base = {}; } }
  changed() {
    if (this.state === 'absent') this.ctx?.refresh(300000); // away, or the secret has changed
    this.ctx?.redraw();
  }
  closed() { super.closed(); this.#mates = []; this.#remote = undefined; }
  mates() { return this.#mates; }

  joined() { this.agents(); }
  agents() { this.ask('me', this.ctx.me(), this.ctx.key()).catch(() => {}); } // offline: said when back
  told(event, payload) {
    if (event === 'team') { this.#mates = payload.slice(0, 10).map(mate); this.ctx.redraw(); }
    if (event === 'piece') {
      let answer; try { answer = [piece(this.ctx.project, ...payload.ask)]; } catch (e) { answer = [null, e.message]; }
      this.ask('gave', payload.key, ...answer).catch(() => {});
    }
    if (event === 'notes') { this.#remote = payload; this.#sync(); }
  }
  files() { if (JSON.stringify(hashes(this.ctx.project)) !== this.#done) this.#sync(); }
  piece(from, ...ask) { return this.ask('piece', from, ...ask); }

  async #sync() {
    if (this.#busy) { this.#again = true; return; }
    this.#busy = true;
    try {
      do {
        this.#again = false;
        if (!this.#remote) return;
        const theirs = Object.keys(this.#remote).slice(0, MAX_NOTES), known = new Set(theirs.map((n) => n.toLowerCase())); // one file for Windows, whatever the case
        for (const name of [...theirs, ...Object.keys(hashes(this.ctx.project)).filter((n) => !known.has(n.toLowerCase()))]) await this.#follow(name);
        this.#done = JSON.stringify(hashes(this.ctx.project));
      } while (this.#again);
    } catch (e) { if (this.link) this.ctx.say(`Notes non partagées : ${e.message}`, true); // offline: goes on when back
    } finally { this.#busy = false; }
  }
  // shortcut: a document deleted on one side comes back from the other, add tombstones if people ask to delete for everyone
  async #follow(name) {
    const { project } = this.ctx, there = this.#remote?.[name], last = this.base[name];
    const here = chosen(project, name);
    if (here === false) return;
    let mine = textOf(project, name), seen = there ?? null;
    if (there && mine !== undefined && hash(mine) === there) { this.ctx.mark(name); return this.#keep(name, mine); }
    if (there && (mine === undefined || last === undefined || hash(last) !== there)) {
      const theirs = lf(String(await this.ask('note', name)));
      if (theirs.length > MAX_TEXT) return;
      mine = textOf(project, name); // it may have changed while waiting
      if (!here && !fits(mine, theirs)) return this.ctx.clash('Un ami', name);
      this.ctx.mark(name);
      const text = mine === undefined ? theirs : merge(last, mine, theirs);
      if (text !== mine) { writeNote(project, name, text); this.ctx.changed(); }
      this.#keep(name, theirs);
      mine = text; seen = hash(theirs);
      if (text === theirs) return;
    }
    if (mine === undefined || mine.length > MAX_TEXT) return;
    const kept = await this.ask('write', name, mine, seen);
    if (kept) { this.#refused.delete(name); this.#keep(name, mine); }
    if (kept === null && !this.#refused.has(name)) { this.#refused.add(name); this.ctx.say(`La note « ${name.replace(/\.md$/, '')} » n’est pas suivie sur le PC qui partage ce projet : elle n’arrive pas aux autres.`); }
    // false: it has just changed there, and the news of it starts this again.
  }
  #keep(name, text) { if (this.base[name] !== text) { this.base[name] = text; try { writeJson(this.file, this.base); } catch { /* with the next one */ } } }
}

/** The shared projects. Each is live while it is open in the app. */
export class Teams {
  #open = new Set(); #live = new Map(); #timers = new Map(); #loading = new Map(); #clashes = new Set();
  /** @param add (project id, file, kind, from) -> path in the project, for a file fetched from a friend */
  constructor({ relay, projects, agents, emit, add, profile }) { Object.assign(this, { relay, projects, agents, emit, add, profile }); }
  #file(id) { return path.join(path.dirname(this.projects.file), 'equipe', `${id}.json`); }

  /** What the window and the phones show: names and pictures come from the accounts; no secret, no key. */
  status(id) {
    const project = this.projects.get(id), { team } = project, line = this.#live.get(id), known = this.profile.team(team?.id);
    const everyone = known ? [{ ...known.owner, joined: true }, ...known.people.map(({ key, ...p }) => p)] : [], who = (m) => everyone.find((p) => p.id === m.id);
    const mates = (line?.mates() ?? []).map((m) => ({ ...m, name: who(m)?.name ?? m.name, avatar: who(m)?.avatar, files: m.files.map((f) => ({ ...f, got: !!team.got?.includes(`${m.name}/${f.path}/${f.version}`), percent: this.#loading.get(`${id}/${m.id}/${f.path}`) })) }));
    const away = everyone.filter((p) => p.id !== this.profile.user?.id && !mates.some((m) => m.id === p.id));
    return { shared: !!team?.id, before: !!team && !team.id, owner: !!known?.mine, state: line?.state ?? (team?.id && this.#open.has(id) ? 'connexion' : 'arret'), mates, away, invitations: this.waiting(), notes: sharedNotes(project), files: sharedFiles(project) };
  }
  /** Invitations received, and teams joined that no project of this PC follows. */
  waiting() {
    const here = (id) => this.projects.state.projects.some((p) => p.team?.id === id);
    return [...this.profile.invitations.map(({ id, name, from, handle, avatar }) => ({ id, name, from, handle, avatar })), ...this.profile.teams.filter((t) => !t.mine && !here(t.id)).map((t) => ({ id: t.id, name: t.name, from: t.owner.name, avatar: t.owner.avatar, joined: true }))];
  }

  async share(id) {
    if (this.projects.get(id).team?.id) throw new Error('Ce projet est déjà partagé.');
    this.#follow(id, (await this.profile.ask('partager', { name: this.projects.get(id).name })).team);
  }
  async join(id, team) {
    if (this.projects.get(id).team?.id) throw new Error('Ce projet a déjà une équipe.');
    if (this.projects.state.projects.some((p) => p.team?.id === team)) throw new Error('Un de tes projets suit déjà cette équipe.');
    if (!this.profile.team(team)) await this.profile.ask('repondre', { team, yes: true });
    this.#follow(id, team);
  }
  async invite(id, handle) { await this.profile.ask('inviter', { team: this.projects.get(id).team?.id, handle }); }
  async remove(id, who) { await this.profile.ask('retirer', { team: this.projects.get(id).team?.id, who }); }
  /** Until 0.9.0 a team was held together by a code: what was shared then stays chosen. */
  #follow(id, team) {
    const { notes, files, got } = this.projects.get(id).team ?? {};
    this.projects.update(id, { team: { id: team, notes, files, got } });
    this.sync();
    this.emit('team', { projectId: id });
  }
  /** Ends it for this account, and for everyone when it is the owner's. The documents stay on each side. */
  async leave(id) {
    const project = this.projects.get(id), { team } = project;
    project.team = undefined; // so that the answer does not pass for an exclusion
    if (team?.id) try { await this.profile.ask('quitter', { team: team.id }); } catch (e) { project.team = team; throw e; }
    this.#forget(id);
  }
  #forget(id) {
    this.#drop(id);
    fs.rmSync(this.#file(id), { force: true });
    this.projects.update(id, { team: undefined });
    this.emit('team', { projectId: id });
  }

  /** Shares a note ('notes') or a file ('files') with the friends, or stops. */
  choose(id, what, name, on) {
    const project = this.projects.get(id), { team } = project;
    if (!team?.id) throw new Error('Partage d’abord ce projet, dans le panneau Équipe.');
    if (what === 'notes') {
      if (textOf(project, name) === undefined) throw new Error('Note introuvable');
      this.#clashes.delete(`${id}/${name.toLowerCase()}`);
      (team.notes ??= {})[name.toLowerCase()] = !!on;
    } else {
      if (on) {
        name = identify(project, name).rel;
        if (!kindOf(name) || PAGES.includes(kindOf(name))) throw new Error('Les interfaces et les chartes ne se partagent pas : exporte-en une image.');
        if (fs.statSync(inside(project.dir, name)).size > MAX_FILE) throw new Error('Ce fichier dépasse 100 Mo.');
        if ((team.files?.length ?? 0) >= MAX_FILES) throw new Error(`Tu partages déjà ${MAX_FILES} fichiers : retires-en d’abord.`);
      }
      team.files = [...(team.files ?? []).filter((f) => f !== name), ...(on ? [name] : [])];
    }
    this.projects.save();
    const line = this.#live.get(id);
    line?.agents(); line?.files();
    this.emit('team', { projectId: id });
  }

  /** Fetches a file a friend shares, and adds it to the project. shortcut: starts over after a cut, resume from the last piece if big files become common */
  async fetch(id, from, rel) {
    const line = this.#live.get(id), friend = line?.mates().find((m) => m.id === from), file = friend?.files.find((f) => f.path === rel), key = `${id}/${from}/${rel}`;
    if (!file) throw new Error('Ce fichier n’est plus partagé.');
    const name = path.win32.basename(rel), kind = kindOf(rel); // told by another PC: a plain name, and nothing Windows would run
    if (!kind || PAGES.includes(kind) || !/^[^\\/:*?"<>|\x00-\x1f]+$/.test(name) || !(file.size <= MAX_FILE)) throw new Error('Ce type de fichier est refusé.');
    if (this.#loading.has(key)) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwo-recu-')), to = path.join(dir, name);
    try {
      fs.writeFileSync(to, '');
      for (let at = 0; at < file.size;) {
        this.#loading.set(key, Math.floor((100 * at) / file.size));
        this.emit('team', { projectId: id });
        const data = Buffer.from(String(await line.piece(from, rel, file.version, at)), 'base64');
        if (!data.length || at + data.length > file.size) throw new Error('Fichier reçu incomplet. Réessaie.');
        fs.appendFileSync(to, data);
        at += data.length;
      }
      const added = this.add(id, to, kind, friend.name), { team } = this.projects.get(id);
      if (team) { team.got = [...(team.got ?? []), `${friend.name}/${rel}/${file.version}`].slice(-500); this.projects.save(); }
      return added;
    } finally {
      this.#loading.delete(key);
      fs.rmSync(dir, { recursive: true, force: true });
      this.emit('team', { projectId: id });
    }
  }

  open(id) { this.#open.add(id); this.#sync(id); }
  /** The account has changed: who is on the teams, their secrets, or whose account it is. */
  sync() { for (const id of this.#open) this.#sync(id); }
  #sync(id) {
    const project = this.projects.get(id), { team } = project, { profile } = this, known = profile.team(team?.id);
    if (!profile.user) return this.#drop(id);
    if (!team?.id) return;
    if (!known) {
      if (!profile.loaded) return; // the server is away: later
      this.emit('toast', { text: `« ${project.name} » n’a plus d’équipe : le partage est terminé, ou tu n’en fais plus partie. Tu gardes ce que tu as reçu.` });
      return this.#forget(id);
    }
    const live = this.#live.get(id);
    if (live?.secret === known.secret) { live.agents(); return this.emit('team', { projectId: id }); }
    if (live) return live.start(known.secret);
    const mine = () => profile.team(project.team?.id);
    const ctx = {
      project, myId: () => profile.user?.id, key: () => mine()?.key, refresh: (age) => profile.refresh(age),
      friend: (key) => (key ? mine()?.people.find((p) => p.key === key) : undefined),
      me: () => mate({ id: profile.user?.id, files: sharedFiles(project), name: profile.user?.name, panes: this.agents.list(id).filter((p) => p.type === 'claude') }),
      changed: () => this.emit('files', { projectId: id }), redraw: () => this.emit('team', { projectId: id }), say: (text, bad) => this.emit('toast', { text, bad }),
      mark: (name) => { if (chosen(project, name)) return; (project.team.notes ??= {})[name.toLowerCase()] = true; this.projects.save(); this.emit('team', { projectId: id }); },
      clash: (who, name) => {
        const key = `${id}/${name.toLowerCase()}`;
        if (this.#clashes.has(key)) return;
        this.#clashes.add(key);
        this.emit('toast', { text: `${who} partage une note « ${name.replace(/\.md$/, '')} », mais tu en as déjà une du même nom. La tienne reste privée ; partage-la aussi pour réunir les deux.` });
      },
    };
    const line = known.mine ? new Owner(this.relay, ctx) : new Friend(this.relay, ctx, this.#file(id));
    this.#live.set(id, line);
    line.start(known.secret);
  }
  close(id) { this.#open.delete(id); this.#drop(id); }
  #drop(id) {
    const line = this.#live.get(id);
    this.#live.delete(id);
    clearTimeout(this.#timers.get(id));
    this.#timers.delete(id);
    line?.stop();
  }
  stop() { for (const id of [...this.#live.keys()]) this.close(id); }

  /** Every event of the app goes through here. */
  forward(type, { projectId } = {}) {
    const line = this.#live.get(projectId);
    if (!line) return;
    if (type === 'files') line.files();
    if ((type === 'pane' || type === 'paneGone' || (type === 'files' && this.projects.get(projectId).team?.files?.length)) && !this.#timers.has(projectId)) this.#timers.set(projectId, setTimeout(() => { this.#timers.delete(projectId); line.agents(); }, PACE)); // agents say what they do many times a second
  }
}
