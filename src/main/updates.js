// Updates from the public GitHub releases: downloaded in the background, installed on request or when the app closes.
import { app } from 'electron';
import updater from 'electron-updater';

const { autoUpdater } = updater;
export const update = { state: 'aucune', version: null }; // aucune | telechargement | prete

const check = async () => {
  const found = await autoUpdater.checkForUpdates();
  found?.downloadPromise?.catch(() => {}); // reported by the 'error' event
};

export function watchUpdates(onChange) {
  if (!app.isPackaged) return;
  const set = (state, version) => { Object.assign(update, { state, version }); onChange({ ...update }); };
  autoUpdater.on('update-available', ({ version }) => { if (update.state !== 'prete' || update.version !== version) set('telechargement', version); });
  autoUpdater.on('update-downloaded', ({ version }) => set('prete', version));
  autoUpdater.on('error', () => { if (update.state === 'telechargement') set('aucune', null); });
  const quiet = () => check().catch(() => {}); // offline: next time
  quiet();
  setInterval(quiet, 4 * 3600e3);
}

export async function checkUpdate() {
  if (!app.isPackaged) throw new Error('Les mises à jour ne marchent que dans l’app installée.');
  if (update.state === 'aucune') await check().catch(() => { throw new Error('Impossible de vérifier les mises à jour. Es-tu connecté à Internet ?'); });
  return { ...update };
}

/** Closes the app, installs without a question, and opens the new version. */
export const installUpdate = () => autoUpdater.quitAndInstall(true, true);
