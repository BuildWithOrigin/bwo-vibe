// What a creation looks like, light enough for a phone.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { nativeImage } from 'electron';
import { inside } from './store.js';
import { renderHtml } from './render.js';
import { shootStudio } from './toolset.js';

const WIDTH = 1400, HEAVY = 2.5e6; // the relay refuses messages over 4 MB
const MIME = { wav: 'audio/wav', mp3: 'audio/mpeg', ogg: 'audio/ogg', flac: 'audio/flac', mp4: 'video/mp4', webm: 'video/webm' };

/** @param draw (rel, kind) -> data URL: 3D models and effects are drawn by the window */
export async function picture(project, { path: rel, kind }, draw) {
  const file = inside(project.dir, rel), ext = path.extname(rel).slice(1).toLowerCase();
  if (['modele', 'animation', 'vfx'].includes(kind)) return draw(rel, kind);
  if (MIME[ext]) {
    if (fs.statSync(file).size > HEAVY) throw new Error('Trop lourd pour le téléphone : ouvre-le sur le PC.');
    return `data:${MIME[ext]};base64,${fs.readFileSync(file).toString('base64')}`;
  }
  return light(['png', 'jpg', 'jpeg'].includes(ext) ? nativeImage.createFromPath(file) : nativeImage.createFromBuffer(await renderHtml(project.dir, file, 1280, 720, false, true)));
}

/** What Roblox Studio shows right now. Nothing is kept. */
export const gamePicture = async (project) => light(nativeImage.createFromBuffer(Buffer.from((await shootStudio(project)).data, 'base64')));

const PHOTOS = '.bwo/references';
/** Keeps a photo sent by a phone, as a reference for the agents. Out of Assets and of the game's history. */
export function savePhoto(project, data) {
  const image = nativeImage.createFromBuffer(Buffer.from(String(data), 'base64')); // read and written again: nothing but a picture gets in
  if (image.isEmpty()) throw new Error('Photo illisible.');
  const rel = `${PHOTOS}/photo-${randomUUID()}.jpg`;
  fs.mkdirSync(path.join(project.dir, PHOTOS), { recursive: true });
  fs.writeFileSync(path.join(project.dir, PHOTOS, '.gitignore'), '*\n');
  fs.writeFileSync(path.join(project.dir, rel), image.toJPEG(88));
  return rel;
}

function light(image) {
  if (image.isEmpty()) throw new Error('Image illisible.');
  if (image.getSize().width > WIDTH) image = image.resize({ width: WIDTH, quality: 'best' });
  const pixels = image.toBitmap();
  let opaque = true;
  for (let i = 3; opaque && i < pixels.length; i += 4) opaque = pixels[i] === 255;
  const png = opaque ? null : image.toPNG(); // a JPEG would fill what is transparent with black
  return png && png.length <= HEAVY ? `data:image/png;base64,${png.toString('base64')}` : `data:image/jpeg;base64,${image.toJPEG(84).toString('base64')}`;
}
