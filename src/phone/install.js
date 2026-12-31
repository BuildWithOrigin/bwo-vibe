// A page that behaves like an app: its icon on the home screen, opened without network, and notices.
import { h, fill, button, toast, modal, act, copy } from './ui.js';
import { S, IPHONE, INSTALLED } from './state.js';
import { ask, call, theSecret } from './net.js';
import { offerReload } from './shell.js';

const ANDROID = /Android/i.test(navigator.userAgent), canWork = 'serviceWorker' in navigator, canNotify = canWork && 'PushManager' in window && 'Notification' in window;
let worker = Promise.resolve(null);
export function startWorker() {
  if (!canWork) return;
  const had = !!navigator.serviceWorker.controller;
  worker = navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(() => navigator.serviceWorker.ready).catch(() => null);
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) offerReload(); });
  document.addEventListener('visibilitychange', async () => { if (!document.hidden) (await worker)?.update().catch(() => {}); });
}

// --- The icon ----------------------------------------------------------------------------------------------
let offer = null; const boxes = new Set();
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offer = e; for (const draw of boxes) draw(); });
addEventListener('appinstalled', () => { offer = null; for (const draw of boxes) draw(); toast('BWO Vibe est sur ton écran d’accueil'); });
/** Nothing once installed, nor where it cannot be. */
export function installBox() {
  if (INSTALLED) return null;
  const box = h('section.install');
  const draw = () => {
    box.hidden = !(offer || IPHONE || ANDROID);
    fill(box, h('p', {}, h('strong', {}, 'Installe BWO Vibe'), h('small', {}, 'En plein écran, avec son icône, comme une vraie app.')), button('Installer', 'plus', act(async () => {
      if (offer) { const o = offer; offer = null; o.prompt(); await o.userChoice; return draw(); }
      return IPHONE ? onIphone() : modal((close) => [h('h2', {}, 'Installer l’app'), h('p', {}, 'Ouvre le menu ⋮ du navigateur, puis « Ajouter à l’écran d’accueil » ou « Installer l’application ».'), h('div.row.stretch', {}, button('Compris', null, () => close(), 'primary'))]);
    })));
  };
  boxes.add(draw); draw();
  return box;
}
/** Safari installs from its own menu, and only allows notices to a page put on the home screen. */
function onIphone() {
  const secret = theSecret();
  if (secret) history.replaceState(history.state, '', `/#${secret}`); // the icon opens this address
  return modal((close) => [h('h2', {}, 'Une étape sur iPhone'), h('ol', {}, ['Touche le bouton Partager de Safari.', 'Choisis « Sur l’écran d’accueil ».', 'Ouvre BWO Vibe depuis sa nouvelle icône.'].map((t) => h('li', {}, t))),
    secret && h('p.muted', {}, 'Si l’icône demande un code, copie-le ici, puis colle-le là-bas. Ce code donne la main sur ton PC : ne l’envoie à personne.'),
    h('div.row.stretch', {}, secret && button('Copier le code', 'link', () => copy(secret, 'Code copié')), button('Compris', null, () => close(), 'primary'))]);
}

// --- Notices ---------------------------------------------------------------------------------------------------
const subscribed = async () => (await worker)?.pushManager?.getSubscription();
const keyOf = (s) => btoa(String.fromCharCode(...new Uint8Array(s.options.applicationServerKey))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
async function subscribe() {
  const w = await worker;
  if (!w) throw new Error('ce navigateur ne le permet pas');
  return ask('subscribe', (await w.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: S.push })).toJSON());
}
/** The PC may have forgotten this phone (new code), or be another one. */
export async function keepSubscribed() {
  try {
    const s = S.push && canNotify && await subscribed();
    if (!s) return;
    if (keyOf(s) !== S.push) await s.unsubscribe();
    await subscribe();
  } catch { /* asked for again by the button */ }
}
/** Before the PC is forgotten. */
export async function stopNotices() {
  const s = canNotify && await subscribed().catch(() => null);
  if (!s) return;
  await ask('unsubscribe').catch(() => {});
  await s.unsubscribe().catch(() => {});
}
export function notices() {
  const box = h('section.install');
  const show = async () => {
    const on = canNotify && Notification.permission === 'granted' && await subscribed();
    box.hidden = !canNotify && !(IPHONE && !INSTALLED);
    if (on) return fill(box, h('p', {}, h('strong', {}, 'Notifications'), h('small', {}, 'Activées sur ce téléphone.')), button('Désactiver', 'x', act(async () => { await call('unsubscribe'); await on.unsubscribe(); show(); }), 'ghost'));
    if (canNotify && Notification.permission === 'denied') return fill(box, h('p.muted', {}, 'Les notifications de BWO Vibe sont bloquées dans les réglages de ton téléphone ou du navigateur.'));
    fill(box, h('p', {}, h('strong', {}, 'Notifications'), h('small', {}, 'Pour savoir quand un agent a besoin de toi.')), button('Activer', 'cloche', canNotify ? act(turnOn) : onIphone));
  };
  const turnOn = async () => {
    try { if (await Notification.requestPermission() === 'granted') await subscribe(); } catch (err) { toast(`Impossible d’activer les notifications : ${err.message}`, true); }
    show();
  };
  show();
  return box;
}
