// Friends on the same game.
import { h, fill, button, toast, confirmBox, act, loading, people, sharedRow, weight, face } from './ui.js';
import { can, projectOf } from './state.js';
import { ask, call } from './net.js';
import { go, page } from './shell.js';

const kept = new Map();
export function team({ project: id }) {
  const out = h('div.flow'), name = projectOf(id).name;
  const v = page({ title: 'Équipe', sub: name, body: out });
  const input = h('input', { type: 'text', placeholder: 'pseudo Discord', 'aria-label': 'Pseudo Discord de ton ami', required: true, maxlength: '40', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false' }); // kept while the rest is drawn again
  const invite = h('form.row.stretch', { onsubmit: async (e) => { e.preventDefault(); const b = invite.querySelector('button'); b.disabled = true; try { await call('invite', id, input.value.trim()); input.value = ''; toast('Invitation envoyée : ton ami la voit sur son accueil.'); load(); } catch { /* shown */ } finally { b.disabled = false; } } }, input, h('button.btn.primary', { type: 'submit' }, 'Inviter'));
  const does = (fn) => act(async () => { try { await fn(); } finally { await load(); } });
  let shown = '';
  const draw = () => {
    const t = kept.get(id), key = JSON.stringify([t ?? null, can()]);
    if (key === shown) return;
    shown = key;
    if (!t) return fill(out, loading());
    if (!t.shared) return fill(out, t.before && h('p', {}, 'Les équipes passent maintenant par les comptes Discord. Partage à nouveau ce projet, ou demande à ton ami de t’inviter.'),
      h('p', {}, 'Fais ce jeu à plusieurs : partage les notes, images, sons et modèles 3D que tu choisis, et vois ce que font les agents de tes amis.'),
      h('p.muted', {}, 'Rien ne part sans que tu le choisisses. Tes agents peuvent lire les notes de tes amis : n’invite que des gens de confiance.'),
      can() ? button('Partager ce projet', 'equipe', does(() => call('shareProject', id)), 'primary big') : h('p.muted', {}, 'Pour partager ce projet, ouvre le panneau Équipe sur ton PC.'),
      can() && t.invitations?.map((i) => h('div.notice', {}, h('div.who', {}, face(i, 30), h('p', {}, `« ${i.name} », de ${i.from}`)), button('Rejoindre avec ce projet', 'link', does(() => call('joinTeam', id, i.id)), 'primary'))));
    const line = { arret: 'Ouvre ce projet sur ton PC pour retrouver ton équipe.', connexion: 'Connexion…', plein: 'Équipe complète : 5 amis à la fois.', absent: 'Le PC qui partage ce projet ne répond pas. Tes changements partiront à son retour.', pret: t.mates.length ? '' : 'Aucun ami connecté pour l’instant.' }[t.state];
    const remove = (m) => can() && t.owner && button('', 'x', does(async () => { if (await confirmBox(`Retirer ${m.name} ?`, 'Cette personne ne reçoit plus rien et ne voit plus tes agents. Elle garde ce qu’elle a déjà reçu.', 'Retirer')) await call('removeFriend', id, m.id); }), 'ghost', { title: `Retirer ${m.name} de l’équipe` });
    const typing = document.activeElement === input, unshare = (what, n) => can() && button('', 'x', does(() => call('chooseShared', id, what, n, false)), 'ghost', { title: `Ne plus partager ${n}` });
    fill(out, line && h('p.muted', { role: 'status' }, line),
      people(t.mates, (m, f) => can() && (f.percent !== undefined ? h('small', {}, `${f.percent} %`) : button(f.got ? 'À nouveau' : 'Récupérer', f.got ? 'check' : 'plus', does(async () => { if (await call('fetchShared', id, m.id, f.path)) toast('Ajouté à tes assets'); }), f.got ? 'ghost' : '')), remove),
      t.away?.map((m) => h('div.row.between', {}, h('div.who', {}, face(m, 30), h('div', {}, h('strong', {}, m.name), h('div', {}, h('small', {}, m.joined ? 'Hors ligne' : `Invité (@${m.handle}), pas encore accepté`)))), remove(m))),
      can() && t.owner && h('section.box', {}, h('h2', {}, 'Inviter un ami'), invite, h('small', {}, 'Il doit d’abord ouvrir BWO Vibe et se connecter avec Discord.')),
      t.files && h('section.box', {}, h('h2', {}, 'Tu partages'), !t.notes.length && !t.files.length && h('p.muted', {}, 'Rien pour l’instant.'),
        t.notes.map((n) => sharedRow(n.replace(/\.md$/, ''), 'notes', 'Note écrite ensemble', unshare('notes', n))), t.files.map((f) => sharedRow(f.path.split('/').pop(), f.kind, weight(f.size), unshare('files', f.path))),
        can() && [h('div.row.stretch', {}, button('Choisir un asset', 'assets', () => go({ project: id, assets: true }, true)), button('Choisir une note', 'notes', () => go({ project: id, notes: true }, true))), h('small', {}, 'Ouvre un asset ou une note, puis « Partager avec l’équipe ».')]),
      can() && button(t.owner ? 'Arrêter le partage' : 'Quitter l’équipe', 'x', does(async () => { if (await confirmBox(t.owner ? 'Arrêter le partage ?' : 'Quitter l’équipe ?', t.owner ? 'L’équipe disparaît et tes amis ne reçoivent plus rien. Chacun garde ce qu’il a déjà reçu.' : 'Tu gardes ce que tu as déjà reçu. Pour revenir, il faudra une nouvelle invitation.', t.owner ? 'Arrêter' : 'Quitter')) await call('leaveTeam', id); }), 'danger'));
    if (typing) input.focus();
  };
  async function load() { try { kept.set(id, await ask('team', id)); draw(); } catch (e) { if (!kept.has(id)) fill(out, h('p.muted', {}, e.message)); } }
  draw(); load();
  return { el: v.el, update: (t, d) => { if (t === 'sync' || (t === 'team' && d.projectId === id)) load(); } };
}
