// The app itself, for its agents: MCP tools that do what the user does in the interface, inside the agent's own project, through the same functions (main.js).
// Reading and acting never share a tool: permissions are given tool by tool. What no agent may do has no tool here: accounts, the phone's code, permissions and settings, forgetting a project.
import * as assets from './assets.js';
import { KIND_JOBS } from './roles.js';

const obj = (properties, required = []) => ({ type: 'object', properties, required });
const str = (description) => ({ type: 'string', description });
const one = (values, description) => ({ type: 'string', enum: values, description });
const READS = { readOnlyHint: true, openWorldHint: false }, ACTS = { readOnlyHint: false, destructiveHint: false, openWorldHint: false }, HEAVY = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };

const GAME = {
  reconnect: 'a reconnecté Roblox Studio', link: 'a relié une place Studio au projet', unlink: 'a délié la place Studio du projet', open: 'a ouvert la place dans Studio',
  sync_start: 'a démarré la synchro', sync_stop: 'a arrêté la synchro', sync_accept: 'a remplacé le contenu de la place par les fichiers',
  play: 'a lancé un test du jeu', stop: 'a arrêté le test du jeu', capture: 'a capturé l’écran de Studio', free_studio: 'a libéré Studio',
};
const ANSWERS = { accept: [true, 'a accepté'], redo: [false, 'a demandé de refaire'], reject: ['reject', 'a refusé'] };
const SHARE = { share: 'a partagé', unshare: 'ne partage plus', fetch: 'a récupéré' };
/** One of the choices offered: a client does not always check them. */
const pick = (table, key) => { if (!Object.hasOwn(table, String(key))) throw new Error(`Choisis parmi : ${Object.keys(table).join(', ')}.`); return table[key]; };
const need = (value, what) => { const text = String(value ?? '').trim(); if (!text) throw new Error(`Il manque ${what}.`); return text; };

/**
 * @param api the app's own functions, as the interface calls them ; @param startJob (options) -> agent, see Agents.openFor
 * Each tool: did (args) -> what the user is told and the journal keeps, for those that act.
 */
export function makeAppTools({ projects, agents, api, startJob }) {
  const project = (pane) => projects.get(pane.projectId), by = (pane) => ({ id: pane.id, name: pane.name, parent: pane.parent?.id });
  /** Windows of the user's other projects are none of this agent's business. */
  const gameOf = async (id) => { const g = await api.game(id); return { ...g, studios: g.studios.filter((s) => s.key === g.linked?.key || !api.placeTaken(id, s.key)) }; };

  /** Nobody judges their own work, nor that of the agent that opened them, or that they opened, or that one agent opened with them. */
  function mayJudge(pane, rel) {
    const { agentId, authors = [], status } = assets.entryOf(project(pane), rel) ?? {}, made = [agentId, ...authors];
    if (made.includes(pane.id) || (pane.parent && made.includes(pane.parent.id)) || agents.list(pane.projectId).some((p) => made.includes(p.id) && p.parent?.id === pane.id)) throw new Error('Tu ne peux pas juger une création à laquelle toi, un agent que tu as ouvert ou celui qui t’a ouvert avez travaillé : demande l’avis de l’utilisateur avec request_review.');
    if (!agentId || !agents.list(pane.projectId).some((p) => p.id === agentId)) throw new Error(`On ne sait pas qui a fait ${rel}, ou cet agent n’est plus là : seul l’utilisateur peut le juger.`);
    if (status !== 'review') throw new Error('Cette création n’attend pas d’avis.');
    agents.reach(pane, agentId); // the answer is a message
  }
  /** On one line, and short: it is typed in another agent's terminal. */
  const oneLine = (text) => String(text ?? '').replace(/[\p{C}\p{Z}\s]+/gu, ' ').trim().slice(0, 500);

  const look = {
    project: (id, p) => ({ name: p.name, folder: p.dir, place: p.place ?? null, published: !!p.online, syncRemembered: !!p.sync, shared: !!p.team?.id, reviews: assets.waiting(p).length, agents: agents.list(id).filter((x) => x.type === 'claude').length }),
    game: gameOf,
    console: async (id) => String(await api.console(id)).slice(-20000),
    reviews: (_id, p) => assets.waiting(p).map(({ path, kind, name, agent, question }) => ({ path, kind, name, agent, question })),
    notes: (id) => api.notes(id),
    note: (id, _p, name) => api.readNote(id, need(name, 'le nom de la note (name)')),
    history: async (id) => (await api.history(id)).slice(0, 60),
    revisions: (_id, p, name) => (assets.entryOf(p, assets.identify(p, need(name, 'le chemin de l’asset (name)')).rel)?.revisions ?? []).map(({ id, at }) => ({ id, at })),
    map: (id) => api.map(id),
    team: (id) => { const t = api.team(id); return { shared: t.shared, owner: t.owner, state: t.state, notes: t.notes, files: t.files, mates: t.mates.map(({ id: who, name, files, panes }) => ({ id: who, name, files, agents: panes })), away: t.away.map(({ id: who, name, handle, joined }) => ({ id: who, name, handle, joined })) }; },
    log: (id) => api.agentLog(id),
  };

  async function control(pane, action, place) {
    const id = pane.projectId;
    if (action === 'link') {
      if (!(await gameOf(id)).studios.some((s) => s.key === place)) throw new Error('Cette place n’est pas ouverte, ou appartient à un autre projet : donne une « key » de read_app(what: "game").');
    }
    if (action === 'free_studio') {
      if (agents.holder(id)?.id !== pane.id) throw new Error('Ce n’est pas toi qui tiens Studio : chacun le rend à la fin de son tour.');
      return agents.release(pane);
    }
    // A picture alone does not take a free Studio.
    const wait = (['play', 'stop', 'sync_accept', 'reconnect', 'link', 'unlink'].includes(action) || (action === 'capture' && agents.holder(id))) && agents.takeStudio(pane);
    if (wait) throw new Error(wait);
    return { reconnect: () => api.reconnectGame(id, true), link: () => api.linkPlace(id, place), unlink: () => api.linkPlace(id, null), open: () => api.openPlace(id, true), sync_start: () => api.syncStart(id), sync_stop: () => api.syncStop(id), sync_accept: () => api.syncAccept(id), play: () => api.play(id, true, pane.id), stop: () => api.play(id, false, pane.id), capture: () => api.capture(id, by(pane)) }[action]();
  }

  const tools = [
    { name: 'read_app', annotations: READS,
      description: 'Lit ce que l’utilisateur voit dans l’app, pour ce projet. what : project (résumé), game (Studio, place reliée, synchro), console (sortie de Studio), reviews (créations qui attendent son avis), notes (liste), note (texte ; name = son nom), history (versions sauvegardées), revisions (d’un asset ; name = son chemin), map (systèmes du code), team (amis, fichiers partagés), log (ce que les agents ont fait dans l’app).',
      inputSchema: obj({ what: one(Object.keys(look), 'Ce que tu veux lire'), name: str('Pour note et revisions') }, ['what']),
      run: async (pane, a) => { const v = await pick(look, a.what)(pane.projectId, project(pane), a.name), text = typeof v === 'string' ? v : JSON.stringify(v); return text.length > 60000 ? `${text.slice(0, 60000)}… (coupé)` : text; } },

    { name: 'control_game', annotations: HEAVY, // sync_accept replaces what the place contains
      description: 'Agit sur Mon jeu comme l’utilisateur. action : reconnect (Studio ne répond plus), link / unlink (relier une place ouverte ; place = sa « key » dans read_app game), open (ouvrir la place), sync_start / sync_stop (envoi du code vers Studio), sync_accept (tes fichiers remplacent le contenu de la place), play / stop (test), capture (écran de Studio, rangé dans Assets), free_studio (rendre Studio avant la fin de ton tour).',
      inputSchema: obj({ action: one(Object.keys(GAME), 'Ce qu’il faut faire'), place: str('Pour link') }, ['action']),
      run: async (pane, a) => { pick(GAME, a.action); const r = await control(pane, a.action, a.place); return a.action === 'capture' ? `Capture écrite : ${r}` : JSON.stringify(await gameOf(pane.projectId)); },
      did: (a) => GAME[a.action] },

    { name: 'order_asset', annotations: ACTS,
      description: 'Commande une création à l’Atelier : un agent spécialisé la fait et la présente à l’utilisateur. Mêmes limites et même suivi que start_agent.',
      inputSchema: obj({ kind: one(Object.keys(KIND_JOBS), 'Type de création'), description: str('Ce qu’il faut créer, en détail'), variants: { type: 'integer', minimum: 1, maximum: 6 }, references: { type: 'array', items: { type: 'string' }, maxItems: 10, description: 'Fichiers du projet à regarder d’abord' } }, ['kind', 'description']),
      run: async (pane, a) => {
        pick(KIND_JOBS, a.kind);
        const description = need(a.description, 'la description').slice(0, 6000), refs = (a.references ?? []).map((r) => assets.normalize(project(pane), r));
        const made = await agents.openFor(pane, startJob, { kind: a.kind, description, variants: a.variants, refs });
        return `Commande lancée : « ${made.name} ». N’attends pas.`;
      },
      did: (a) => `a commandé à l’Atelier : ${KIND_JOBS[a.kind].label}` },

    { name: 'write_note', annotations: { ...HEAVY, idempotentHint: true },
      description: 'Crée une note du projet, ou remplace tout son texte (lis-la d’abord avec read_app). L’utilisateur et ses amis la voient aussitôt.',
      inputSchema: obj({ name: str('Nom de la note, finissant par .md'), text: str('Tout le texte') }, ['name', 'text']),
      run: (pane, a) => { const name = api.createNote(pane.projectId, need(a.name, 'le nom')); api.writeNote(pane.projectId, name, String(a.text ?? '')); return `Note écrite : ${name}`; },
      did: (a) => `a écrit la note « ${String(a.name).replace(/\.md$/, '')} »` },

    { name: 'save_version', annotations: ACTS,
      description: 'Sauvegarde l’état du projet dans l’Historique, pour pouvoir y revenir. À faire avant un gros changement.',
      inputSchema: obj({ label: str('Ce que contient cette version, en quelques mots') }, ['label']),
      run: async (pane, a) => (await api.snapshot(pane.projectId, need(a.label, 'le nom')) ? 'Version sauvegardée.' : 'Rien n’a changé depuis la dernière version.'),
      did: (a) => `a sauvegardé une version : ${a.label}` },

    { name: 'share_file', annotations: { ...ACTS, openWorldHint: true },
      description: 'Partage un asset avec les amis de l’équipe (share), arrête (unshare), ou récupère celui d’un ami (fetch ; from = son id dans read_app team).',
      inputSchema: obj({ action: one(Object.keys(SHARE), 'Ce qu’il faut faire'), path: str('Chemin du fichier'), from: str('Pour fetch') }, ['action', 'path']),
      run: async (pane, a) => {
        const rel = need(a.path, 'le chemin');
        pick(SHARE, a.action);
        if (a.action !== 'fetch') { api.chooseShared(pane.projectId, 'files', rel, a.action === 'share'); return 'C’est fait.'; }
        const got = await api.fetchShared(pane.projectId, String(a.from ?? ''), rel);
        if (!got) return 'Déjà en cours.';
        assets.patch(project(pane), got, { status: 'draft' }); // the user did not choose it: it is not accepted yet
        return `Fichier reçu : ${got}`;
      },
      did: (a) => `${SHARE[a.action]} ${a.path}` },

    { name: 'judge_asset', annotations: HEAVY,
      description: 'Répond à la place de l’utilisateur à une création qui attend un avis : accept, redo (à refaire, dis pourquoi) ou reject (abandonnée). Seulement s’il te l’a demandé, et jamais pour ton travail ni celui d’un agent que tu as ouvert ou qui t’a ouvert. Ton accord ne permet pas de publier sur Roblox.',
      inputSchema: obj({ path: str('Chemin de l’asset'), answer: one(Object.keys(ANSWERS), 'Ta réponse'), remark: str('Remarque pour son auteur, en une ligne') }, ['path', 'answer']),
      run: (pane, a) => {
        const [answer] = pick(ANSWERS, a.answer), { rel } = assets.identify(project(pane), need(a.path, 'le chemin'));
        mayJudge(pane, rel);
        const left = api.verdict(pane.projectId, [rel], answer, oneLine(a.remark), undefined, by(pane));
        return left ? `Noté. Il reste ${left} variante(s) à juger avant que son auteur ait la réponse.` : 'Noté. Son auteur a la réponse.';
      },
      did: (a) => `${ANSWERS[a.answer][1]} ${a.path}` },

    { name: 'delete_asset', annotations: HEAVY,
      description: 'Met un asset du projet à la corbeille. Seulement si l’utilisateur le demande, ou pour un brouillon à toi.',
      inputSchema: obj({ path: str('Chemin de l’asset') }, ['path']),
      run: async (pane, a) => {
        const { rel } = assets.identify(project(pane), need(a.path, 'le chemin')), author = assets.entryOf(project(pane), rel)?.agentId;
        if (author !== pane.id && assets.isAsked(project(pane), rel) && agents.list(pane.projectId).some((p) => p.id === author)) agents.reach(pane, author); // its author is told
        await api.deleteAsset(pane.projectId, rel, by(pane)); return `Mis à la corbeille : ${rel}`;
      },
      did: (a) => `a supprimé ${a.path}` },

    { name: 'restore', annotations: HEAVY,
      description: 'Revient en arrière. Avec version (sha de read_app history) : tous les fichiers du projet ; l’état actuel est sauvegardé avant. Avec path et revision (id de read_app revisions) : un seul asset.',
      inputSchema: obj({ version: str('Version du projet'), path: str('Chemin de l’asset'), revision: str('Révision de l’asset') }),
      run: async (pane, a) => {
        if (a.version) { await api.restore(pane.projectId, String(a.version)); return 'Projet restauré.'; }
        api.restoreRevision(pane.projectId, need(a.path, 'version, ou path et revision'), need(a.revision, 'la révision'));
        return 'Révision restaurée : l’utilisateur doit la valider à nouveau.';
      },
      did: (a) => (a.version ? `a restauré le projet (version ${String(a.version).slice(0, 7)})` : `a restauré une révision de ${a.path}`) },

    { name: 'stop_agent', annotations: HEAVY,
      description: 'Arrête un autre agent de ce projet : pause (sa conversation pourra reprendre) ou close (il disparaît de l’app).',
      inputSchema: obj({ agent: str('Son nom ou son id (list_agents)'), action: one(['pause', 'close'], 'Ce qu’il faut faire') }, ['agent', 'action']),
      run: (pane, a) => {
        const { id, name } = agents.other(pane, a.agent);
        pick({ pause: () => agents.pauseOne(id), close: () => api.closeAgent(pane.projectId, id) }, a.action)();
        return `« ${name} » est ${a.action === 'close' ? 'fermé' : 'en pause'}.`;
      },
      did: (a) => `${a.action === 'close' ? 'a fermé' : 'a mis en pause'} l’agent ${a.agent}` },

    { name: 'manage_team', annotations: { ...HEAVY, openWorldHint: true },
      description: 'Invite un ami dans l’équipe de ce projet partagé (invite ; who = son pseudo Discord) ou le retire (remove ; who = son id dans read_app team).',
      inputSchema: obj({ action: one(['invite', 'remove'], 'Ce qu’il faut faire'), who: str('L’ami') }, ['action', 'who']),
      run: async (pane, a) => { await pick({ invite: api.invite, remove: api.removeFriend }, a.action)(pane.projectId, need(a.who, 'l’ami')); return 'C’est fait.'; },
      did: (a) => (a.action === 'invite' ? `a invité ${a.who} dans l’équipe` : `a retiré ${a.who} de l’équipe`) },

    { name: 'manage_project', annotations: HEAVY,
      description: 'Renomme ce projet (rename) ou crée un autre jeu dans l’app (create). L’utilisateur ouvrira lui-même le nouveau.',
      inputSchema: obj({ action: one(['rename', 'create'], 'Ce qu’il faut faire'), name: str('Nom du projet') }, ['action', 'name']),
      run: (pane, a) => {
        const name = need(a.name, 'le nom').slice(0, 80);
        pick({ rename: () => api.renameProject(pane.projectId, name), create: () => api.createProject(name) }, a.action)();
        return a.action === 'rename' ? `Le projet s’appelle maintenant « ${name} ».` : `Projet « ${name} » créé.`;
      },
      did: (a) => `${a.action === 'rename' ? 'a renommé le projet en' : 'a créé le projet'} « ${a.name} »` },
  ];
  const on = () => projects.state.settings.agentApp;
  return tools.map((t) => ({ ...t, on }));
}
