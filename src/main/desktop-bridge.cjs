// Started by Claude Desktop, with the app's own program run as Node: joins its stdio to the app's local server. Copied to userData by desktop.js.
// The port and the key are read again at each request: the app may close, open again, or take this access back.
const fs = require('fs'), path = require('path'), http = require('http'), readline = require('readline');
const FILE = process.argv[2], BEAT = Number(process.argv[3]) || 15000;
const OFF = 'L’accès de Claude Desktop est désactivé dans BWO Vibe. Active-le dans ses réglages, puis réessaie.', CLOSED = 'BWO Vibe est fermé. Ouvre BWO Vibe, puis réessaie.';

// Run by the app's own program, it would keep Windows from replacing it: asked to leave by an update or the installer (build/installer.nsh), it does. Not for long: the update may fail.
const asked = () => { try { return Math.abs(Date.now() - fs.statSync(path.join(path.dirname(FILE), 'maj')).mtimeMs) < 300000; } catch { return false; } };
if (asked()) process.exit(0);
setInterval(() => { if (asked()) process.exit(0); }, 500);

const write = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const access = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return null; } };

function ask(message) {
  const known = access();
  if (!known) return Promise.reject(new Error(OFF));
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: known.port, path: '/desktop', method: 'POST', headers: { host: `127.0.0.1:${known.port}`, 'content-type': 'application/json', authorization: `Bearer ${known.token}`, 'x-pont': process.pid } }, (res) => {
      let text = '';
      res.setEncoding('utf8').on('data', (d) => { text += d; });
      res.on('error', () => reject(new Error(CLOSED)));
      res.on('end', () => { try { if (res.statusCode !== 200) throw new Error(); resolve(JSON.parse(text)); } catch { reject(new Error(access() ? CLOSED : OFF)); } });
    });
    req.on('error', () => reject(new Error(CLOSED)));
    req.end(JSON.stringify(message));
  });
}

let there = false, ready = false;
/** Tells the app that Claude Desktop is there, and Claude Desktop that the tools are back. */
async function beat() {
  const was = there;
  there = await ask({ jsonrpc: '2.0', id: 0, method: 'ping' }).then(() => true, () => false);
  if (there && !was && ready) write({ method: 'notifications/tools/list_changed' });
}

async function answer(message) {
  const { id, method, params } = message;
  if (id === undefined) return;
  if (method === 'ping') return write({ id, result: {} });
  // Answered here: the server must not count as broken because the app is closed.
  if (method === 'initialize') {
    write({ id, result: { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: { listChanged: true } }, serverInfo: { name: 'bwo-vibe', title: 'BWO Vibe', version: '1' } } });
    await beat(); ready = true;
    return;
  }
  try { const { result, error } = await ask(message); write(error ? { id, error } : { id, result }); } catch (e) {
    if (method === 'tools/list') return write({ id, result: { tools: access()?.tools ?? [] } });
    write(method === 'tools/call' ? { id, result: { content: [{ type: 'text', text: e.message }], isError: true } } : { id, error: { code: -32000, message: e.message } });
  }
}

let busy = 0, over = false;
const leave = () => { if (over && !busy) process.exit(0); };
readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  let message; try { message = JSON.parse(line); } catch { return; }
  busy++;
  await answer(message);
  busy--; leave();
}).on('close', () => { over = true; leave(); });
setInterval(beat, BEAT);
