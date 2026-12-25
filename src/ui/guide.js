// First start: the tools, the Claude account, then a first game. Shown as long as there is no project.
import { h, fill, icon, button, call, toast } from './util.js';
import { S } from './app.js';

const TOOLS = [
  ['claude', 'Claude Code', 'Les agents travaillent avec lui.', true],
  ['studio', 'Roblox Studio', 'Pour tester et publier tes jeux.', true],
  ['rojo', 'Rojo', 'Envoie le code dans Studio.'],
  ['git', 'Git', 'Pour revenir en arrière.'],
  ['blender', 'Blender', 'Pour les modèles 3D.'],
  ['codex', 'Codex', 'Pour les images avec ChatGPT. Sans lui, Claude les fait.'],
];
const draft = { name: '', text: '' }; // kept if the screen is drawn again
let signedIn; // true | false | null when Claude Code cannot tell | undefined while asking

/** @param start (name, text) -> creates the game ; @param addProject () -> opens a folder ; @param skip () */
export function mountGuide(main, { brand, start, addProject, skip }) {
  let dead = false, busy = null; // the tool being installed, or 'compte'
  const tools = h('div.steps'), account = h('div.steps'), create = h('button.btn.primary', { type: 'submit' }, 'Créer mon jeu'), why = h('small');

  const ask = async () => {
    signedIn = S.tools.claude ? (await call('accounts'))[0].connected : undefined;
    if (!dead) paint();
  };
  const during = async (what, fn) => {
    if (busy) return;
    busy = what; paint();
    try { await fn(); } catch { /* shown */ } finally { busy = null; }
    if (!dead) ask();
  };
  const install = (key) => during(key, async () => {
    S.tools = await call('installTool', key);
    if (!S.tools[key]) toast('Pas encore installé. Termine l’installation, puis reviens ici.');
  });
  const row = (done, title, text, action) => h('div.row.between', {}, h('div.step', { class: done ? 'done' : '' }, icon(done ? 'check' : 'dots', 20), h('div', {}, h('strong', {}, title), h('small', {}, text))), action);

  function paint() {
    fill(tools, TOOLS.map(([key, name, text, needed]) => row(S.tools[key], name, needed ? text : `Facultatif. ${text}`,
      !S.tools[key] && button(busy === key ? 'Installation…' : 'Installer', 'upload', () => install(key), needed ? 'primary' : '', { disabled: !!busy, 'aria-label': `Installer ${name}` }))),
    S.tools.rojo && S.tools.studio && !S.tools.rojoPlugin && row(false, 'Plugin Rojo pour Studio', 'Facultatif. Il reçoit le code dans Studio.', button('Installer', 'upload', () => during('plugin', async () => { S.tools = await call('installRojoPlugin'); }), '', { disabled: !!busy, 'aria-label': 'Installer le plugin Rojo' })));
    fill(account, row(signedIn, signedIn ? 'Compte connecté' : 'Connecte-toi à Claude', signedIn ? 'Tes agents utilisent ton abonnement.' : 'Il faut un abonnement Claude payant ou un compte Console. Une fenêtre s’ouvre, puis ton navigateur.',
      !signedIn && button(busy === 'compte' ? 'Connexion…' : 'Se connecter', 'link', () => during('compte', () => call('signIn', '')), 'primary', { disabled: !!busy || !S.tools.claude })));
    const missing = !S.tools.claude ? 'Installe d’abord Claude Code.' : signedIn === false ? 'Connecte d’abord ton compte Claude.' : '';
    create.disabled = !!missing;
    why.textContent = missing || 'Au premier lancement, Claude Code peut poser une ou deux questions dans son terminal : réponds avec Entrée.';
  }

  const part = (n, title, ...content) => h('section.box', {}, h('h2', {}, `${n}. ${title}`), content);
  fill(main, h('div.home', {}, h('div.guide', {}, h('div.row.between', {}, brand('big'), button('Passer', null, skip, 'ghost')),
    h('p.muted', {}, 'Trois étapes, et ton premier jeu est lancé.'),
    part(1, 'Installe les outils', tools),
    part(2, 'Connecte ton compte Claude', account),
    part(3, 'Crée ton premier jeu', h('form.steps', { onsubmit: async (e) => { e.preventDefault(); create.disabled = true; try { await start(draft.name.trim(), draft.text.trim()); } catch { create.disabled = false; } } },
      h('label', {}, 'Nom du jeu', h('input', { type: 'text', required: true, pattern: '.*\\S.*', maxlength: '80', value: draft.name, oninput: (e) => { draft.name = e.target.value; } })),
      h('label', {}, 'Par quoi commencer ? (facultatif)', h('textarea', { rows: 2, placeholder: 'Ex. : une île avec un coffre à trésor qui s’ouvre quand on s’approche', oninput: (e) => { draft.text = e.target.value; } }, draft.text)),
      h('div.row', {}, create, button('J’ai déjà un jeu', 'folder', addProject)), why)))));
  paint(); ask();
  // Back from an installer or the browser: look again.
  const again = async () => { if (busy) return; S.tools = await call('detectTools'); if (!dead) ask(); };
  addEventListener('focus', again);
  return { update: (type) => { if (type === 'tools') ask(); }, destroy: () => { dead = true; removeEventListener('focus', again); } };
}
