# BWO Vibe

L'application Windows d'[Origin](https://www.buildwithorigin.fr) pour créer des jeux Roblox avec plusieurs agents Claude Code ou ChatGPT.

- **Agents** : une équipe de Claude Code et de ChatGPT (Codex), chacun dans son terminal, avec un rôle (codeur, artiste 3D, VFX, graphiste, interfaces, miniatures, testeur). Claude fait le code, la 3D et les effets ; ChatGPT fait les images, les interfaces et la charte graphique. Tout se change dans les réglages, où tu peux aussi brancher plusieurs comptes Claude : chaque agent travaille sur le sien.
- **Atelier et assets** : commande une charte graphique, une miniature, un modèle 3D, un effet ou une interface, regarde le résultat, valide-le ou demande de le refaire.
- **Mon jeu** : relie Roblox Studio, envoie le code avec Rojo, lance un test, lis la console.
- **Téléphone** : scanne un code dans les réglages, puis lance des agents, commande des créations, valide-les, écris tes notes et vois ton jeu d’où tu veux. Il te prévient quand un agent a besoin de toi. Le PC reste allumé, avec l’app ouverte.
- **Équipe** : invite tes amis sur un projet. Tu choisis les notes et les fichiers (images, vidéos, sons, modèles 3D) que tu partages, et chacun voit ce que font les agents des autres. Le code n’est pas partagé, et le projet doit être ouvert sur le PC qui le partage.
- **Carte, notes, historique** : la structure du jeu, tes documents, et un retour en arrière possible.

**[Télécharger](https://github.com/BuildWithOrigin/bwo-vibe/releases/latest/download/BWO-Vibe-Setup.exe)** · [Documentation](https://vibe.buildwithorigin.fr/docs/installation)

Il faut Windows 10 ou 11 (64 bits) et [Claude Code](https://code.claude.com/docs/en/setup) avec un abonnement Claude payant ou un compte Console (le compte gratuit ne suffit pas). Pour des agents ChatGPT, il faut [Codex](https://learn.chatgpt.com/docs/codex/cli) et un compte ChatGPT payant (une clé API OpenAI marche aussi, mais sans la génération d'images) ; Claude Code devient alors facultatif. Les mises à jour suivantes se téléchargent toutes seules et s'installent en un clic.

## Développer

```
npm install
npm start
npm test
npm run dist    # crée dist/BWO-Vibe-Setup.exe
```

`src/main` : processus principal. `src/ui` : interface, sans framework. `template` : point de départ des nouveaux jeux.

### Le relais du téléphone

`relay` (Cloudflare Workers) sert la page du téléphone (`src/phone`) et fait passer les messages entre elle et le PC. Ils sont chiffrés avec le secret du QR code, que le relais ne reçoit jamais. La page vient du même serveur : c’est à lui qu’il faut faire confiance pour elle.

```
cd relay
npm install
npm run dev       # puis lancer l’app avec BWO_RELAY=http://localhost:8787
npm run deploy    # après un changement de relay/ ou de src/phone/
```

## Publier une version

```
npm version patch
git push --follow-tags
```

GitHub Actions teste, construit l'installateur et publie la version. Les apps déjà installées la proposent à leur prochaine vérification (au lancement, puis toutes les 4 heures).

## Licence

© Origin. Le code est public pour être consulté ; aucune licence de réutilisation n'est accordée pour l'instant.
Les bibliothèques et polices incluses gardent leur propre licence.

BWO Vibe est indépendant de Roblox Corporation, d'Anthropic et d'OpenAI. Roblox, Claude et ChatGPT sont des marques de leurs propriétaires.
