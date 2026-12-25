// Web Push: notices sent straight from the PC to the phone's own notification service, readable by that phone only (RFC 8291, RFC 8292).
import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from 'node:crypto';

const b64 = (b) => Buffer.from(b).toString('base64url'), raw = (s) => Buffer.from(String(s), 'base64url');
const SUBJECT = 'https://www.buildwithorigin.fr'; // whom the notification services may contact, required by Apple's
const MAX = 10; // phones

export function newKeys() {
  const pair = createECDH('prime256v1');
  return { public: b64(pair.generateKeys()), private: b64(pair.getPrivateKey()) };
}

/** `salt` and `own` are only given by the tests. */
export function seal(text, { p256dh, auth }, salt = randomBytes(16), own) {
  const pair = createECDH('prime256v1');
  if (own) pair.setPrivateKey(own); else pair.generateKeys();
  const theirs = raw(p256dh), mine = pair.getPublicKey();
  const ikm = Buffer.from(hkdfSync('sha256', pair.computeSecret(theirs), raw(auth), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, mine]), 32));
  const derive = (info, size) => Buffer.from(hkdfSync('sha256', ikm, salt, `Content-Encoding: ${info}\0`, size));
  const cipher = createCipheriv('aes-128-gcm', derive('aes128gcm', 16), derive('nonce', 12));
  const sizes = Buffer.alloc(5);
  sizes.writeUInt32BE(4096);
  sizes[4] = mine.length;
  return Buffer.concat([salt, sizes, mine, cipher.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
}

/** Proves to the notification service that the message comes from the PC the phone subscribed to. */
export function passport(endpoint, keys, now = Date.now()) {
  const q = raw(keys.public);
  const key = createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: keys.private, x: b64(q.subarray(1, 33)), y: b64(q.subarray(33)) } });
  const body = [{ typ: 'JWT', alg: 'ES256' }, { aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: SUBJECT }].map((x) => b64(JSON.stringify(x))).join('.');
  return `vapid t=${body}.${b64(sign('sha256', body, { key, dsaEncoding: 'ieee-p1363' }))}, k=${keys.public}`;
}

export class Push {
  /** @param projects its state keeps { keys, phones: [{ endpoint, keys }] } */
  constructor(projects) { this.projects = projects; }
  get #state() {
    const { state } = this.projects;
    if (!state.push) { state.push = { keys: newKeys(), phones: [] }; this.projects.save(); } // another key would cut the phones off
    return state.push;
  }
  get key() { return this.#state.keys.public; }

  /** Returns true for a phone not known yet. */
  add({ endpoint, keys } = {}) {
    if (new URL(endpoint).protocol !== 'https:' || raw(keys?.p256dh).length !== 65 || raw(keys?.auth).length !== 16) throw new Error('Abonnement aux notifications invalide.');
    const s = this.#state, others = s.phones.filter((p) => p.endpoint !== endpoint), added = others.length === s.phones.length;
    s.phones = [...others, { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } }].slice(-MAX);
    this.projects.save();
    return added;
  }
  remove(endpoint) { this.#state.phones = this.#state.phones.filter((p) => p.endpoint !== endpoint); this.projects.save(); }
  /** A new code, or the access turned off: the phones let in before must hear nothing more. */
  clear() { if (this.projects.state.push) { this.#state.phones = []; this.projects.save(); } }

  /** notice: { title, body, tag, screen } ; wanted (endpoint) -> boolean */
  async send(notice, wanted = () => true) {
    const { keys, phones } = this.#state, text = JSON.stringify({ ...notice, title: notice.title.slice(0, 120), body: (notice.body ?? '').slice(0, 300) });
    await Promise.all(phones.filter((p) => wanted(p.endpoint)).map(async (p) => {
      try {
        const r = await fetch(p.endpoint, { method: 'POST', body: seal(text, p.keys), headers: { authorization: passport(p.endpoint, keys), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '43200', urgency: 'high' }, signal: AbortSignal.timeout(15000) });
        if (r.status === 404 || r.status === 410) this.remove(p.endpoint); // the phone took its permission back
        else if (!r.ok) console.warn(`Notification refusée : ${r.status} ${(await r.text()).slice(0, 200)}`);
      } catch (e) { console.warn(`Notification non envoyée : ${e.message}`); } // offline: the page shows the state anyway
    }));
  }
}
