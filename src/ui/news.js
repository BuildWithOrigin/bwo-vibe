// What each version changes, for its users. The newest first; a release without its entry fails the tests.
export const NEWS = [
  { version: '0.7.1', items: ['Le bouton « Mettre à jour » s’affiche dès qu’une version sort, même si l’app est déjà ouverte.'] },
  { version: '0.7.0', items: [
    'Depuis le téléphone, regarde les créations des agents, puis accepte-les ou fais-les refaire.',
    'Depuis le téléphone, crée un projet et choisis le modèle et le compte d’un nouvel agent.',
    'Quand un compte Claude atteint sa limite, l’app te dit quand il revient et peut confier la suite à un autre compte ou à ChatGPT.',
    'Après une mise à jour, cette fenêtre te dit ce qui a changé.',
  ] },
  { version: '0.6.1', items: ['Une barre montre le téléchargement des mises à jour.'] },
  { version: '0.6.0', items: ['Lance des agents et réponds-leur depuis ton téléphone : Réglages, puis Téléphone.'] },
  { version: '0.5.1', items: ['L’app suit le thème clair ou sombre de Windows.'] },
  { version: '0.5.0', items: ['Branche plusieurs comptes Claude : chaque agent travaille sur le sien.'] },
];
