// The dialogs of the page, closed by the phone's own Back, and small pieces shared by the screens.
import { h, fill, icon, button, toast } from './util.js';
import { layer } from './shell.js';

export * from './util.js';

/** Opens a sheet at the bottom of the screen; resolves with the value passed to close(), or undefined when dismissed. */
export function modal(build, cls = '') {
  return new Promise((resolve) => {
    const dlg = h('dialog.sheet', { class: cls });
    let over = false;
    const end = (v) => { if (over) return; over = true; dlg.close(); dlg.remove(); resolve(v); };
    const free = layer(() => end());
    const close = (v) => { if (over) return; free(); end(v); };
    dlg.append(...[build(close)].flat(Infinity).filter(Boolean));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    dlg.addEventListener('click', (e) => { if (e.target === dlg) { const r = dlg.getBoundingClientRect(); if (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right) close(); } });
    document.getElementById('layer').append(dlg);
    dlg.showModal();
  });
}
export const confirmBox = (title, text, yes, danger = true) => modal((close) => [
  h('h2', {}, title), h('p.muted', {}, text),
  h('div.row.stretch', {}, button('Annuler', null, () => close(false)), button(yes, null, () => close(true), danger ? 'primary red' : 'primary')),
]);
export const promptBox = (title, label, value = '', yes = 'Valider') => modal((close) => {
  const input = h('input', { type: 'text', value, 'aria-label': label, autocapitalize: 'sentences' });
  return h('form', { onsubmit: (e) => { e.preventDefault(); if (input.value.trim()) close(input.value.trim()); } },
    h('h2', {}, title), h('label', {}, label, input),
    h('div.row.stretch', {}, button('Annuler', null, () => close()), h('button.btn.primary', { type: 'submit' }, yes)));
});
/** A list of actions. items: [label, icon, action, danger] or false */
export async function actions(title, items) {
  const pick = await modal((close) => [h('h2', {}, title), h('div.acts', {}, items.filter(Boolean).map((i) => h('button', { type: 'button', class: i[3] ? 'bad' : '', onclick: () => close(i) }, icon(i[1], 20), h('span', {}, i[0]))))]);
  return pick?.[2]();
}

export const choice = (options, value, onchange, label) => h('label.choice', {}, label, h('select', { onchange: (e) => onchange(e.target.value) }, options.map(([k, v]) => h('option', { value: k, selected: k === value }, v))));
/** Two or three choices side by side. */
export function segments(options, value, onchange, label) {
  const el = h('div.segments', { role: 'group', 'aria-label': label });
  const paint = () => fill(el, options.map(([k, v]) => h('button', { type: 'button', 'aria-pressed': String(k === value), onclick: () => { if (k === value) return; value = k; paint(); onchange(k); } }, v)));
  paint();
  return el;
}
/** Runs once per touch: the button waits for the PC, and failures were already shown. */
export const act = (fn) => async (e) => { const b = e.currentTarget; if (b.disabled) return; b.disabled = true; b.classList.add('busy'); try { return await fn(b); } catch { /* shown */ } finally { b.disabled = false; b.classList.remove('busy'); } };
export const empty = (ic, title, text, ...more) => h('div.empty', {}, icon(ic, 44), h('h2', {}, title), text && h('p.muted', {}, text), more);
export const row = (ic, title, detail, onclick, props = {}) => h('button.agent', { type: 'button', onclick, ...props }, typeof ic === 'string' ? icon(ic, 20) : ic, h('span', {}, h('strong', {}, title), detail && h('small', {}, detail)), icon('suite'));
export const loading = (text = 'Chargement…') => h('p.muted.wait', {}, h('i.pulse'), text);
/** Fills a part of the screen only when what it shows changed: a button replaced under the finger misses its touch. */
export function paint(el, key, build) { key = JSON.stringify(key) ?? ''; if (el.shownKey === key) return false; el.shownKey = key; fill(el, build()); return true; }
export const copy = (text, said = 'Copié') => navigator.clipboard.writeText(text).then(() => toast(said), () => toast('Copie impossible.', true));
