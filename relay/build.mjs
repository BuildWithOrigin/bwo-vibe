// Gathers the phone's page in public/: src/phone, and what it shares with the app.
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..'), out = path.join(import.meta.dirname, 'public');
fs.rmSync(out, { recursive: true, force: true });
const copy = (from, to) => fs.cpSync(path.join(root, from), path.join(out, to), { recursive: true });
copy('src/phone', '.');
copy('src/ui/util.js', 'util.js');
copy('src/ui/style.css', 'base.css');
copy('build/icon.png', 'icon.png');
copy('node_modules/@xterm/xterm/lib/xterm.mjs', 'xterm.mjs');
copy('node_modules/@xterm/xterm/css/xterm.css', 'xterm.css');
copy('node_modules/@xterm/addon-fit/lib/addon-fit.mjs', 'addon-fit.mjs');
for (const font of ['hanken-grotesk', 'bricolage-grotesque']) for (const f of ['index.css', 'files']) copy(`node_modules/@fontsource-variable/${font}/${f}`, `${font}/${f}`);
