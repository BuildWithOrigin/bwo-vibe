// One agent: its terminal, at the phone's size, and what is said to it.
import { Terminal } from './xterm.mjs';
import { FitAddon } from './addon-fit.mjs';
import { h, fill, button, toast, confirmBox, act, actions, copy } from './ui.js';
import { S, kept, projectOf, paneOf, can } from './state.js';
import { ask, call, tell, isReady } from './net.js';
import { page } from './shell.js';
import { handOver, stateOf, openedBy } from './agents.js';

const KEYS = [['1', '1'], ['2', '2'], ['3', '3'], ['↑', 'haut', 'Haut'], ['↓', 'bas', 'Bas'], ['Entrée', 'entree'], ['Échap', 'echap'], ['Tab', 'tab'], ['⇧ Tab', 'maj-tab', 'Majuscule Tab'], ['←', 'gauche', 'Gauche'], ['→', 'droite', 'Droite'], ['Ctrl C', 'ctrl-c']];
const said = {}; // typed and not sent yet, by agent
export const fontSize = () => Math.min(20, Math.max(8, +kept.get('texte') || 12));

export function agent({ project: id, pane: paneId }) {
  const first = paneOf({ project: id, pane: paneId }), now = () => paneOf({ project: id, pane: paneId }) ?? first;
  const area = h('div.view'), offer = h('div.offer', { hidden: true }), foot = h('div.dock.say-dock');
  let term = null, fit, size = '', timer, ro, live, scroller, over = false, offered = null;
  const input = h('textarea', { rows: 1, 'aria-label': 'Message pour l’agent', oninput: () => { said[paneId] = input.value; } }, said[paneId] ?? '');
  const stay = (b) => { b.addEventListener('pointerdown', (e) => e.preventDefault()); return b; }; // the keyboard stays open
  const send = stay(button('', 'envoyer', act(async () => {
    if (!input.value.trim()) return;
    const sent = await call('say', paneId, input.value, now().state === 'waiting');
    input.value = said[paneId] = '';
    if (sent === 'en attente') toast('L’agent lira ton message à la fin de ce qu’il fait.');
    if (sent === 'tapé') toast('Réponse écrite. Touche Entrée pour l’envoyer.');
    toEnd();
  }), 'primary', { title: 'Envoyer' }));
  const more = () => actions(now().mission || now().name, [
    term && ['Copier ce qui est à l’écran', 'notes', () => copy(visible(), 'Texte copié')],
    now().type === 'claude' && now().live && ['Redémarrer et reprendre', 'redo', () => call('resume', id, paneId)],
    now().type === 'claude' && (S.accounts?.length > 0 || S.chatgpt) && ['Passer la suite à un autre compte', 'agents', () => handOver(id, now())],
    can() && projectOf(id)?.holder?.id === paneId && ['Libérer Studio', 'x', () => call('freeStudio', id).then(() => toast('Studio est libre'))],
    ['Fermer cet agent', 'trash', async () => { if (await confirmBox(`Fermer ${now().name} ?`, 'Son travail en cours s’arrête et sa conversation ne sera plus proposée.', 'Fermer')) await call('close', id, paneId); }, true],
  ]);
  const v = page({ title: '', actions: button('', 'dots', () => more()?.catch(() => {}), 'ghost', { title: 'Actions' }), fixed: [offer, area], dock: foot, cls: 'agent-screen' });

  // --- The terminal ----------------------------------------------------------------------------------------
  const end = button('', 'suite', () => toEnd(), 'to-end', { title: 'Revenir en bas' });
  const toEnd = () => { scroller?.stop(); term?.scrollToBottom(); };
  const visible = () => { const b = term.buffer.active, out = []; for (let i = 0; i < term.rows; i++) out.push(b.getLine(b.viewportY + i)?.translateToString(true) ?? ''); return out.join('\n').trim(); };
  const measure = (force) => {
    if (!term || !isReady() || area.clientHeight < 40) return;
    fit.fit();
    const at = `${term.cols}x${term.rows}`;
    if (at === size && force !== true) return;
    size = at;
    call('watch', paneId, term.cols, term.rows).catch(() => { size = ''; });
  };
  function open() {
    const el = h('div.term');
    fill(area, el, end);
    term = new Terminal({ fontSize: fontSize(), fontFamily: '"Cascadia Mono", ui-monospace, Menlo, Consolas, monospace', theme: { background: '#14110f', foreground: '#eee6de', cursor: '#ff7a1a' }, scrollback: 3000, disableStdin: true }); // the keys are below: a phone's keyboard does not suit a terminal
    term.loadAddon(fit = new FitAddon());
    term.open(el);
    end.hidden = true;
    const t = term, seen = () => { const b = t.buffer.active; end.hidden = b.viewportY >= b.baseY; };
    term.onScroll(seen); term.onRender(seen);
    scroller = scrollWithFinger(el, term, paneId);
    size = '';
    measure();
    ro = new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(measure, 250); });
    ro.observe(el);
  }
  function shut() { ro?.disconnect(); scroller?.stop(); clearTimeout(timer); term?.dispose(); term = null; }

  function draw() {
    const p = now(), holder = projectOf(id)?.holder, rank = (holder?.line ?? []).findIndex((x) => x.id === paneId) + 1;
    v.el.dataset.state = p.state;
    v.head(p.mission || p.name, [p.limit ? 'Limite atteinte' : stateOf(p), holder?.id === paneId && 'pilote Studio', rank > 0 && `attend Studio (n° ${rank})`, p.mission && p.name, openedBy(p)].filter(Boolean).join(' · '));
    if (offered !== !!p.limit) { // stopped by the account's limit: someone else may go on
      offered = !!p.limit;
      offer.hidden = !offered;
      fill(offer, offered && [h('p', {}, p.activity || 'Ce compte a atteint sa limite.'), button('Continuer avec…', 'redo', act(() => handOver(id, now())), 'primary')]);
    }
    input.placeholder = p.type !== 'claude' ? 'Commande' : p.state === 'waiting' ? 'Ta réponse, puis Entrée' : 'Ton message';
    if (live === !!p.live) return;
    live = !!p.live;
    shut();
    fill(foot, live && [h('div.keys', {}, KEYS.map(([label, key, name]) => stay(button(label, null, () => { toEnd(); call('key', paneId, key).catch(() => {}); }, '', { 'aria-label': name ?? label })))), h('div.say', {}, input, send)]);
    foot.hidden = !live;
    if (live) requestAnimationFrame(() => { if (live && !over && !term) open(); });
    else fill(area, h('div.pane-off', {}, h('p', {}, p.type !== 'claude' ? 'Ce terminal est fermé.' : p.started === false ? 'Cet agent n’a pas encore de conversation.' : 'Cet agent est arrêté. Sa conversation est gardée.'), button(p.type === 'claude' ? 'Reprendre' : 'Rouvrir', 'play', act(() => call('resume', id, paneId)), 'primary big')));
  }
  draw();
  return {
    el: v.el,
    update(type, d) {
      if (type === 'screen') { // the whole screen again: whoever was reading higher up stays there
        if (d.paneId !== paneId || !term) return;
        const t = term, b = t.buffer.active, higher = b.baseY - b.viewportY;
        t.reset();
        return t.write(d.screen, () => { if (higher > 0 && term === t) t.scrollLines(-higher); });
      }
      if (type === 'data') { if (d.paneId === paneId) term?.write(d.data); return; }
      if (type === 'taken') {
        if (d.paneId !== paneId) return;
        toast('Le terminal est repris sur le PC.');
        shut();
        return fill(area, h('div.pane-off', {}, h('p', {}, 'Ce terminal est affiché sur le PC.'), button('Le suivre ici', 'terminal', open, 'primary big')));
      }
      if (type === 'sync') measure(true); // the PC forgot who was watching
      draw();
    },
    destroy() { over = true; shut(); tell('unwatch'); },
  };
}

/** A finger slides the lines, and they keep its impulse. */
function scrollWithFinger(el, t, id) {
  let y = 0, rest = 0, speed = 0, at = 0, raf = 0;
  const full = () => t.buffer.active.type === 'alternate'; // the program scrolls by itself, a page at a time
  const by = (px) => {
    const step = full() ? el.clientHeight / 3 : el.clientHeight / t.rows, n = Math.trunc((rest += px) / step);
    if (!n) return;
    rest -= n * step;
    if (full()) ask('key', id, n > 0 ? 'page-bas' : 'page-haut').catch(() => {}); else t.scrollLines(n);
  };
  const stop = () => { cancelAnimationFrame(raf); speed = 0; };
  el.addEventListener('touchstart', (e) => { stop(); y = e.touches[0].clientY; at = e.timeStamp; rest = 0; }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    const to = e.touches[0].clientY, dt = Math.max(1, e.timeStamp - at);
    speed = 0.7 * ((y - to) / dt) + 0.3 * speed;
    by(y - to);
    y = to; at = e.timeStamp;
  }, { passive: true });
  el.addEventListener('touchend', (e) => {
    if (e.timeStamp - at > 80 || full() || Math.abs(speed) < 0.1) return stop();
    let before = performance.now();
    const run = (now) => {
      const dt = now - before, b = t.buffer.active; before = now;
      by(speed * dt);
      speed *= 0.997 ** dt;
      if (Math.abs(speed) > 0.02 && !(speed > 0 && b.viewportY >= b.baseY) && !(speed < 0 && b.viewportY <= 0)) raf = requestAnimationFrame(run);
    };
    raf = requestAnimationFrame(run);
  }, { passive: true });
  return { stop };
}
