// This phone's settings, and those of the PC.
import { h, fill, button, toast, confirmBox, act, choice, segments, face, paint } from './ui.js';
import { S, can, kept } from './state.js';
import { ask, call, forgetCode } from './net.js';
import { go, page } from './shell.js';
import { THEMES, themeKept, setTheme } from './theme.js';
import { notices, installBox, stopNotices } from './install.js';
import { pasteCode } from './home.js';
import { fontSize } from './term.js';

export function settings() {
  const pc = h('section.box'), accounts = h('div.list'), who = h('div'), bell = S.push && notices(), icon = installBox();
  let list = null;
  const size = h('output', {}, `${fontSize()}`), resize = (d) => { const n = Math.min(20, Math.max(8, fontSize() + d)); kept.set('texte', String(n)); size.textContent = fontSize(); };
  /** Kept at once: there is nothing to save. */
  const set = async (patch) => {
    try { const s = await call('settings', patch); Object.assign(S, s); toast('Enregistré'); } catch { drawn = ''; draw(); }
  };
  const yes = (value, key, label) => choice([['oui', 'Oui'], ['non', 'Non']], value ? 'oui' : 'non', (v) => set({ [key]: v === 'oui' }), label);
  let drawn = '';
  const draw = () => {
    paint(who, [S.user, S.pc, S.version], () => [S.user && h('div.who', {}, face(S.user, 40), h('div', {}, h('strong', {}, S.user.name), h('div', {}, h('small', {}, `@${S.user.handle}`)))), h('p.muted', {}, `Relié à ${S.pc || 'aucun PC'}${S.version ? ` · BWO Vibe ${S.version}` : ''}`)]);
    pc.hidden = !can();
    const key = JSON.stringify([S.model, S.models, S.mode, S.account, S.accounts, S.autoRelay, S.spawn, S.agentApp, S.chatgpt]);
    if (!can() || key === drawn) return;
    drawn = key;
    const models = Object.entries(S.models).filter(([k]) => k !== 'chatgpt' || S.chatgpt || k === S.model.code || k === S.model.visual);
    fill(pc, h('h2', {}, 'Nouveaux agents'), h('small', {}, 'Ces choix valent aussi sur ton PC.'),
      choice(models, S.model.code, (v) => set({ model: v }), 'Modèle pour le code, la 3D et les effets'), choice(models, S.model.visual, (v) => set({ visualModel: v }), 'Modèle pour les images, les interfaces et la charte'),
      S.modes && choice(Object.entries(S.modes), S.mode ?? '', (v) => set({ mode: v }), 'Permissions'),
      S.accounts?.length > 0 && [choice([['', 'Compte principal'], ...S.accounts.map((a) => [a.id, a.name])], S.account ?? '', (v) => set({ account: v }), 'Compte Claude'),
        choice([['non', 'Me prévenir'], ['oui', 'Passer la suite à un autre compte']], S.autoRelay ? 'oui' : 'non', (v) => set({ autoRelay: v === 'oui' }), 'Quand un compte atteint sa limite')],
      S.spawn !== undefined && yes(S.spawn, 'spawn', 'Les agents peuvent ouvrir d’autres agents'), S.agentApp !== undefined && yes(S.agentApp, 'agentApp', 'Les agents peuvent utiliser l’app comme moi'), accounts);
  };
  const drawAccounts = () => paint(accounts, list, () => list && [h('small', {}, 'Comptes Claude'), list.map((a) => h('div.line-item', {}, h('div', {}, h('strong', {}, a.name), h('small', {}, a.connected ? [a.email, a.plan].filter(Boolean).join(' · ') || 'Connecté' : a.connected === null ? 'État inconnu' : 'Pas connecté : connecte-le sur ton PC'))))]);
  const read = () => { if (can()) ask('accounts').then((l) => { list = l; drawAccounts(); }, () => {}); };
  const forget = act(async () => {
    if (!await confirmBox('Oublier ce PC ?', 'Ce téléphone perd l’accès et n’est plus prévenu. Pour revenir, il faudra scanner à nouveau le code.', 'Oublier')) return;
    await stopNotices();
    forgetCode();
    for (const k of Object.keys(S)) delete S[k];
    Object.assign(S, { line: 'sans', projects: [], roles: {}, pc: '' });
    kept.set('dernier', null);
    go({}, true);
  });
  const v = page({ title: 'Réglages', body: [h('section.box', {}, who), h('section.box', {}, h('h2', {}, 'Ce téléphone'),
    h('label.choice', {}, 'Thème', segments(THEMES, themeKept(), setTheme, 'Thème')),
    h('div.row.between', {}, h('span.muted', {}, 'Texte des terminaux'), h('div.stepper', {}, h('button', { type: 'button', onclick: () => resize(-1), 'aria-label': 'Plus petit' }, '−'), size, h('button', { type: 'button', onclick: () => resize(1), 'aria-label': 'Plus grand' }, '+'))), bell, icon),
  pc, h('section.box', {}, h('h2', {}, 'Lien avec le PC'), h('div.row.stretch', {}, button('Relier un autre PC', 'link', pasteCode), button('Oublier ce PC', 'x', forget, 'danger')), h('small', {}, 'Qui a le code commande tes agents : ne l’envoie à personne.'))] });
  draw(); read();
  return { el: v.el, update: (t) => { draw(); if (t === 'sync') read(); } };
}
