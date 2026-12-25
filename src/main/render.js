import { BrowserWindow, session } from 'electron';
import { fileURLToPath } from 'node:url';
import { inside } from './store.js';

const roots = new Map(); // web contents id -> project folder
let guarded;
/** A rendered page only reads its own project: no other file, no network. */
function guard() {
  if (guarded) return;
  guarded = session.fromPartition('rendu');
  guarded.setPermissionRequestHandler((_w, _p, answer) => answer(false));
  guarded.webRequest.onBeforeRequest((d, done) => {
    let ok = /^(data|blob|about):/.test(d.url);
    if (d.url.startsWith('file:')) try { inside(roots.get(d.webContentsId), fileURLToPath(d.url)); ok = true; } catch { /* refused */ }
    done({ cancel: !ok });
  });
}

/** Renders a local HTML page to PNG in a hidden, sandboxed window. whole: as tall as the page, within reason. */
export async function renderHtml(root, file, width, height, transparent, whole) {
  guard();
  const win = new BrowserWindow({ show: false, width: 800, height: 600, webPreferences: { offscreen: true, sandbox: true, partition: 'rendu' } });
  const cdp = win.webContents.debugger, { id } = win.webContents;
  roots.set(id, root);
  let timer;
  const timeout = new Promise((_, no) => { timer = setTimeout(() => no(new Error('La page met trop de temps à s’afficher.')), 30000); });
  try {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    return await Promise.race([timeout, (async () => {
      // The size override hangs on a window that never loaded anything.
      await win.loadURL('about:blank');
      cdp.attach('1.3');
      // Exact output size whatever the screen's scaling.
      await cdp.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      if (transparent) await cdp.sendCommand('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
      await win.loadFile(file);
      await win.webContents.executeJavaScript('Promise.all([document.fonts.ready, ...[...document.images].map((i) => i.decode().catch(() => {}))]).then(() => new Promise((r) => setTimeout(r, 300)))');
      if (whole) {
        height = Math.min(4096, Math.max(height, await win.webContents.executeJavaScript('document.documentElement.scrollHeight')));
        await cdp.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      }
      const { data } = await cdp.sendCommand('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width, height, scale: 1 }, captureBeyondViewport: true });
      return Buffer.from(data, 'base64');
    })()]);
  } finally { clearTimeout(timer); roots.delete(id); win.destroy(); }
}
