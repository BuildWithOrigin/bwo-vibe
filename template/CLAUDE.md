# __NAME__

Jeu Roblox. BWO Vibe envoie ces fichiers dans Roblox Studio selon `default.project.json` (format Rojo).

- `src/server/` → ServerScriptService.Server : logique du jeu. `init.server.luau` charge chaque module du dossier et appelle son `start()`.
- `src/client/` → StarterPlayerScripts.Client : interface et contrôles. Même principe avec `init.client.luau`.
- `src/shared/` → ReplicatedStorage.Shared : code et données communs. `Vfx.luau` joue les effets de `src/shared/vfx/*.json`.
- `art/` : miniatures, icônes, modèles, sons et leurs scripts source. `notes/` : documents de conception.

Règles :
- Luau `--!strict`. Le serveur décide ; tout argument reçu d'un RemoteEvent est vérifié (type, bornes, cadence).
- La carte se construit dans Studio et vit dans `build/*.rbxl` : ne régénère jamais ce fichier avec `rojo build`.
- Chaque système commence par `--@systeme Catégorie / Nom`.
