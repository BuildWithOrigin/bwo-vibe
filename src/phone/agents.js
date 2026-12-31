// The agents of a project, and launching new ones: alone, or as a team.
import { h, fill, icon, button, toast, confirmBox, promptBox, STATES, act, actions, choice, segments, empty, paint } from './ui.js';
import { S, can, projectOf, paneOf, calling, plural } from './state.js';
import { call } from './net.js';
import { go, page } from './shell.js';
import { reviewRow } from './home.js';

export const stateOf = (x) => ((x.state === 'working' || x.limit) && x.activity) || STATES[x.state];
/** Agents may open others: who did is told. */
export const openedBy = (x) => x.parent && `ouvert par ${x.parent.name}`;
export const agentRow = (id, x, where, holds) => h('button.agent', { type: 'button', 'data-state': x.state, onclick: () => go({ project: id, pane: x.id }) }, h('i.dot'),
  h('span', {}, h('strong', {}, x.mission || x.name), h('small', {}, [where, x.mission && x.name, stateOf(x)].filter(Boolean).join(' · ')), openedBy(x) && h('small.parent', {}, icon('agents', 12), openedBy(x))), holds && h('b.state.studio', {}, 'Studio'), x.limit && h('b.state', {}, 'Limite'), icon('suite'));

export function agents({ project: id }) {
  const waiting = h('section'), top = h('section'), list = h('section');
  const live = () => projectOf(id)?.panes.filter((x) => x.live).length ?? 0;
  const pause = act(async () => { if (await confirmBox('Tout mettre en pause ?', `${plural(live(), 'agent s’arrête', 'agents s’arrêtent')}. Leurs conversations reprendront où elles en étaient.`, 'Mettre en pause', false)) { await call('pauseProject', id); toast('Agents en pause'); } });
  const v = page({ title: projectOf(id).name, sub: 'Agents', actions: button('Agent', 'plus', () => go({ project: id, add: true }), 'primary', { 'aria-label': 'Ajouter un agent' }), body: [waiting, top, list] });
  const draw = () => {
    const p = projectOf(id);
    if (!p) return;
    v.head(p.name, 'Agents');
    waiting.hidden = !p.reviews?.length;
    paint(waiting, p.reviews?.length, () => reviewRow(id, p.reviews?.length));
    const asleep = p.panes.filter((x) => !x.live && x.type === 'claude').length;
    top.hidden = !can() || !(live() || asleep);
    paint(top, [live(), asleep], () => h('div.row.stretch', {}, live() > 0 && button('Tout en pause', 'pause', pause), asleep > 0 && button(`Tout reprendre (${asleep})`, 'play', act(async () => { await call('resumeAll', id); }), live() ? '' : 'primary')));
    const order = [...p.panes].sort((a, b) => calling(b) - calling(a) || !!b.live - !!a.live), holder = p.holder?.id;
    paint(list, [order, holder], () => (order.length ? order.map((x) => agentRow(id, x, '', holder === x.id)) : empty('agents', 'Aucun agent pour l’instant', 'Chaque agent a sa mission et sa conversation. Lance le premier, ou toute une équipe.', button('Ajouter un agent', 'plus', () => go({ project: id, add: true }), 'primary big'))));
  };
  draw();
  return { el: v.el, update: draw };
}

// --- Launching -------------------------------------------------------------------------------------------------
/** The model, the account and the permissions, once the role is known. Empty with an app older than 0.7. */
export function engine(draft, role, redraw) {
  if (!S.models) return [];
  const usual = S.model[S.roles[role]?.visual ? 'visual' : 'code'], model = draft.model ?? usual;
  return [choice([['role', role ? `Selon le rôle : ${S.models[usual] ?? usual}` : 'Selon le rôle'], ...Object.entries(S.models).filter(([k]) => k !== 'chatgpt' || S.chatgpt)], draft.model ?? 'role', (v) => { draft.model = v === 'role' ? undefined : v; redraw(); }, 'Modèle'),
    S.accounts.length > 0 && model !== 'chatgpt' && choice([['', 'Compte principal'], ...S.accounts.map((a) => [a.id, a.name])], draft.account ?? S.account, (v) => { draft.account = v; }, 'Compte Claude'),
    can() && S.modes && choice(Object.entries(S.modes), draft.mode ?? S.mode ?? '', (v) => { draft.mode = v; }, 'Permissions')];
}
/** Goes to an agent just started. */
export function enter(project, pane) {
  if (!paneOf({ project, pane: pane.id })) projectOf(project)?.panes.push(pane);
  go({ project, pane: pane.id }, true);
}

const draft = { role: 'general', text: '', team: false }, crew = {}; // kept from one visit to the next
export function newAgent({ project: id }) {
  const body = h('div.flow'), send = h('button.btn.primary.big', { type: 'submit', form: 'new-agent' });
  const head = can() && segments([[false, 'Un agent'], [true, 'Une équipe']], draft.team, (t) => { draft.team = t; draw(); }, 'Un agent ou une équipe');
  const options = (d) => ({ model: d.model, account: d.account, ...(can() && { mode: d.mode }) });
  const total = () => Object.values(crew).reduce((a, b) => a + b, 0);
  const label = () => { send.textContent = !draft.team ? 'Lancer l’agent' : total() ? `Lancer ${plural(total(), 'agent', 'agents')}` : 'Choisis au moins un agent'; send.disabled = draft.team && !total(); };
  /** One after the other: one that fails does not stop the rest. */
  const launch = async (counts, accounts = {}) => {
    let started = 0;
    for (const [role, n] of Object.entries(counts)) for (let i = 0; i < n; i++) try { await call('start', id, role, '', { ...options(draft), account: accounts[role] ?? draft.account }); started++; } catch { /* shown */ }
    if (started) { toast(started > 1 ? `${started} agents lancés` : 'Agent lancé'); go({ project: id }, true); }
  };
  const alone = () => {
    const choices = h('div.choices'), redraw = () => fill(choices, engine(draft, draft.role, redraw));
    redraw();
    return [choice(Object.entries(S.roles).map(([k, r]) => [k, `${r.label} : ${r.hint}`]), draft.role, (v) => { draft.role = v; redraw(); }, 'Rôle'),
      h('textarea', { rows: 4, placeholder: 'Que doit-il faire ?', 'aria-label': 'Mission de l’agent', oninput: (e) => { draft.text = e.target.value; } }, draft.text), choices];
  };
  const crewed = () => {
    const choices = h('div.choices'), redraw = () => fill(choices, engine(draft, null, redraw)), keep = button('Garder cette équipe', 'check', act(async () => {
      const name = await promptBox('Garder cette équipe', 'Nom de l’équipe', '', 'Garder');
      if (!name) return;
      const chosen = Object.fromEntries(Object.entries(crew).filter(([, n]) => n));
      S.presets = await call('savePresets', [...(S.presets ?? []), { name, counts: chosen, accounts: draft.account === undefined ? {} : Object.fromEntries(Object.keys(chosen).map((k) => [k, draft.account])) }]);
      toast('Équipe gardée'); draw();
    }), 'ghost');
    const seen = () => { keep.hidden = !total(); label(); };
    redraw(); seen();
    const describe = (pr) => Object.entries(pr.counts).filter(([, n]) => n).map(([k, n]) => `${n} ${S.roles[k]?.label ?? k}`).join(', ');
    return [S.presets?.length > 0 && h('section', {}, h('h2', {}, 'Tes équipes'), S.presets.map((pr, i) => h('div.agent', {}, h('span', {}, h('strong', {}, pr.name), h('small', {}, describe(pr))),
      button('', 'trash', act(async () => { if (await confirmBox(`Supprimer l’équipe ${pr.name} ?`, 'Les agents déjà lancés continuent.', 'Supprimer')) { S.presets = await call('savePresets', S.presets.filter((_, j) => j !== i)); draw(); } }), 'ghost', { title: `Supprimer l’équipe ${pr.name}` }), button('Lancer', 'play', act(() => launch(pr.counts, pr.accounts)), 'primary')))),
    h('section', {}, h('h2', {}, 'Compose ton équipe'), Object.entries(S.roles).map(([k, r]) => {
      const n = h('output', {}, String(crew[k] ?? 0)), step = (d) => { crew[k] = Math.min(6, Math.max(0, (crew[k] ?? 0) + d)); n.textContent = crew[k]; seen(); };
      return h('div.agent.crew', {}, h('span', {}, h('strong', {}, r.label), h('small', {}, r.hint)), h('div.stepper', {}, h('button', { type: 'button', onclick: () => step(-1), 'aria-label': `Moins de ${r.label}` }, '−'), n, h('button', { type: 'button', onclick: () => step(1), 'aria-label': `Plus de ${r.label}` }, '+')));
    }), keep), choices];
  };
  const draw = () => { fill(body, draft.team && can() ? crewed() : alone()); label(); };
  const v = page({ title: 'Nouvel agent', sub: projectOf(id).name, body: h('form.flow', { id: 'new-agent', onsubmit: async (e) => {
    e.preventDefault();
    if (send.disabled) return;
    send.disabled = true;
    try {
      if (draft.team && can()) return await launch(crew);
      const pane = await call('start', id, draft.role, draft.text, options(draft));
      draft.text = '';
      enter(id, pane);
    } catch { /* shown */ } finally { label(); }
  } }, head, body), dock: h('div.dock', {}, send) });
  draw();
  return { el: v.el };
}

/** Whom an agent that reached its limit may be handed to. */
export async function handOver(id, pane) {
  const others = [...(S.accounts?.length ? [{ id: '', name: 'Compte principal' }, ...S.accounts].filter((a) => a.id !== (pane.account ?? '')) : []), ...(S.chatgpt ? [{ id: 'chatgpt', name: 'ChatGPT' }] : [])];
  if (!others.length) return toast('Aucun autre compte n’est branché. Ajoutes-en un dans les réglages du PC.', true);
  return actions('Continuer avec…', others.map((a) => [a.name, 'redo', async () => enter(id, await call('handOver', id, pane.id, a.id))]));
}
