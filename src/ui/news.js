// What each version changes, for its users. The newest first; a release without its entry fails the tests.
export const NEWS = [
  { version: '0.12.0', items: [
    'Le téléphone fait presque tout ce que fait le PC : reconnecter et relier le jeu, synchroniser le code, lancer un test, lire la console, gérer les assets, l’historique, la carte et l’équipe. Tu peux l’installer comme une app.',
    'Pendant une validation, tu peux aussi refuser ou supprimer une création, ou répondre à tout un lot. L’app passe ensuite à la suivante, et la liste garde sa place même avec beaucoup de créations.',
    'Mon jeu a un bouton « Reconnecter » et dit clairement ce qui bloque : Studio fermé, place changée ou synchro arrêtée.',
    'Un agent peut ouvrir d’autres agents, Claude ou ChatGPT, et reçoit leur compte rendu.',
    'Les agents peuvent utiliser l’app comme toi, dans leur projet. Leurs actions sont notées dans l’Historique. Tu peux couper les deux dans les réglages.',
    'Claude Desktop peut aussi piloter BWO Vibe : à activer dans les réglages.',
  ] },
  { version: '0.11.0', items: [
    'Mon jeu affiche les statistiques de ton jeu publié : joueurs en ligne, visites, avis et favoris. Tes agents peuvent les lire pour te proposer des améliorations.',
  ] },
  { version: '0.10.0', items: [
    'BWO Vibe a des comptes : connecte-toi avec Discord, ton pseudo et ta photo suivent.',
    'Les équipes passent par les comptes : invite un ami avec son pseudo Discord, il accepte depuis son accueil, et tu peux le retirer quand tu veux. Une équipe créée avec un code est à refaire ; ce que tu partageais reste choisi.',
    'Roblox Studio a sa file d’attente : dans un même projet, les agents y passent chacun leur tour, et celui qui attend est prévenu quand Studio est à lui.',
    'Le code arrive dans Studio en direct, sans rien installer : la synchro est dans l’app et remplace Rojo. Tes projets Rojo marchent tels quels.',
    'Chaque projet a sa propre fenêtre Studio : un agent ouvre celle de son projet s’il en a besoin, sans gêner les autres.',
  ] },
  { version: '0.9.0', items: [
    'Fais un jeu avec tes amis : dans le panneau Équipe, partage les notes, images, vidéos, sons et modèles 3D que tu choisis, et vois ce que font leurs agents.',
    'La page du téléphone est réorganisée : ce qui t’attend est en haut, et chaque projet a ses onglets.',
    'Depuis le téléphone, lis et écris les notes de tes projets, et vois ton équipe.',
  ] },
  { version: '0.8.1', items: [
    'Ton téléphone te prévient quand un agent a besoin de toi, a terminé ou s’arrête. Active-le en bas de la page du téléphone.',
    'Depuis le téléphone, vois ce que montre Roblox Studio et commande des créations dans l’Atelier, avec tes photos comme modèle.',
    'Réglages, Comptes Claude : quand un compte atteint sa limite, un autre peut prendre la suite tout seul.',
    'Les outils qui manquent s’installent depuis l’app, et un guide accompagne le premier lancement.',
  ] },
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
