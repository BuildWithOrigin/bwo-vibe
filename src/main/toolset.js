// MCP tools given to the agents. Everything they show lands in the Assets tab.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { inside } from './store.js';
import * as assets from './assets.js';
import { studio, findStudio, openStudio } from './studio.js';
import { imageUrl } from './server.js';
import { renderHtml } from './render.js';
import { gameStats } from './stats.js';

const obj = (properties, required = []) => ({ type: 'object', properties, required });
const str = (description) => ({ type: 'string', description });

export async function linkedStudio(project) {
  const s = await findStudio(project);
  if (!s) throw new Error("Aucune place Roblox Studio ouverte n'est reliée à ce projet (onglet « Mon jeu »).");
  return s;
}

export async function shootStudio(project, camera = {}) {
  const target = await linkedStudio(project);
  const playing = target.mode === 'Play';
  const { image, text } = await studio.call('screen_capture', { studio_id: target.id, capture_id: `ScreenCapture_${Date.now() % 1e6}`, datamodel_type: playing ? 'Client' : 'Edit', ...camera }, 60000);
  if (!image) throw new Error(text || 'Studio n’a pas renvoyé d’image. Sa fenêtre doit être visible.');
  return image;
}

export async function captureStudio(project, out, camera) {
  if (!/\.(png|jpe?g)$/i.test(out)) throw new Error('Le fichier de sortie doit être une image .png');
  const image = await shootStudio(project, camera);
  const abs = inside(project.dir, out.replace(/\.[^.]+$/, image.mimeType === 'image/jpeg' ? '.jpg' : '.png'));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, Buffer.from(image.data, 'base64'));
  return path.relative(project.dir, abs);
}

/** Sends an accepted image to Roblox through Studio; returns its asset id. */
export async function publishImage(project, p) {
  const rel = assets.normalize(project, p);
  if (!/\.(png|jpe?g)$/i.test(rel)) throw new Error('Seules les images PNG et JPG se publient ainsi.');
  if (!assets.isAccepted(project, rel)) throw new Error('L’utilisateur doit d’abord valider cette image (request_review).');
  const known = assets.entryOf(project, rel).robloxId;
  if (known) return known;
  const target = await linkedStudio(project);
  const link = imageUrl(inside(project.dir, rel));
  try {
    const { text } = await studio.call('upload_image', { studio_id: target.id, imagePaths: [link.url] }, 120000);
    const id = text.match(/rbxassetid:\/\/\d+/)?.[0];
    if (!id) throw new Error(`Roblox n’a pas renvoyé d’identifiant : ${text.slice(0, 300)}`);
    assets.patch(project, rel, { robloxId: id });
    return id;
  } finally { link.done(); }
}

export function makeToolset({ projects, agents, changed, attention, openWindow }) {
  const projectOf = (pane) => projects.get(pane.projectId);
  const provenance = (pane) => ({ agent: pane.name, agentId: pane.id });
  const show = (pane, p, info) => assets.register(projectOf(pane), p, { ...provenance(pane), prompt: pane.job?.description, ...info });
  const kind = { type: 'string', enum: assets.KINDS, description: 'Type, si le dossier ne suffit pas à le deviner' };

  return [
    { name: 'set_status', description: 'Affiche ta mission (2 à 4 mots) et ton activité du moment dans l’app.',
      inputSchema: obj({ mission: str('2 à 4 mots'), activity: str('Ce que tu fais maintenant, en une phrase') }),
      run: (pane, a) => { agents.status(pane, a); return 'ok'; } },
    { name: 'show_asset', description: 'Montre à l’utilisateur un fichier terminé du projet dans l’onglet Assets.',
      inputSchema: obj({ path: str('Chemin dans le projet'), name: str('Nom affiché'), kind, note: str('Une phrase de contexte') }, ['path']),
      run: (pane, a) => { const e = show(pane, a.path, { name: a.name, kind: a.kind, note: a.note }); changed(pane.projectId); return `Montré : ${e.path}`; } },
    { name: 'request_review', description: 'Demande l’avis de l’utilisateur sur un ou plusieurs assets. Termine ensuite ton tour : la réponse arrivera comme un nouveau message.',
      inputSchema: obj({ paths: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 20 }, question: str('Ta question'), kind }, ['paths', 'question']),
      run: (pane, a) => {
        if (!Array.isArray(a.paths) || !a.paths.length) throw new Error('Donne au moins un fichier.');
        const rels = a.paths.map((p) => assets.identify(projectOf(pane), p, a.kind).rel); // all checked before any is shown
        const requestId = randomUUID();
        for (const rel of rels) show(pane, rel, { kind: a.kind, status: 'review', question: String(a.question ?? ''), requestId, remark: '' });
        changed(pane.projectId);
        attention(pane, `${pane.name} attend ton avis`, String(a.question ?? ''));
        return 'Demande envoyée. Termine ton tour maintenant.';
      } },
    { name: 'list_assets', description: 'Liste les assets du projet avec leur état et leur identifiant Roblox.',
      inputSchema: obj({ kind }),
      run: (pane, a) => JSON.stringify(assets.listAssets(projectOf(pane)).filter((x) => !a.kind || x.kind === a.kind).slice(0, 300).map(({ path: p, kind: k, status, robloxId, remark }) => ({ path: p, kind: k, status, robloxId, remark }))) },
    { name: 'render_image', description: 'Transforme une page HTML du projet en image PNG. La page n’a pas accès au réseau : polices, scripts et images doivent être dans le projet.',
      inputSchema: obj({ html: str('Fichier .html du projet'), out: str('Fichier .png à écrire'), width: { type: 'integer', minimum: 16, maximum: 4096 }, height: { type: 'integer', minimum: 16, maximum: 4096 }, transparent: { type: 'boolean' } }, ['html', 'out', 'width', 'height']),
      run: async (pane, a) => {
        const { dir } = projectOf(pane);
        if (!/\.html?$/i.test(a.html) || !/\.png$/i.test(a.out)) throw new Error('Il faut un fichier .html en entrée et .png en sortie.');
        const size = (v) => { if (!Number.isInteger(v) || v < 16 || v > 4096) throw new Error('Taille entre 16 et 4096 pixels.'); return v; };
        const out = inside(dir, a.out);
        const png = await renderHtml(dir, inside(dir, a.html), size(a.width), size(a.height), !!a.transparent);
        fs.mkdirSync(path.dirname(out), { recursive: true });
        fs.writeFileSync(out, png);
        return `Image écrite : ${a.out}`;
      } },
    { name: 'open_studio', description: 'Ouvre la fenêtre Roblox Studio de ce projet si elle ne l’est pas déjà, et renvoie son studio_id. Chaque projet a sa propre fenêtre. Peut prendre une minute.',
      inputSchema: obj({}),
      run: async (pane) => { const s = await openStudio(projectOf(pane), openWindow); return `Fenêtre prête : studio_id="${s.id}" (${s.name})`; } },
    { name: 'studio_capture', description: 'Enregistre ce qu’affiche Roblox Studio dans une image du projet. La caméra est facultative.',
      inputSchema: obj({ out: str('Fichier image à écrire'), camera_position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 }, look_at_position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 } }, ['out']),
      run: async (pane, { out, camera_position, look_at_position }) => {
        const wait = agents.holder(pane.projectId) && agents.takeStudio(pane); // a picture alone does not take a free Studio
        if (wait) throw new Error(wait);
        return `Capture écrite : ${await captureStudio(projectOf(pane), out, { camera_position, look_at_position })}`;
      } },
    { name: 'game_stats', description: 'Donne les chiffres publics du jeu publié sur Roblox : joueurs en ligne (playing), visites, favoris, avis positifs et négatifs, date de mise à jour.',
      inputSchema: obj({}),
      run: async (pane) => JSON.stringify(await gameStats(projectOf(pane)) ?? 'Ce projet n’est relié à aucun jeu publié.') },
    { name: 'publish_image', description: 'Envoie sur Roblox une image validée par l’utilisateur et renvoie son rbxassetid.',
      inputSchema: obj({ path: str('Image du projet') }, ['path']),
      run: async (pane, a) => { const id = await publishImage(projectOf(pane), a.path); changed(pane.projectId); return id; } },
  ];
}
