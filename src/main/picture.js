// What a creation looks like, light enough for a phone.
import fs from 'node:fs';
import path from 'node:path';
import { nativeImage } from 'electron';
import { inside } from './store.js';
import { renderHtml } from './render.js';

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
  let image = ['png', 'jpg', 'jpeg'].includes(ext) ? nativeImage.createFromPath(file) : nativeImage.createFromBuffer(await renderHtml(project.dir, file, 1280, 720, false, true));
  if (image.isEmpty()) throw new Error('Image illisible.');
  if (image.getSize().width > WIDTH) image = image.resize({ width: WIDTH, quality: 'best' });
  const pixels = image.toBitmap();
  let opaque = true;
  for (let i = 3; opaque && i < pixels.length; i += 4) opaque = pixels[i] === 255;
  const png = opaque ? null : image.toPNG(); // a JPEG would fill what is transparent with black
  return png && png.length <= HEAVY ? `data:image/png;base64,${png.toString('base64')}` : `data:image/jpeg;base64,${image.toJPEG(84).toString('base64')}`;
}
