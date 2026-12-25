// Updates from the public GitHub releases: downloaded in the background, installed when the user asks.
import fs from 'node:fs';
import { app } from 'electron';
import updater from 'electron-updater';

const { autoUpdater } = updater;
export const update = { state: 'aucune', version: null, percent: 0 }; // aucune | telechargement | prete
let onChange = () => {};
const set = (state, version = null, percent = 0) => { Object.assign(update, { state, version, percent }); onChange({ ...update }); };

const check = async () => {
  const found = await autoUpdater.checkForUpdates();
  found?.downloadPromise?.catch(() => {}); // reported by the 'error' event
};
const quietly = () => { check().catch(() => {}); }; // offline: next time

export function watchUpdates(listener) {
  if (!app.isPackaged) return;
  onChange = listener;
  // The installer removes the old version first: never start it unseen while the user closes the app or the PC.
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.on('update-available', ({ version }) => { if (update.state !== 'prete' || update.version !== version) set('telechargement', version); });
  autoUpdater.on('download-progress', ({ percent }) => { percent = Math.floor(percent); if (update.state === 'telechargement' && percent !== update.percent) set('telechargement', update.version, percent); });
  autoUpdater.on('update-downloaded', ({ version }) => set('prete', version));
  // A failed download also throws away the installer that was ready.
  autoUpdater.on('error', () => { if (update.state === 'telechargement' || !autoUpdater.installerPath) set('aucune'); });
  quietly();
  setInterval(() => { if (update.state !== 'telechargement') quietly(); }, 10 * 60e3);
}

export async function checkUpdate() {
  if (!app.isPackaged) throw new Error('Les mises à jour ne marchent que dans l’app installée.');
  if (update.state === 'aucune') await check().catch(() => { throw new Error('Impossible de vérifier les mises à jour. Es-tu connecté à Internet ?'); });
  return { ...update };
}

/** An antivirus may have removed the installer: closing the app would then lose it for nothing. */
export function assertInstaller() {
  if (autoUpdater.installerPath && fs.existsSync(autoUpdater.installerPath)) return;
  set('aucune');
  quietly();
  throw new Error('Le fichier de mise à jour a disparu. Il se télécharge à nouveau.');
}

/** Closes the app, installs without a question, and opens the new version. */
export const installUpdate = () => autoUpdater.quitAndInstall(true, true);
