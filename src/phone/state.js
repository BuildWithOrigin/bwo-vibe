// What the page knows of the PC, shared by every screen. Nothing of it is ever written on the phone.
export const S = { line: 'connexion', projects: [], roles: {}, pc: '' };

/** An app on the PC older than 0.12 does less: what it cannot do is hidden. */
export const can = () => (S.api ?? 0) >= 2;
export const projectOf = (id) => S.projects.find((p) => p.id === id);
export const paneOf = ({ project, pane }) => projectOf(project)?.panes.find((x) => x.id === pane);

/** The phone's own settings. Private browsing keeps nothing: the page works all the same. */
export const kept = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* until the page closes */ } },
};
export const IPHONE = 'standalone' in navigator;
export const INSTALLED = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

export const KIND = { miniature: 'Miniatures', icone: 'Icônes', image: 'Images', modele: 'Modèles 3D', vfx: 'Effets', interface: 'Interfaces', charte: 'Charte', animation: 'Animations', son: 'Sons', video: 'Vidéos' };
export const STATUS = { draft: 'Brouillon', review: 'À valider', validated: 'Validé', refused: 'À refaire', rejected: 'Refusé' };
export const isPage = (a) => a.kind === 'interface' || a.kind === 'charte';
export const isSolid = (a) => ['modele', 'animation', 'vfx'].includes(a.kind);

export const plural = (n, one, many) => n > 0 && `${n} ${n > 1 ? many : one}`;
/** Agents that need the user, and creations to judge. */
export const calling = (x) => x.state === 'waiting' || !!x.limit;
export const hasTeam = () => S.notes;
