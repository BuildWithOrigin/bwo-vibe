// Local server used by the agents: Claude Code hooks (their state) and the "bwo" MCP tools.
import http from 'node:http';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';

const MAX_BODY = 20e6;
const served = new Map(); // one-time image links for Roblox Studio's uploader

export const serverInfo = { port: 0 };
export const imageUrl = (file) => {
  const key = `${randomUUID()}.png`;
  served.set(key, file);
  return { url: `http://localhost:${serverInfo.port}/img/${key}`, done: () => served.delete(key) };
};

const readBody = (req) => new Promise((resolve, reject) => {
  const chunks = []; let size = 0;
  req.on('data', (c) => { size += c.length; if (size <= MAX_BODY) chunks.push(c); });
  req.on('end', () => { try { resolve(size > MAX_BODY ? null : JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { reject(e); } });
  req.on('error', reject);
});

/**
 * @param findPane  token -> pane | undefined
 * @param onHook    (pane, eventName, input | null) -> hook output | undefined
 * @param toolset   [{ name, description, inputSchema, annotations, run(pane, args), on() -> false while the user has turned it off }]
 * @param signIn    (code) -> Promise, when the browser comes back from Discord
 * @param desktop   { allows(key, bridge's process) -> boolean, tools() } for Claude Desktop, see desktop.js
 */
export function startServer(findPane, onHook, toolset, signIn, desktop) {
  // Codex sends its events as calls to this tool, on a server of its own.
  const hookTool = [{ name: 'hook', description: 'Réservé à BWO Vibe.', inputSchema: { type: 'object' }, run: async (pane, { event, ...input }) => JSON.stringify((await onHook(pane, event, input)) ?? {}) }];
  const server = http.createServer(async (req, res) => {
    const reply = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(body === undefined ? '' : JSON.stringify(body)); };
    try {
      // A web page must not be able to reach this server (DNS rebinding, cross-site requests).
      if (![`127.0.0.1:${serverInfo.port}`, `localhost:${serverInfo.port}`].includes(req.headers.host) || req.headers.origin) return reply(403);
      const [, route, key, event] = req.url.split('/');
      if (route === 'img' && req.method === 'GET' && served.has(key)) {
        res.writeHead(200, { 'content-type': 'image/png' });
        return fs.createReadStream(served.get(key)).on('error', () => res.destroy()).pipe(res);
      }
      if (route === 'compte' && req.method === 'GET' && signIn) {
        const text = await signIn(key).then(() => 'C’est bon ! Tu peux fermer cette page et revenir dans BWO Vibe.', (e) => e.message);
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end(`<!DOCTYPE html><html lang="fr"><title>BWO Vibe</title><body style="font:18px system-ui;display:grid;place-content:center;min-height:90vh;text-align:center">${text.replace(/[<&]/g, (c) => `&#${c.charCodeAt(0)};`)}</body></html>`);
      }
      const guest = route === 'desktop' && !!desktop?.allows(/^Bearer (.+)$/.exec(req.headers.authorization)?.[1], Number(req.headers['x-pont']));
      if (route === 'desktop' && !guest) return reply(401);
      const pane = guest ? null : findPane(key);
      if (!pane && !guest) return reply(404);
      if (req.method !== 'POST') return reply(405);
      const body = await readBody(req);
      if (route === 'hook') try { return reply(200, (await onHook(pane, event, body)) ?? {}); } catch (e) {
        if (event !== 'PreToolUse') throw e;
        return reply(200, { hookSpecificOutput: { hookEventName: event, permissionDecision: 'deny', permissionDecisionReason: `BWO Vibe n’a pas pu vérifier cet appel : ${e.message}` } }); // never let through unchecked
      }
      const list = guest ? desktop.tools() : { mcp: toolset, hooks: hookTool }[route];
      if (!list || !body) return reply(400);
      if (body.id === undefined) return reply(202);
      const ok = (result) => reply(200, { jsonrpc: '2.0', id: body.id, result });
      if (body.method === 'initialize') return ok({ protocolVersion: body.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'bwo', version: '1' } });
      if (body.method === 'ping') return ok({});
      if (body.method === 'tools/list') return ok({ tools: list.filter((t) => t.on?.() !== false).map(({ name, description, inputSchema, annotations }) => ({ name, description, inputSchema, annotations })) });
      if (body.method === 'tools/call') {
        const tool = list.find((t) => t.name === body.params?.name);
        try {
          if (!tool) throw new Error('Outil inconnu');
          if (tool.on?.() === false) throw new Error('L’utilisateur ne laisse pas les agents se servir de l’app (réglage coupé).');
          return ok({ content: [{ type: 'text', text: String(await tool.run(pane, body.params.arguments ?? {})) }] });
        } catch (e) { return ok({ content: [{ type: 'text', text: e.message }], isError: true }); }
      }
      return reply(200, { jsonrpc: '2.0', id: body.id, error: { code: -32601, message: 'Méthode inconnue' } });
    } catch (e) { if (!res.headersSent) reply(400, { error: e.message }); }
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => { serverInfo.port = server.address().port; resolve(server); });
  });
}
