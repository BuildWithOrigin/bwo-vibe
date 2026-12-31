// The project's notes, written with the agents and the friends.
import { h, fill, button, toast, promptBox, follow, act, actions, empty, loading, paint, row } from './ui.js';
import { can, projectOf } from './state.js';
import { ask, call, isReady } from './net.js';
import { go, page } from './shell.js';

const lists = new Map(), drafts = {}; // drafts: what the PC has not received yet: { text, before }
export function notes({ project: id }) {
  const list = h('section'), open = (name) => go({ project: id, note: name });
  const v = page({ title: 'Notes', sub: projectOf(id).name, actions: button('Note', 'plus', act(async () => {
    const name = await promptBox('Nouvelle note', 'Titre', '', 'Créer');
    if (name) open(await call('createNote', id, `${name.replace(/[\\/:*?"<>|]/g, ' ').trim().slice(0, 80)}.md`));
  }), 'primary', { 'aria-label': 'Nouvelle note' }), body: [h('p.muted', {}, 'Tes agents lisent ces notes. Elles restent dans le dossier notes du projet.'), list] });
  const draw = () => { const names = lists.get(id); paint(list, names ?? null, () => (!names ? loading() : names.length ? names.map((n) => row('notes', n.replace(/\.md$/, ''), '', () => open(n))) : empty('notes', 'Aucune note', 'Une idée, une règle, une liste : tes agents en tiendront compte.'))); };
  const read = async () => { try { lists.set(id, await ask('notes', id)); draw(); } catch (e) { if (!lists.has(id)) fill(list, h('p.muted', {}, e.message)); } };
  draw(); read();
  return { el: v.el, update: (t, d) => { if (t === 'sync' || (t === 'files' && d.projectId === id)) read(); } };
}

export function note({ project: id, note: name }) {
  const key = `${id} ${name}`, area = h('textarea.page', { 'aria-label': 'Contenu de la note', placeholder: 'Écris ici. Tes agents peuvent lire cette note.', disabled: true });
  let shared = null, seen = false;
  const text = follow(area, async (now, before) => {
    try { const got = await ask('writeNote', id, name, now, before); if (area.value === now) { delete drafts[key]; v.head(title, 'Enregistré'); } return got; } catch (e) { v.head(title, 'Pas encore enregistré'); throw e; }
  });
  area.addEventListener('input', () => { drafts[key] = { text: area.value, before: text.kept }; v.head(title, 'Enregistrement…'); });
  const share = async () => { const on = !shared.includes(name); await text.flush(); await call('chooseShared', id, 'notes', name, on); toast(on ? 'Note partagée : tes amis la voient et peuvent l’écrire' : 'Cette note n’est plus partagée'); await team(); };
  const title = name.replace(/\.md$/, ''), more = button('', 'equipe', () => actions(title, [[shared?.includes(name) ? 'Ne plus partager avec l’équipe' : 'Partager avec l’équipe', 'equipe', share]])?.catch(() => {}), 'ghost', { title: 'Partager', hidden: true });
  const v = page({ title, sub: projectOf(id).name, actions: more, fixed: area });
  const team = async () => { if (!can()) return; try { const t = await ask('team', id); shared = t.shared ? t.notes : null; more.hidden = !shared; more.classList.toggle('on', !!shared?.includes(name)); } catch { /* alone, then */ } };
  /** An agent or a friend may change the open note: it is followed, unless the user is typing. */
  const read = async () => {
    if (text.typing) return void (isReady() && text.flush().catch(() => {}));
    try { const now = await ask('note', id, name); if (text.typing) return; if (!seen || now !== text.kept) { const top = area.scrollTop; text.show(now); area.scrollTop = top; } seen = true; area.disabled = false; } catch (e) { if (!seen) toast(e.message, true); }
  };
  const draft = drafts[key];
  if (draft) { text.show(draft.before); area.value = draft.text; area.disabled = false; seen = true; }
  read(); team();
  return { el: v.el, update: (t, d) => { if (t === 'sync' || (t === 'files' && d.projectId === id)) read(); if (t === 'team' && d.projectId === id) team(); }, destroy: () => { text.flush().catch(() => {}); } };
}
