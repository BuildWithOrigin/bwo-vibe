// What a creation looks like: small in the lists, whole in its page, and full screen under the fingers.
import { h, fill, icon, button, weight } from './ui.js';
import { ask } from './net.js';
import { layer } from './shell.js';
import { can, isPage, isSolid } from './state.js';

const keyOf = (p, a) => `${p} ${a.path} ${a.current ?? ''} ${a.mtime ?? ''}`;
/** A map that forgets what was used longest ago. */
class Recent extends Map {
  constructor(max) { super(); this.max = max; }
  get(k) { const v = super.get(k); if (v !== undefined) { this.delete(k); super.set(k, v); } return v; }
  set(k, v) { super.set(k, v); if (this.size > this.max) this.delete(this.keys().next().value); return this; }
}
const kept = (map, key, read) => {
  let v = map.get(key);
  if (!v) { map.set(key, v = read()); v.catch(() => { if (map.get(key) === v) map.delete(key); }); }
  return v;
};
const near = (el, fn, margin = '250px') => { const io = new IntersectionObserver((seen) => { if (seen.some((e) => e.isIntersecting)) { io.disconnect(); fn(); } }, { rootMargin: margin }); io.observe(el); };

// --- Small ---------------------------------------------------------------------------------------------------
// A project may show hundreds of them: only those near the screen are asked for, a few at a time, the last seen first. The box has its size from the start (phone.css).
const thumbs = new Recent(500), shapes = new Map(), waiting = new Set(), JOBS = 4; // shapes: width / height, by creation
let running = 0;
const watcher = new IntersectionObserver((seen) => { for (const { target, isIntersecting } of seen) { target.near = isIntersecting; if (isIntersecting) { waiting.delete(target); waiting.add(target); } } next(); }, { rootMargin: '300px' });
function next() {
  for (const box of [...waiting].reverse()) {
    if (running >= JOBS) return;
    waiting.delete(box);
    if (!box.near || !box.isConnected) continue; // passed by too fast: asked for when it comes back
    running++;
    box.read().then(() => watcher.unobserve(box), () => { box.failed = true; }).finally(() => { running--; next(); });
  }
}
/** After a cut: those that failed are tried again. */
export function retryThumbs() { for (const box of document.querySelectorAll('.ph')) if (box.failed) { box.failed = false; if (box.near) waiting.add(box); } next(); }
export function thumb(p, a, rev) {
  const box = h('div.ph', {}, icon(a.kind, 28));
  if (!can() || a.kind === 'son' || a.kind === 'video') return box;
  const key = `${keyOf(p, a)} ${rev ?? ''}`, known = thumbs.get(key);
  const show = async (src) => {
    if (!src) return; // nothing to see: the icon stays
    const img = h('img', { src, alt: '', draggable: 'false' });
    await img.decode();
    if (!rev && !isPage(a)) shapes.set(keyOf(p, a), img.naturalWidth / img.naturalHeight);
    fill(box, img);
  };
  if (typeof known === 'string') { fill(box, h('img', { src: known, alt: '', draggable: 'false' })); return box; } // at once, without a blink
  box.read = async () => { const src = await ask('thumb', p, a.path, ...(rev ? [rev] : [])); thumbs.set(key, src); await show(src).catch(() => {}); };
  watcher.observe(box);
  return box;
}
const thumbOf = (p, a) => { const src = thumbs.get(`${keyOf(p, a)} `); return typeof src === 'string' ? src : null; };

// --- Whole files -------------------------------------------------------------------------------------------------
const pictures = new Recent(8), files = new Recent(5);
export const pictureOf = (p, a) => kept(pictures, keyOf(p, a), () => ask('picture', p, a.path));
const MIME = { wav: 'audio/wav', mp3: 'audio/mpeg', ogg: 'audio/ogg', flac: 'audio/flac', mp4: 'video/mp4', webm: 'video/webm' };
const extOf = (rel) => rel.split('.').pop().toLowerCase();
/** Reads a file of the project, piece by piece. progress (0..1) */
async function read(p, rel, progress = () => {}) {
  const parts = [];
  for (let at = 0; at !== null && at !== undefined;) {
    const { size, data, next: then } = await ask('piece', p, rel, at);
    parts.push(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
    at = then;
    progress(at ? at / size : 1);
  }
  return new Blob(parts, { type: MIME[extOf(rel)] ?? '' });
}
const fileOf = (p, a, progress) => kept(files, keyOf(p, a), () => read(p, a.path, progress).then((b) => URL.createObjectURL(b)));

/** The creation in its page. It never keeps the finger: touching it opens it full screen, sliding on it scrolls the page. foot (close) -> what stays under the thumb there */
export function preview(p, a, foot) {
  const box = h('div.shot', { class: `k-${a.kind}` }), key = keyOf(p, a);
  if (a.kind === 'son' || a.kind === 'video') return player(box, p, a);
  const big = h('button.shot-open', { type: 'button', 'aria-label': `Voir ${a.name} en grand`, onclick: () => full(p, a, foot) });
  const hint = () => h('span.shot-hint', {}, icon(isSolid(a) && can() ? a.kind : 'max', 15), isSolid(a) && can() ? 'Tourner autour' : isPage(a) ? 'Voir la page en grand' : 'Agrandir');
  // Its place is kept from the start: what is known of its shape, or the usual one of its kind.
  const ratio = shapes.get(key) ?? { miniature: 16 / 9, icone: 1, image: 1, interface: 16 / 9 }[a.kind] ?? 4 / 3, small = thumbOf(p, a);
  const shape = (r) => { big.style.aspectRatio = r; big.style.setProperty('--ratio', r); };
  shape(ratio);
  const show = async () => {
    fill(big, small && h('img.soft', { src: small, alt: '' }), h('small', {}, h('i.pulse'), 'Chargement…'));
    try {
      const img = h('img', { src: await pictureOf(p, a), alt: a.name, draggable: 'false' });
      await img.decode().catch(() => {});
      if (img.naturalWidth) { const r = img.naturalWidth / img.naturalHeight; shapes.set(key, r); shape(r); }
      fill(big, img, hint());
    } catch (e) { fill(big, h('small', {}, e.message), isSolid(a) && can() ? hint() : h('small.again', {}, 'Toucher pour réessayer')); if (!isSolid(a) || !can()) retry(); }
  };
  const retry = () => { big.addEventListener('click', (e) => { e.stopImmediatePropagation(); show(); }, { once: true, capture: true }); };
  box.append(big);
  if (pictures.get(key)) show(); else near(box, show, '600px');
  return box;
}
function player(box, p, a) {
  const start = async () => {
    const say = h('small', {}, h('i.pulse'), 'Chargement…');
    fill(box, icon(a.kind, 40), say);
    try {
      const src = can() ? await fileOf(p, a, (k) => { say.textContent = `Chargement… ${Math.round(k * 100)} %`; }) : await pictureOf(p, a);
      fill(box, a.kind === 'son' ? [icon('son', 40), h('audio', { src, controls: true })] : h('video', { src, controls: true, playsInline: true }));
    } catch (e) { fill(box, icon(a.kind, 40), h('small', {}, e.message), button('Réessayer', 'redo', start)); }
  };
  if (files.get(keyOf(p, a)) || (a.kind === 'son' && !(a.size > 3e6))) near(box, start); // the rest weighs on a phone plan
  else fill(box, icon(a.kind, 40), button(`Charger${a.size ? ` (${weight(a.size)})` : ''}`, 'play', start));
  return box;
}

// --- Full screen ---------------------------------------------------------------------------------------------------
export function full(p, a, foot) {
  const area = h('div.full-area'), says = h('p.full-say', { role: 'status' });
  let live = null, over = false;
  const end = () => { if (over) return; over = true; live?.destroy(); el.remove(); };
  const free = layer(end), close = () => { free(); end(); };
  const el = h('div.full', { role: 'dialog', 'aria-modal': 'true', 'aria-label': a.name }, h('header.top', {}, button('', 'x', close, 'ghost', { title: 'Fermer' }), h('div.titles', {}, h('strong', {}, a.name))), area, foot?.(close));
  document.getElementById('app').append(el);
  el.querySelector('button').focus({ preventScroll: true });
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });

  const picture = async (why) => {
    fill(area, says); says.textContent = 'Chargement…';
    try {
      const img = h('img', { src: await pictureOf(p, a), alt: a.name, draggable: 'false' });
      await img.decode();
      if (over) return;
      fill(area, img, why && h('small.full-why', {}, why));
      live = zoomable(area, img, isPage(a));
    } catch (e) { says.textContent = e.message; }
  };
  const solid = async () => {
    fill(area, says); says.textContent = 'Chargement…';
    try {
      const [{ viewer }, url] = await Promise.all([import('./viewer.js'), fileOf(p, a, (k) => { says.textContent = `Chargement… ${Math.round(k * 100)} %`; })]);
      if (over) return;
      area.replaceChildren();
      live = viewer(area, url, a.kind, {
        ext: extOf(a.path), texture: async (rel) => URL.createObjectURL(await read(p, rel)),
        failed: (e) => { console.warn(e); live?.destroy(); live = null; if (!over) picture('La vue 3D ne marche pas ici : voici une image.'); },
      });
    } catch { if (!over) picture('La vue 3D n’a pas pu être chargée : voici une image.'); }
  };
  if (isSolid(a) && can()) solid(); else picture();
  return close;
}

/** Fingers on a picture: one moves it (with its impulse), two zoom, a double tap zooms there. tall: as wide as the screen, and slid from top to bottom. */
export function zoomable(area, img, tall) {
  let k = 1, x = 0, y = 0, min = 1, raf = 0, vx = 0, vy = 0, last = 0, tap = 0, moved = false;
  const W = img.naturalWidth, H = img.naturalHeight, fingers = new Map();
  const size = () => [area.clientWidth, area.clientHeight];
  const keep = () => { // the picture never leaves the screen; smaller than it, it stays in the middle
    const [w, hh] = size(), iw = W * k, ih = H * k;
    x = iw <= w ? (w - iw) / 2 : Math.min(0, Math.max(w - iw, x));
    y = ih <= hh ? (hh - ih) / 2 : Math.min(0, Math.max(hh - ih, y));
  };
  const show = () => { keep(); img.style.transform = `translate(${x}px, ${y}px) scale(${k})`; };
  const fit = () => { const [w, hh] = size(); min = tall ? w / W : Math.min(w / W, hh / H); if (tall && min * H < hh / 3) min = Math.min(w / W, hh / H); };
  const reset = () => { fit(); k = min; x = y = 0; show(); };
  const zoom = (to, cx, cy) => { to = Math.min(Math.max(min * 6, 2), Math.max(min, to)); x = cx - ((cx - x) * to) / k; y = cy - ((cy - y) * to) / k; k = to; show(); };
  const glide = () => { cancelAnimationFrame(raf); let t = performance.now(); const run = (now) => { const dt = now - t; t = now; x += vx * dt; y += vy * dt; const f = 0.996 ** dt; vx *= f; vy *= f; show(); if (Math.hypot(vx, vy) > 0.02) raf = requestAnimationFrame(run); }; raf = requestAnimationFrame(run); };
  const at = (e) => { const r = area.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const down = (e) => { cancelAnimationFrame(raf); fingers.set(e.pointerId, at(e)); try { area.setPointerCapture(e.pointerId); } catch { /* already gone */ } vx = vy = 0; last = performance.now(); if (fingers.size === 1) moved = false; };
  const move = (e) => {
    const from = fingers.get(e.pointerId);
    if (!from) return;
    const to = at(e), now = performance.now();
    if (fingers.size === 1) {
      const dx = to[0] - from[0], dy = to[1] - from[1], dt = Math.max(1, now - last);
      x += dx; y += dy; vx = 0.7 * (dx / dt) + 0.3 * vx; vy = 0.7 * (dy / dt) + 0.3 * vy;
      if (Math.hypot(dx, dy) > 2) moved = true;
      show();
    } else {
      const other = [...fingers].find(([id]) => id !== e.pointerId)[1], d0 = Math.hypot(from[0] - other[0], from[1] - other[1]), d1 = Math.hypot(to[0] - other[0], to[1] - other[1]);
      x += (to[0] - from[0]) / 2; y += (to[1] - from[1]) / 2;
      moved = true;
      zoom((k * d1) / (d0 || 1), (to[0] + other[0]) / 2, (to[1] + other[1]) / 2);
    }
    last = now;
    fingers.set(e.pointerId, to);
  };
  const lift = (e) => {
    if (!fingers.delete(e.pointerId) || fingers.size) { vx = vy = 0; return; }
    const now = performance.now();
    if (now - last < 60 && Math.hypot(vx, vy) > 0.05) return glide();
    if (moved || e.type === 'pointercancel') return;
    if (now - tap < 320) { tap = 0; if (k > min * 1.05) reset(); else zoom(Math.max(min * 2.5, tall ? 0 : 1), ...at(e)); } else tap = now;
  };
  area.classList.add('zoom');
  area.addEventListener('pointerdown', down); area.addEventListener('pointermove', move); area.addEventListener('pointerup', lift); area.addEventListener('pointercancel', lift);
  area.addEventListener('wheel', (e) => { e.preventDefault(); if (e.ctrlKey || !tall) zoom(k * Math.exp(-e.deltaY / 300), ...at(e)); else { y -= e.deltaY; show(); } }, { passive: false });
  const ro = new ResizeObserver(() => { const was = k === min; fit(); if (was) k = min; show(); });
  reset(); ro.observe(area);
  return { destroy() { cancelAnimationFrame(raf); ro.disconnect(); }, get state() { return { k, x, y, min }; } };
}
