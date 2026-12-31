// Light, dark, or like the phone.
import { kept } from './state.js';

const dark = matchMedia('(prefers-color-scheme: dark)');
export const THEMES = [['auto', 'Automatique'], ['clair', 'Clair'], ['sombre', 'Sombre']];
export const themeKept = () => kept.get('theme') ?? 'auto';
export function showTheme() {
  const t = themeKept(), now = t === 'auto' ? (dark.matches ? 'sombre' : 'clair') : t;
  document.documentElement.dataset.theme = now;
  document.querySelector('meta[name=theme-color]').content = now === 'sombre' ? '#1d1814' : '#faf9f6'; // --page
}
export function setTheme(t) { kept.set('theme', t === 'auto' ? null : t); showTheme(); }
dark.addEventListener('change', showTheme);
showTheme();
