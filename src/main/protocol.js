// bwo://app/… serves the interface, bwo://projet/<id>/… the files of a project (read-only).
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { inside } from './store.js';

const MIME = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml', glb: 'model/gltf-binary', gltf: 'model/gltf+json', wav: 'audio/wav', mp3: 'audio/mpeg', ogg: 'audio/ogg', flac: 'audio/flac', woff2: 'font/woff2', mp4: 'video/mp4', webm: 'video/webm' };
const APP_ROOTS = ['src/ui/', 'node_modules/three/', 'node_modules/@xterm/', 'node_modules/@fontsource-variable/'];

function send(file, request, headers = {}) {
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile()) return new Response('Introuvable', { status: 404 });
  headers = { 'content-type': MIME[path.extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'accept-ranges': 'bytes', ...headers };
  const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
  let start = 0, end = stat.size - 1, status = 200;
  if (m && (m[1] || m[2])) {
    start = m[1] ? +m[1] : Math.max(0, stat.size - +m[2]);
    if (m[1] && m[2]) end = Math.min(end, +m[2]);
    if (start > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${stat.size}` } });
    status = 206;
    headers['content-range'] = `bytes ${start}-${end}/${stat.size}`;
  }
  headers['content-length'] = String(Math.max(0, end - start + 1));
  if (!stat.size) return new Response('', { headers });
  return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), { status, headers });
}

export function handler(appRoot, projects) {
  return (request) => {
    try {
      const url = new URL(request.url);
      const rel = decodeURIComponent(url.pathname).slice(1);
      if (url.host === 'projet') {
        const cut = rel.indexOf('/');
        const file = inside(projects.get(rel.slice(0, cut)).dir, rel.slice(cut + 1));
        // Agent-written pages may draw and animate, but not reach the network.
        const csp = "default-src bwo://projet data: blob: 'unsafe-inline'; connect-src 'none'; form-action 'none'";
        return send(file, request, { 'access-control-allow-origin': 'bwo://app', 'content-security-policy': csp });
      }
      const clean = path.posix.normalize(rel);
      // A backslash would climb out of the folder on Windows.
      if (url.host !== 'app' || rel.includes('\\') || !APP_ROOTS.some((r) => clean.startsWith(r))) return new Response('Interdit', { status: 403 });
      const file = path.join(appRoot, clean);
      if (!clean.endsWith('src/ui/index.html')) return send(file, request);
      // The theme comes with the page: no light flash before a dark window.
      const html = fs.readFileSync(file, 'utf8').replace('<html lang="fr"', `<html lang="fr" data-theme="${projects.state.settings.theme === 'sombre' ? 'sombre' : 'clair'}"`);
      const importmap = html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1].replaceAll('\r\n', '\n');
      const hash = createHash('sha256').update(importmap).digest('base64');
      return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'content-security-policy': `default-src 'none'; script-src bwo://app 'sha256-${hash}'; style-src bwo://app 'unsafe-inline'; img-src bwo: blob: data:; media-src bwo:; connect-src bwo: blob: data:; frame-src bwo://projet; font-src bwo: data:` } });
    } catch { return new Response('Introuvable', { status: 404 }); }
  };
}
