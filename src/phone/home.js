// Before the PC answers, then the projects and what waits for the user.
import { h, icon, button, modal, promptBox, confirmBox, toast, cube, act, row, face, paint } from './ui.js';
import { S, plural, calling, IPHONE, INSTALLED } from './state.js';
import { call, load, useCode, again } from './net.js';
import { go, page } from './shell.js';
import { agentRow } from './agents.js';
import { notices, installBox } from './install.js';

const LINES = {
  sans: ['Relie ton PC', 'Ouvre BWO Vibe sur ton PC, puis Réglages, Téléphone, et scanne le code avec l’appareil photo de ton téléphone.'],
  connexion: ['Connexion à ton PC…', ''],
  coupe: ['Pas de réseau', 'L’app se reliera à ton PC dès que ton téléphone aura du réseau.'],
  absent: ['Ton PC ne répond pas', 'Vérifie qu’il est allumé, que BWO Vibe est ouvert et que l’accès au téléphone est activé. Si tu as créé un nouveau code, scanne-le.'],
  plein: ['Trop de téléphones', 'Cinq téléphones sont déjà connectés à ce PC. Ferme BWO Vibe sur l’un d’eux.'],
};
const brand = () => h('span.brand', {}, 'BWO Vibe', h('i', {}, '.'));

/** For the icon on an iPhone's home screen, which shares nothing with Safari. */
export async function pasteCode() {
  const text = await promptBox('Coller le code', 'Le lien ou le code copié', '', 'Se connecter');
  if (text && !useCode(text)) toast('Ce n’est pas un code de BWO Vibe.', true);
}
/** Behind « Ton PC ne répond pas ». */
export const whatToDo = () => modal((close) => [h('h2', {}, LINES[S.line]?.[0] ?? 'Connecté'), h('p.muted', {}, LINES[S.line]?.[1] ?? 'Ton PC répond à nouveau.'),
  h('div.row.stretch', {}, button('Coller le code', 'link', () => { close(); pasteCode(); }), button('Réessayer', 'redo', () => { close(); again(); }, 'primary'))]);

export function welcome() {
  const box = h('div.welcome');
  const draw = () => paint(box, [S.line, navigator.onLine], () => {
    const [title, text] = LINES[S.line === 'connexion' && !navigator.onLine ? 'coupe' : S.line] ?? LINES.connexion;
    return [h('img', { src: 'icon.png', width: 88, height: 88, alt: '' }), brand(), h('h2', { role: 'status' }, S.line === 'connexion' && h('i.pulse'), title), text && h('p.muted', {}, text),
      S.line !== 'connexion' && h('div.row.center', {}, S.line !== 'sans' && button('Réessayer', 'redo', again, 'primary'), button('Coller le code', 'link', pasteCode, S.line === 'sans' ? 'primary' : '')),
      S.line === 'sans' && IPHONE && INSTALLED && h('p.muted', {}, h('small', {}, 'L’icône ne connaît pas le code scanné dans Safari : copie-le là-bas, puis colle-le ici.'))];
  });
  draw();
  for (const t of ['online', 'offline']) addEventListener(t, draw);
  return { el: h('section', {}, h('div.scroll', {}, box)), update: draw, destroy: () => { for (const t of ['online', 'offline']) removeEventListener(t, draw); } };
}

async function newProject() {
  const name = await promptBox('Nouveau projet', 'Nom du jeu', '', 'Créer');
  if (!name) return;
  const id = await call('create', name);
  await load();
  go({ project: id, add: true });
}
/** An invitation: a new project follows it, or one that exists, from its team. */
const invitation = (i) => h('div.notice', {}, h('div.who', {}, face(i, 32), h('p', {}, i.joined ? `Tu fais partie de l’équipe de « ${i.name} ».` : `${i.from} t’invite à faire « ${i.name} ».`)),
  h('small', {}, 'Accepter crée un projet pour le suivre. Tu as déjà le jeu ? Rejoins-le depuis Équipe, dans ton projet.'),
  h('div.row.stretch', {}, button('Refuser', 'x', act(async () => { if (await confirmBox('Refuser cette invitation ?', `Tu ne rejoins pas « ${i.name} ».`, 'Refuser')) { await call('refuseInvitation', i.id); await load(); } })),
    button('Accepter', 'check', act(async () => { const id = await call('create', i.name); await call('joinTeam', id, i.id); await load(); go({ project: id, team: true }); }), 'primary')));

export function home() {
  const invites = h('section'), todo = h('section'), projects = h('section'), bell = h('div.flow');
  const v = page({ title: '', left: brand(), actions: [S.models && button('Projet', 'plus', newProject, '', { 'aria-label': 'Nouveau projet' }), button('', 'reglages', () => go({ settings: true }), 'ghost', { title: 'Réglages' })],
    body: [invites, todo, projects, bell] });
  const draw = () => {
    v.head('', S.pc);
    const inv = S.invitations ?? [];
    invites.hidden = !inv.length;
    paint(invites, inv, () => inv.map(invitation));
    const waiting = S.projects.flatMap((p) => [p.reviews?.length > 0 && ['r', p.id, p.name, p.reviews.length], ...p.panes.filter(calling).map((x) => ['a', p.id, p.name, x])].filter(Boolean));
    todo.hidden = !waiting.length;
    paint(todo, waiting, () => [h('h2', {}, 'En attente de toi'), waiting.map(([t, id, name, x]) => (t === 'r' ? reviewRow(id, x, name) : agentRow(id, x, name)))]);
    paint(projects, S.projects.map((p) => [p.id, p.name, p.shared, p.panes.length, p.panes.filter((x) => x.state === 'working').length]), () => (S.projects.length ? [h('h2', {}, 'Projets'), S.projects.map((p) => row(cube(p.id, 38), p.name,
      [plural(p.panes.length, 'agent', 'agents') || 'Aucun agent', plural(p.panes.filter((x) => x.state === 'working').length, 'au travail', 'au travail'), p.shared && 'partagé'].filter(Boolean).join(' · '), () => go({ project: p.id })))]
      : h('div.empty', {}, cube('bwo', 84), h('h2', {}, 'Aucun projet'), h('p.muted', {}, S.models ? 'Crée ton premier jeu ici, il apparaît aussi sur ton PC.' : 'Crée ton jeu sur le PC, il apparaîtra ici.'), S.models && button('Nouveau projet', 'plus', newProject, 'primary big'))));
  };
  draw();
  bell.append(...[S.push && notices(), installBox()].filter(Boolean));
  return { el: v.el, update: draw };
}
export const reviewRow = (id, n, where) => h('button.agent.todo', { type: 'button', onclick: () => go({ project: id, review: true }) }, icon('check', 20), h('span', {}, h('strong', {}, plural(n, 'création à valider', 'créations à valider')), where && h('small', {}, where)), icon('suite'));
