import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { h, fill, icon, button, call, toast, menu, promptBox, confirmBox, STATES } from './util.js';
import { S, MODES, MODELS, BY_ROLE, modelOf, maker, accountSelect, select, draw, go, settings } from './app.js';

const THEME = { background: '#14110f', foreground: '#eee6de', cursor: '#ff7a1a', cursorAccent: '#14110f', selectionBackground: '#6b3a14', black: '#27201b', brightBlack: '#8a7a6c', red: '#ff7b72', green: '#8fd460', yellow: '#e8c35a', blue: '#79b8ff', magenta: '#d2a8ff', cyan: '#6fd6d0', white: '#eee6de' };
const store = new Map(); // project id -> { panes: Map(id -> pane), tab, tabs, max, broadcast, seen }
const terms = new Map(); // pane id -> { term, fit, el }

const of = (id) => store.get(id);
export const panesOf = (id) => [...(of(id)?.panes.values() ?? [])];
export function load(id, panes) {
  const tabs = [...new Set(['principal', ...panes.map((p) => p.tab)])];
  store.set(id, { panes: new Map(panes.map((p) => [p.id, p])), tab: panes.find((p) => p.live)?.tab ?? panes[0]?.tab ?? 'principal', tabs, max: null, broadcast: false, seen: new Set() });
  for (const p of panes) if (p.live) terminal(p); // started from a phone just before: nothing it writes is lost
}
export function unload(id) { for (const p of panesOf(id)) dropTerm(p.id); store.delete(id); }
function dropTerm(id) { terms.get(id)?.term.dispose(); terms.delete(id); }

function terminal(pane) {
  let t = terms.get(pane.id);
  if (t) return t;
  const term = new Terminal({ fontSize: S.settings.fontSize, fontFamily: '"Cascadia Mono", Consolas, monospace', theme: THEME, scrollback: 5000, cursorBlink: true });
  const fit = new FitAddon();
  term.loadAddon(fit);
  const el = h('div.term');
  term.open(el);
  t = { term, fit, el };
  terms.set(pane.id, t);
  const send = (data) => {
    const st = of(pane.projectId);
    const targets = st.broadcast ? panesOf(pane.projectId).filter((p) => p.tab === st.tab && p.live).map((p) => p.id) : [pane.id];
    for (const id of targets) window.bwo.call('write', id, data);
  };
  term.onData(send);
  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== 'keydown') return true;
    if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'c' && term.hasSelection()) { call('copy', term.getSelection()); term.clearSelection(); return false; }
    if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'v') return false; // the browser's paste event does the work
    if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); send('\x1b\r'); return false; }
    return true;
  });
  el.addEventListener('dragover', (e) => e.preventDefault());
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    const paths = [...e.dataTransfer.files].map((f) => window.bwo.pathOf(f)).filter(Boolean).map((p) => `"${p}"`);
    if (paths.length) { term.paste(paths.join(' ') + ' '); term.focus(); }
  });
  new ResizeObserver(() => resize(pane.id)).observe(el);
  return t;
}
function resize(id) {
  const t = terms.get(id);
  if (!t?.el.isConnected || t.lent || t.el.clientWidth < 40 || t.el.clientHeight < 30) return;
  t.fit.fit();
  if (t.cols !== t.term.cols || t.rows !== t.term.rows) { t.cols = t.term.cols; t.rows = t.term.rows; window.bwo.call('resize', id, t.cols, t.rows); }
}
export function applyFont() { for (const [id, t] of terms) { t.term.options.fontSize = S.settings.fontSize; resize(id); } }

export function onData({ paneId, data }) { terms.get(paneId)?.term.write(data); }
export function onPane(p) {
  const st = of(p.projectId);
  if (!st) return;
  if (p.live && st.panes.get(p.id)?.live === false) dropTerm(p.id); // restarted: a fresh terminal, at the right size
  st.panes.set(p.id, p);
  if (!st.tabs.includes(p.tab)) st.tabs.push(p.tab);
  if (p.live) terminal(p);
  // On a phone, the terminal has the phone's size; back here, it takes its place again.
  const t = terms.get(p.id);
  if (t && p.lent) { t.lent = true; t.term.resize(p.lent.cols, p.lent.rows); } else if (t?.lent) { t.lent = false; t.cols = null; resize(p.id); }
}
export function onGone({ projectId, paneId }) { of(projectId)?.panes.delete(paneId); dropTerm(paneId); if (of(projectId)?.max === paneId) of(projectId).max = null; }

export async function add(projectId, opts) {
  const st = of(projectId);
  const pane = await call('startAgent', { projectId, tab: st.tab, ...opts });
  onPane(pane);
  st.tab = pane.tab; st.max = null;
  go(projectId, 'agents');
  terms.get(pane.id)?.term.focus();
}

function addMenu(anchor, projectId, model, account) {
  const by = S.accounts.find((a) => a.id === (account ?? S.settings.account))?.name;
  const claude = S.settings.model === 'chatgpt' ? 'opus' : S.settings.model;
  menu(anchor, [...Object.entries(S.roles).map(([k, r]) => [`${r.label} — ${r.hint} · ${maker(model ?? modelOf(k))}${by && maker(model ?? modelOf(k)) === 'Claude' ? ` (${by})` : ''}`, 'agents', () => add(projectId, { role: k, model, account })]), null,
    model !== claude && ['Tout avec Claude…', 'redo', () => addMenu(anchor, projectId, claude, account)], model !== 'chatgpt' && ['Tout avec ChatGPT…', 'redo', () => addMenu(anchor, projectId, 'chatgpt')],
    ...(S.accounts.length && model !== 'chatgpt' ? [{ id: '', name: 'Compte principal' }, ...S.accounts].filter((a) => a.id !== (account ?? S.settings.account)).map((a) => [`Avec le compte « ${a.name} »…`, 'redo', () => addMenu(anchor, projectId, model, a.id)]) : []),
    ['Terminal PowerShell', 'terminal', () => add(projectId, { type: 'terminal' })]]);
}
export function headActions(p) {
  const live = panesOf(p.id).filter((x) => x.live).length;
  return [live > 0 && button('Pause', 'pause', async () => {
    if (await confirmBox('Mettre en pause ?', `${live} agent(s) s’arrêtent. Leurs conversations reprendront où elles en étaient.`, 'Mettre en pause', false)) { await call('pauseProject', p.id); draw(); }
  }), button('Ajouter un agent', 'plus', (e) => addMenu(e.currentTarget, p.id), 'primary')];
}

const lasting = { counts: {}, accounts: {}, model: undefined, mode: undefined }; // undefined: follows the settings
export function resetChoices() { lasting.model = lasting.mode = undefined; lasting.accounts = {}; }
/** The empty session: choose a team, then launch it. */
function launcher(p) {
  const st = of(p.id);
  const teamOf = ({ counts, accounts = {} }) => Object.entries(counts).flatMap(([role, n]) => Array(n).fill({ role, account: accounts[role] }));
  const total = () => Object.values(lasting.counts).reduce((a, b) => a + b, 0);
  const go1 = h('button.btn.primary.big', { onclick: () => launch(teamOf(lasting)) });
  const save = button('Garder cette équipe', 'check', async () => {
    const name = await promptBox('Garder cette équipe', 'Nom de l’équipe');
    if (name) { S.presets = await call('savePresets', [...S.presets, { name, counts: { ...lasting.counts }, accounts: S.accounts.length ? Object.fromEntries(Object.entries(lasting.counts).filter(([, n]) => n).map(([k]) => [k, lasting.accounts[k] ?? S.settings.account])) : {} }]); draw(); }
  }, 'ghost');
  const paint = () => { go1.replaceChildren(icon('play'), total() ? `Lancer ${total()} agent${total() > 1 ? 's' : ''}` : 'Choisis au moins un agent'); go1.disabled = !total(); save.hidden = !total(); };
  if (!total()) lasting.counts = { general: 1 };
  async function launch(team) {
    go1.disabled = true;
    for (const t of team) { try { onPane(await call('startAgent', { projectId: p.id, tab: st.tab, model: lasting.model, mode: lasting.mode, ...t })); } catch { /* call() showed why; the others still start */ } }
    draw();
  }
  const cards = Object.entries(S.roles).map(([k, r]) => {
    const n = h('output', {}, String(lasting.counts[k] ?? 0));
    const card = h('div.role', { class: lasting.counts[k] ? 'on' : '' });
    const claude = maker(lasting.model ?? modelOf(k)) === 'Claude';
    const account = accountSelect(lasting.accounts[k], (v) => { lasting.accounts[k] = v; }, { label: `Compte Claude : ${r.label}`, hidden: !claude || !lasting.counts[k] });
    const step = (d) => { lasting.counts[k] = Math.min(6, Math.max(0, (lasting.counts[k] ?? 0) + d)); n.textContent = lasting.counts[k]; card.classList.toggle('on', lasting.counts[k] > 0); account.hidden = !S.accounts.length || !claude || !lasting.counts[k]; paint(); };
    card.append(h('div', {}, h('strong', {}, r.label, h('span.maker', {}, maker(lasting.model ?? modelOf(k)))), h('small', {}, r.hint), account), h('div.stepper', {}, h('button', { onclick: () => step(-1), 'aria-label': `Moins de ${r.label}` }, '−'), n, h('button', { onclick: () => step(1), 'aria-label': `Plus de ${r.label}` }, '+')));
    return card;
  });
  paint();
  return h('div.launcher', {}, h('h1', {}, 'Compose ton équipe'), h('p.muted', {}, 'Chaque agent, Claude ou ChatGPT, a son propre terminal. Tu lui parles directement.'),
    h('div.roles', {}, cards),
    h('div.row.center', {}, select({ [BY_ROLE]: 'Modèle selon le rôle', ...MODELS }, lasting.model ?? BY_ROLE, (v) => { lasting.model = v === BY_ROLE ? undefined : v; draw(); }, 'Modèle'), select(MODES, lasting.mode ?? S.settings.mode, (v) => { lasting.mode = v; }, 'Permissions')),
    h('div.row.center', {}, go1, save),
    S.presets.length > 0 && h('div.presets', {}, h('h3', {}, 'Tes équipes'), S.presets.map((pr, i) => h('div.chip', {}, h('button', { onclick: () => launch(teamOf(pr)) }, icon('play', 13), pr.name), button('', 'x', async () => { S.presets = await call('savePresets', S.presets.filter((_, j) => j !== i)); draw(); }, 'ghost tiny', { title: `Supprimer l’équipe ${pr.name}` })))));
}

export function mount(body, p) {
  const st = of(p.id);
  const heads = new Map();
  const paneHead = (pane) => {
    const el = heads.get(pane.id);
    if (!el) return;
    const holds = S.holders[p.id]?.id === pane.id, rank = (S.holders[p.id]?.line ?? []).findIndex((x) => x.id === pane.id) + 1;
    // Rebuilt only when needed: a button replaced under the mouse misses its click.
    const key = JSON.stringify([pane.state, pane.mission, pane.name, holds, rank, st.max, !!pane.lent, !!pane.limit, pane.parent?.name]);
    if (el.key === key) { const a = el.querySelector('.activity'); a.title = pane.activity ?? ''; a.textContent = pane.activity || STATES[pane.state]; return; }
    el.key = key;
    if (pane.state !== 'done') st.seen.delete(pane.id);
    el.parentElement.dataset.state = pane.state;
    el.parentElement.classList.toggle('seen', st.seen.has(pane.id));
    fill(el, h('i.dot'), h('strong', {}, pane.mission || pane.name), pane.mission && h('small', {}, pane.name), pane.parent && h('small.by', { title: `Ouvert par l’agent ${pane.parent.name}` }, `ouvert par ${pane.parent.name}`), pane.account && h('small.account', { title: 'Compte Claude' }, S.accounts.find((a) => a.id === pane.account)?.name), h('span.activity', { title: pane.activity ?? '' }, pane.activity || STATES[pane.state]),
      ['waiting', 'done', 'error'].includes(pane.state) && h('b.state', {}, pane.limit ? 'Limite atteinte' : STATES[pane.state]), pane.limit && button('Continuer avec…', 'redo', (e) => handOver(e.currentTarget, pane), 'tiny'), holds && h('b.state.studio', {}, 'Studio'), rank > 0 && h('b.state.studio', { title: 'File d’attente de Roblox Studio' }, `Attend Studio (n° ${rank})`),
      pane.lent && button('Sur le téléphone : reprendre ici', null, () => call('takeBack', pane.id), 'tiny'),
      button('', 'max', () => { st.max = st.max === pane.id ? null : pane.id; draw(); }, 'ghost tiny', { title: st.max === pane.id ? 'Réduire' : 'Agrandir' }),
      button('', 'dots', (e) => menu(e.currentTarget, [
        pane.type === 'claude' && ['Redémarrer et reprendre', 'redo', () => resume(pane)],
        ['Écrire dans tous les terminaux', 'broadcast', () => { st.broadcast = !st.broadcast; draw(); }],
        holds && ['Libérer Studio', 'x', () => call('freeStudio', p.id)],
      ]), 'ghost tiny', { title: 'Actions' }),
      button('', 'x', async () => {
        if (['working', 'waiting'].includes(pane.state) && !await confirmBox(`Fermer ${pane.name} ?`, 'Son travail en cours s’arrête et sa conversation ne sera plus proposée ici.', 'Fermer')) return;
        await call('closeAgent', p.id, pane.id); draw();
      }, 'ghost tiny', { title: `Fermer ${pane.name}` }));
  };
  function handOver(anchor, pane) {
    const to = (name, ic, id) => [name, ic, async () => { onPane(await call('handOver', p.id, pane.id, id)); draw(); }];
    const others = S.accounts.length ? [{ id: '', name: 'Compte principal' }, ...S.accounts].filter((a) => a.id !== (pane.account ?? '')) : [];
    menu(anchor, [...others.map((a) => to(`Le compte « ${a.name} »`, 'agents', a.id)), S.tools.codex && to('ChatGPT', 'agents', 'chatgpt'), ['Brancher un autre compte…', 'plus', settings]]);
  }
  const resuming = new Set();
  async function resume(...list) {
    list = list.filter((x) => !resuming.has(x.id));
    for (const x of list) resuming.add(x.id);
    for (const x of list) try { dropTerm(x.id); onPane(await call('resumeAgent', p.id, x.id)); } catch { /* call() showed why; the others still start */ } finally { resuming.delete(x.id); }
    if (list.length && S.current === p.id && S.section === 'agents') draw();
  }

  // Session tabs, on the left of the project header.
  const left = document.getElementById('head-left');
  let tabsKey = '';
  const drawSessions = () => {
    const key = JSON.stringify([st.tab, st.tabs.map((t) => { const x = panesOf(p.id).filter((y) => y.tab === t); return [t, x.length > 0, x.some((y) => y.state === 'waiting')]; })]);
    if (key === tabsKey) return;
    tabsKey = key;
    fill(left, ...st.tabs.map((t) => {
      const inTab = panesOf(p.id).filter((x) => x.tab === t);
      return h('div.session', { class: t === st.tab ? 'on' : '' }, h('button', { onclick: () => { st.tab = t; st.max = null; draw(); } }, t === 'principal' ? 'Principal' : t === 'atelier' ? 'Atelier' : t, inTab.some((x) => x.state === 'waiting') && h('b.count', {}, '!')),
        t !== 'principal' && !inTab.length && button('', 'x', () => { st.tabs = st.tabs.filter((x) => x !== t); if (st.tab === t) st.tab = 'principal'; draw(); }, 'ghost tiny', { title: 'Fermer cette session' }));
    }), button('', 'plus', () => { let n = 2; while (st.tabs.includes(`Session ${n}`)) n++; st.tabs.push(st.tab = `Session ${n}`); st.max = null; draw(); }, 'ghost', { title: 'Nouvelle session' }));
    left.querySelector('.on')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  };
  drawSessions();

  const panes = panesOf(p.id).filter((x) => x.tab === st.tab);
  if (!panes.length) { body.append(launcher(p)); return { update: drawSessions }; }
  const shown = st.max && st.panes.has(st.max) ? [st.panes.get(st.max)] : panes;
  const paused = panes.filter((x) => !x.live && x.type === 'claude');
  const cols = Math.ceil(Math.sqrt(shown.length));
  body.append(...[
    paused.length > 1 && h('div.bar', {}, `${paused.length} agents en pause.`, button('Tout reprendre', 'play', (e) => { e.currentTarget.disabled = true; resume(...paused); }, 'primary')),
    st.broadcast && h('div.bar.warn', {}, icon('broadcast'), 'Ce que tu tapes part dans tous les terminaux de cette session.', button('Arrêter', null, () => { st.broadcast = false; draw(); })),
    h('div.grid', { style: { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` } }, shown.map((pane, i) => {
      const head = h('div.pane-head');
      heads.set(pane.id, head);
      const t = pane.live || terms.has(pane.id) ? terminal(pane) : null;
      // The last row stretches to fill the grid.
      const rest = shown.length % cols, last = rest && i === shown.length - 1;
      return h('section.pane', { style: last ? { gridColumn: `span ${cols - rest + 1}` } : {}, onmousedown: () => { if (st.panes.get(pane.id)?.state === 'done') { st.seen.add(pane.id); heads.get(pane.id).parentElement.classList.add('seen'); } } }, head, t?.el,
        !pane.live && h('div.pane-off', {}, h('p', {}, pane.type === 'claude' ? (pane.started ? 'La conversation est gardée.' : 'Cet agent n’a pas encore de conversation.') : 'Ce terminal est fermé.'),
          button(pane.type === 'claude' ? 'Reprendre' : 'Rouvrir', 'play', () => resume(pane), 'primary')));
    })),
  ].filter(Boolean));
  shown.forEach((x) => paneHead(st.panes.get(x.id)));
  requestAnimationFrame(() => shown.forEach((x) => resize(x.id)));

  const ids = new Set(shown.map((x) => x.id)), wasLive = new Map(shown.map((x) => [x.id, x.live]));
  return {
    update(type, d) {
      drawSessions();
      if (type === 'pane') { if (d.tab === st.tab && (!st.max && !ids.has(d.id) || ids.has(d.id) && wasLive.get(d.id) !== d.live)) return draw(); paneHead(d); }
      if (type === 'paneGone' && ids.has(d.paneId)) draw();
      if (type === 'holder') shown.forEach((x) => paneHead(st.panes.get(x.id)));
    },
  };
}

/** Selects a pane's session, so that opening Agents shows it. */
export function showPane(projectId, pane) { const st = of(projectId); st.tab = pane.tab; st.max = null; }
