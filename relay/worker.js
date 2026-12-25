// The relay between BWO Vibe on a PC and its phones. One room per PC. It passes sealed messages on and keeps nothing.
import { DurableObject } from 'cloudflare:workers';

const PHONES = 5, FRAME = 4e6;
const ABSENT = 4404, FULL = 4429; // read by src/phone/app.js

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')); // answered without waking up
  }
  #open(tag) { return this.ctx.getWebSockets(tag).filter((ws) => ws.readyState === WebSocket.OPEN); }

  fetch(request) {
    const [client, server] = Object.values(new WebSocketPair());
    const answer = new Response(null, { status: 101, webSocket: client });
    const pc = this.#open('pc'), phones = this.#open('phone');
    if (new URL(request.url).searchParams.get('side') === 'pc') {
      for (const ws of [...pc, ...phones]) ws.close(ABSENT, 'remplacé'); // the PC is back: phones join again
      this.ctx.acceptWebSocket(server, ['pc']);
      return answer;
    }
    const refusal = !pc.length ? ABSENT : phones.length >= PHONES ? FULL : 0;
    const id = crypto.getRandomValues(new Uint32Array(1))[0];
    this.ctx.acceptWebSocket(server, refusal ? ['refused'] : ['phone', `phone ${id}`]);
    if (refusal) server.close(refusal, 'refusé');
    else { server.serializeAttachment(id); pc[0].send(JSON.stringify({ open: id })); }
    return answer;
  }

  webSocketMessage(ws, data) {
    const isPc = this.ctx.getTags(ws).includes('pc');
    if (typeof data === 'string') {
      if (!isPc) return;
      const { close } = JSON.parse(data);
      for (const phone of this.#open(`phone ${close}`)) phone.close(ABSENT, 'fermé');
    } else if (data.byteLength > FRAME) ws.close(1009, 'trop gros');
    else if (isPc) this.#open(`phone ${new DataView(data).getUint32(0)}`)[0]?.send(data.slice(4));
    else {
      const frame = new Uint8Array(4 + data.byteLength);
      new DataView(frame.buffer).setUint32(0, ws.deserializeAttachment());
      frame.set(new Uint8Array(data), 4);
      this.#open('pc')[0]?.send(frame);
    }
  }
  webSocketClose(ws) {
    const tags = this.ctx.getTags(ws), pc = this.#open('pc')[0];
    if (tags.includes('phone')) pc?.send(JSON.stringify({ close: ws.deserializeAttachment() }));
    if (tags.includes('pc') && !pc) for (const phone of this.#open('phone')) phone.close(ABSENT, 'PC parti');
  }
  webSocketError(ws) { this.webSocketClose(ws); }
}

export default {
  async fetch(request, env) {
    const room = /^\/r\/([\w-]{43})$/.exec(new URL(request.url).pathname)?.[1];
    if (!room) return new Response('Introuvable', { status: 404 });
    if (request.headers.get('upgrade') !== 'websocket') return new Response('WebSocket attendu', { status: 426 });
    if (!(await env.LIMIT.limit({ key: request.headers.get('cf-connecting-ip') ?? '' })).success) return new Response('Trop de connexions', { status: 429 });
    return env.ROOM.get(env.ROOM.idFromName(room)).fetch(request);
  },
};
