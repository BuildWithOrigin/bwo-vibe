// Gathers the phone's page in public/: src/phone, and what it shares with the app.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const root = path.join(import.meta.dirname, '..'), out = path.join(import.meta.dirname, 'public');
fs.rmSync(out, { recursive: true, force: true });
const copy = (from, to) => fs.cpSync(path.join(root, from), path.join(out, to), { recursive: true });
copy('src/phone', '.');
for (const f of ['util.js', 'viewer.js', 'vfxsim.js']) copy(`src/ui/${f}`, f);
copy('src/ui/style.css', 'base.css');
copy('build/icon.png', 'icon.png');
copy('node_modules/@xterm/xterm/lib/xterm.mjs', 'xterm.mjs');
copy('node_modules/@xterm/xterm/css/xterm.css', 'xterm.css');
copy('node_modules/@xterm/addon-fit/lib/addon-fit.mjs', 'addon-fit.mjs');
for (const font of ['hanken-grotesk', 'bricolage-grotesque']) for (const f of ['index.css', 'files']) copy(`node_modules/@fontsource-variable/${font}/${f}`, `${font}/${f}`);

// three, for the 3D previews: only what viewer.js uses. The app names modules with an import map, which the page's CSP forbids: the names become addresses here.
const THREE = 'node_modules/three', JSM = `${THREE}/examples/jsm`;
for (const f of ['three.module.js', 'three.core.js']) copy(`${THREE}/build/${f}`, `three/${f}`);
for (const f of ['controls/OrbitControls', 'environments/RoomEnvironment', 'loaders/GLTFLoader', 'loaders/FBXLoader', 'loaders/OBJLoader', 'utils/BufferGeometryUtils', 'utils/SkeletonUtils', 'curves/NURBSCurve', 'curves/NURBSUtils', 'libs/fflate.module']) copy(`${JSM}/${f}.js`, `three/addons/${f}.js`);
const files = (dir) => fs.readdirSync(path.join(out, dir), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(out, path.join(e.parentPath, e.name)).replaceAll('\\', '/')).sort();
for (const f of ['viewer.js', ...files('three/addons')]) {
  const file = path.join(out, f), up = '../'.repeat(f.split('/').length - 1) || './';
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/(\bfrom\s*')three\/addons\//g, `$1${up}three/addons/`).replace(/(\bfrom\s*')three'/g, `$1${up}three/three.module.js'`));
}

// The worker keeps the page for when the network is gone. Its version comes from the content: any change renews it whole.
const shell = files('.').filter((f) => !/^(three\/|viewer\.js|vfxsim\.js|sw\.js|_headers)/.test(f) && !(f.endsWith('.woff2') && !/latin(-ext)?-wght-normal/.test(f)) && !f.endsWith('.woff'));
const hash = createHash('sha256');
for (const f of files('.')) hash.update(f).update(fs.readFileSync(path.join(out, f)));
const sw = path.join(out, 'sw.js');
fs.writeFileSync(sw, fs.readFileSync(sw, 'utf8').replace("'VERSION'", `'${hash.digest('hex').slice(0, 16)}'`).replace("['FILES']", JSON.stringify(shell)));
