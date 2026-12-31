# BWO Vibe

L'application Windows d'[Origin](https://www.buildwithorigin.fr) pour créer des jeux Roblox avec plusieurs agents Claude Code ou ChatGPT.

- **Agents** : une équipe de Claude Code et de ChatGPT (Codex), chacun dans son terminal, avec un rôle (codeur, artiste 3D, VFX, graphiste, interfaces, miniatures, testeur). Claude fait le code, la 3D et les effets ; ChatGPT fait les images, les interfaces et la charte graphique. Tout se change dans les réglages, où tu peux aussi brancher plusieurs comptes Claude : chaque agent travaille sur le sien.
- **Atelier et assets** : commande une charte graphique, une miniature, un modèle 3D, un effet ou une interface, regarde le résultat, puis accepte-le, fais-le refaire, refuse-le ou supprime-le.
- **Mon jeu** : relie Roblox Studio (une fenêtre par projet, les agents y passent chacun leur tour), envoie le code dans Studio à chaque fichier enregistré, lance un test, lis la console, vois les statistiques du jeu publié (joueurs, visites, avis).
- **Téléphone** : une app web à installer sur l’écran d’accueil. Scanne un code dans les réglages, puis fais presque tout ce que tu fais sur le PC : agents, validations, jeu et synchro, assets, notes, historique, équipe. Il te prévient quand un agent a besoin de toi. Le PC reste allumé, avec l’app ouverte.
- **Agents autonomes** : un agent peut ouvrir d’autres agents, Claude ou ChatGPT, et utiliser l’app comme toi dans son projet, selon ses permissions. Publier une image sur Roblox demande toujours ta validation. Les deux se coupent dans les réglages.
- **Claude Desktop** : une fois l’accès activé dans les réglages, il pilote BWO Vibe et voit tous tes projets.
- **Compte** : l’app s’ouvre avec un compte, créé en se connectant avec Discord (pseudo et photo).
- **Équipe** : invite tes amis sur un projet avec leur pseudo Discord. Tu choisis les notes et les fichiers (images, vidéos, sons, modèles 3D) que tu partages, et chacun voit ce que font les agents des autres. Le code n’est pas partagé, et le projet doit être ouvert sur le PC qui le partage.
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

### Le relais : téléphone, équipes et comptes

`relay` (Cloudflare Workers) sert la page du téléphone (`src/phone`) et fait passer les messages entre elle et le PC. Ils sont chiffrés avec le secret du QR code, que le relais ne reçoit jamais. La page vient du même serveur : c’est à lui qu’il faut faire confiance pour elle.

```
cd relay
npm install
npm run dev       # puis lancer l’app avec BWO_RELAY=http://localhost:8787
npm run deploy    # après un changement de relay/ ou de src/phone/
```

`relay/accounts.js` garde les comptes : identifiant, pseudo et photo Discord, équipes, et les jetons Discord (scopes `identify` et `guilds.join`), chiffrés avec `STORE_KEY`. Il donne aux membres d’une équipe le secret de leur salon : contrairement au téléphone, le serveur connaît donc ce secret. Les notes et les fichiers partagés passent chiffrés par le relais et n’y sont pas gardés.

À faire une fois, avant de publier une version de l’app qui demande un compte :

1. Créer une application sur https://discord.com/developers/applications. Dans OAuth2, ajouter la redirection `https://bwo-vibe.bwo-vibe-relay.workers.dev/compte/retour`.
2. Mettre son Client ID dans `DISCORD_ID` (`relay/wrangler.jsonc`).
3. Dans `relay` : `npx wrangler secret put DISCORD_SECRET` (le Client Secret), puis `npx wrangler secret put STORE_KEY` avec le résultat de `node -p "crypto.randomBytes(32).toString('base64url')"`. Changer `STORE_KEY` plus tard rend illisibles les jetons et les équipes déjà gardés. `STATS_KEY`, facultatif, ouvre `/compte/stats` (des totaux, sans aucun nom) à la page `/admin/vibe` du site, qui a la même valeur dans `VIBE_STATS_KEY`.
4. `npm run deploy`.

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
