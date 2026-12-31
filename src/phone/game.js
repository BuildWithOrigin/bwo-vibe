// The game: Roblox Studio seen from here, the code sent to it, tests, and the public figures.
import { h, fill, icon, button, toast, confirmBox, act, loading, paint } from './ui.js';
import { S, can, projectOf } from './state.js';
import { ask, call, isReady } from './net.js';
import { page } from './shell.js';

const kept = new Map(); // project -> { g, stats, at, log, pic }: seen again at once when coming back
export function game({ project: id }) {
  const m = kept.get(id) ?? kept.set(id, {}).get(id);
  const studio = h('section.box'), code = h('section.box'), test = h('section.box'), figures = h('section.box'), publish = h('section.box'), box = h('div.shot.game-pic');
  let over = false, timer, busy = 0, unseen = 0; // unseen: since when the sync gets no news from an open Studio
  const name = projectOf(id).name;
  const look = act(async () => { try { const src = await ask('game', id); m.pic = src; picture(); } catch (e) { fill(box, h('small', {}, e.message)); m.pic = null; } });
  const again = button('Voir l’écran de Studio', 'camera', look, can() ? '' : 'primary big');
  const picture = () => { box.hidden = false; if (m.pic) fill(box, h('img', { src: m.pic, alt: `${name} dans Roblox Studio` })); };
  const v = page({ title: 'Mon jeu', sub: name, body: can() ? [studio, code, test, figures, publish] : [box, again, h('p.muted', {}, 'C’est l’image de Roblox Studio sur ton PC. Sa fenêtre doit être ouverte et visible.')] });
  if (!can()) { fill(box, h('small', {}, 'Touche le bouton pour voir ton jeu.')); if (m.pic) picture(); return { el: v.el, update() {} }; }
  box.hidden = !m.pic;
  if (m.pic) picture();

  /** Every action gives the new state back; the others are followed by a reading. */
  const tag = (text, cls = '') => h('b.tag.inline', { class: cls }, text);
  const does = (fn) => act(async () => { busy++; try { const r = await fn(); if (r?.sync) m.g = r; } finally { busy--; await refresh(); } });
  const refresh = async () => {
    clearTimeout(timer);
    if (isReady() && !busy) try { const g = await ask('gameStatus', id); if (!busy) m.g = g; } catch (e) { m.error = e.message; }
    if (over) return;
    draw(); readStats();
    clearTimeout(timer); timer = setTimeout(refresh, 5000);
  };
  /** Once a minute, and at once when another place is linked. */
  async function readStats() {
    const of = m.g && `${m.g.place} ${m.g.linked?.key}`;
    if (!m.g || !isReady() || (of === m.of && Date.now() - m.at < 60000)) return;
    if (of !== m.of) m.stats = undefined;
    m.of = of; m.at = Date.now();
    const got = await ask('stats', id).catch((e) => ({ error: e.message }));
    if (of !== m.of) return;
    m.stats = got;
    if (!over) draw();
  }
  const few = (list, count = list.length) => `${list.slice(0, 8).join(', ')}${count > 8 ? `… (${count} en tout)` : ''}`;
  const reconnect = button('Reconnecter', 'redo', does(async () => { const g = await call('reconnect', id); unseen = 0; toast(g.linked ? `Relié à ${g.linked.name}` : g.studios.length ? 'Studio répond, mais la place de ce projet n’y est pas : relie-la dans la liste.' : 'Aucune place ouverte dans Studio : ouvre la tienne, puis réessaie.', !g.linked); return g; }), 'primary');

  function draw() {
    const { g } = m;
    for (const s of [code, test, figures, publish]) s.hidden = !g;
    if (!g) return paint(studio, m.error ?? 0, () => (m.error ? [h('p.muted', {}, m.error), reconnect] : loading('Recherche de Roblox Studio…')));
    const { linked, studios, place, holder, sync } = g, others = studios.filter((s) => s.key !== linked?.key), playing = linked?.mode === 'Play', installed = S.tools?.studio !== false;
    const places = sync?.places ?? [], ask1 = places.find((x) => x.ask)?.ask, on = sync?.state === 'on';
    unseen = on && linked && !places.length && !sync.error ? unseen || Date.now() : 0;
    const stuck = !!unseen && Date.now() - unseen > 15000;
    const [state, cls, why] = !installed ? ['Pas installé', 'refused', 'Roblox Studio n’est pas installé sur ton PC.'] : linked ? [playing ? 'Test en cours' : 'Relié', 'validated']
      : !studios.length ? ['Studio fermé', 'refused', 'Aucune place n’est ouverte dans Studio. Touche « Ouvrir le jeu », ou ouvre-la sur ton PC puis touche « Reconnecter ».']
        : place ? ['La place a changé', 'refused', 'Studio est ouvert, mais pas sur la place reliée à ce projet. Si tu viens de la publier ou de la renommer, relie-la à nouveau ci-dessous.'] : ['À relier', 'refused', 'Studio est ouvert, mais aucune place ne porte le nom de ce projet. Choisis la bonne ci-dessous.'];
    S.gameNeeds = { ...S.gameNeeds, [id]: !!(ask1 || sync?.error) };
    paint(studio, [linked, others, place, holder, state], () => [
      h('h2', {}, h('i.dot', { class: linked ? 'ok' : '' }), 'Roblox Studio', tag(state, cls)),
      linked ? h('p', {}, 'Relié à ', h('strong', {}, linked.name), playing && ' · test en cours') : h('p.muted', {}, why),
      holder && h('p.muted', {}, `Piloté par ${holder.name}`, holder.line?.length > 0 && ` · en attente : ${holder.line.map((x) => x.name).join(', ')}`),
      h('div.row.stretch', {}, reconnect, button('Ouvrir le jeu', 'jeu', does(async () => {
        // Once published, the game lives on Roblox: the local file may be older.
        if (place?.startsWith('place:') && !await confirmBox('Ouvrir la copie locale ?', 'Ce jeu est déjà publié. Ce bouton ouvre le fichier du dossier build, qui peut être plus ancien : ne le publie pas par-dessus ton jeu.', 'Ouvrir la copie', false)) return;
        const r = await call('openPlace', id); toast(typeof r === 'string' ? `Ouverture de ${r}` : 'Studio s’ouvre sur ton PC'); return r;
      }), '', { disabled: !installed })),
      others.length > 0 && h('div.list', {}, h('small', {}, linked ? 'Autres places ouvertes' : 'Places ouvertes'), others.map((s) => h('div.agent', {}, icon('jeu', 20), h('span', {}, h('strong', {}, s.name)), button('Relier', 'link', does(async () => { if (await confirmBox('Relier cette place ?', `Les agents de « ${name} » pourront modifier « ${s.name} ».`, 'Relier', false)) return call('linkPlace', id, s.key); }))))),
      (place || holder) && h('div.row.stretch', {}, holder && button(`Libérer Studio`, 'x', does(async () => { if (await confirmBox('Libérer Studio ?', `« ${holder.name} » s’en sert en ce moment : son travail dans Studio peut rester à moitié fait.`, 'Libérer')) return call('freeStudio', id); })), place && button('Ne plus relier', 'x', does(async () => { if (await confirmBox('Ne plus relier cette place ?', 'Les agents ne pourront plus la modifier. Ton jeu ne change pas.', 'Ne plus relier')) return call('linkPlace', id, null); }), 'ghost'))]);

    const { error, skipped = [], fresh } = sync ?? {}, ready = places.filter((x) => !x.ask), problems = places.flatMap((x) => x.problems ?? []);
    const label = !on ? tag('Arrêtée') : error ? tag('Bloquée par un fichier', 'refused') : ask1 ? tag('Attend ta réponse', 'review') : ready.length ? tag('En direct', 'validated') : stuck ? tag('Bloquée', 'refused') : tag('En attente de Studio');
    paint(code, [sync, installed, stuck], () => [
      h('h2', {}, h('i.dot', { class: ready.length && !error ? 'ok' : '' }), 'Code vers Studio', label),
      !on ? h('p.muted', {}, 'Envoie le code dans la place ouverte, à chaque fichier enregistré.') : ready.length ? h('p', {}, 'Le code arrive en direct dans ', h('strong', {}, ready.map((x) => x.name).join(', ')), '.') : stuck ? h('p', {}, 'Studio est ouvert, mais le plugin BWO Vibe n’y répond pas. Touche « Reconnecter » ; si rien ne change, ferme Studio et rouvre-le : le plugin se charge au démarrage.') : !ask1 && h('p.muted', {}, 'En attente de la place de ce projet dans Studio.', fresh && ' Le plugin BWO Vibe vient d’être installé : ferme Studio et rouvre-le une fois.'),
      ask1 && h('div.notice', {}, h('p', {}, h('strong', {}, 'Cette place ne correspond pas à tes fichiers.'), ' La synchro va remplacer ou retirer : ', few(ask1.names, ask1.count), '. Dans Studio, Ctrl+Z revient en arrière.'), button('Remplacer par mes fichiers', 'check', does(async () => { if (await confirmBox('Remplacer dans Studio ?', `${ask1.count ?? ask1.names.length} élément(s) de la place prennent le contenu de tes fichiers.`, 'Remplacer', false)) return call('syncAccept', id); }), 'primary')),
      error && h('pre.bad', {}, error), problems.length > 0 && h('p.muted', {}, 'Refusé par Studio : ', few(problems)), on && skipped.length > 0 && h('p.muted', {}, 'Fichiers non envoyés (type non géré) : ', few(skipped)),
      h('div.row.stretch', {}, on ? button('Arrêter la synchro', 'stop', does(() => call('syncStop', id))) : button('Démarrer la synchro', 'play', does(() => call('syncStart', id)), 'primary', { disabled: !installed }))]);

    paint(test, [!!linked, playing, m.log], () => [h('h2', {}, 'Tester'), !linked && h('p.muted', {}, 'Relie d’abord une place ouverte dans Studio.'),
      h('div.row.stretch', {}, button(playing ? 'Arrêter le test' : 'Lancer le test', playing ? 'stop' : 'play', does(() => call('play', id, !playing)), 'primary', { disabled: !linked })),
      h('div.row.stretch', {}, again, button('Capture', 'image', does(async () => { await call('capture', id); toast('Capture ajoutée aux Assets'); }), '', { disabled: !linked }), button('Console', 'terminal', does(async () => { m.log = await call('console', id) || 'Console vide.'; }), '', { disabled: !linked })),
      box, m.log && h('pre', {}, m.log)]);

    const { stats } = m, n = (x) => Number(x ?? 0).toLocaleString('fr-FR'), votes = stats ? stats.likes + stats.dislikes : 0, figure = (label, value, detail) => h('div', {}, h('small', {}, label), h('strong', {}, value), detail && h('small', {}, detail));
    paint(figures, [stats === undefined, stats], () => [h('h2', {}, 'Statistiques'), stats === undefined ? loading('Lecture des chiffres sur Roblox…') : stats === null ? h('p.muted', {}, 'Publie ton jeu, puis ouvre-le une fois dans Studio, relié à ce projet : ses visites, ses joueurs et ses avis s’afficheront ici.') : stats.error ? h('p.muted', {}, stats.error)
      : h('div.figures', {}, figure('Joueurs en ligne', n(stats.playing)), figure('Visites', n(stats.visits)), figure('Avis positifs', votes ? `${Math.round((100 * stats.likes) / votes)} %` : '–', votes ? `sur ${n(votes)} avis` : 'Aucun avis'), figure('Favoris', n(stats.favorites)))]);
    paint(publish, 1, () => [h('h2', {}, 'Publier'), h('p.muted', {}, 'Sur ton PC, dans Studio : File › Publish to Roblox. BWO Vibe ne publie jamais le jeu à ta place.')]);
  }
  draw(); refresh();
  return { el: v.el, update: (t, d) => { if (t === 'sync' || (['game', 'holder'].includes(t) && d.projectId === id)) refresh(); }, destroy: () => { over = true; clearTimeout(timer); } };
}
