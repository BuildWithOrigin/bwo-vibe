// The encrypted channel between a phone and the PC, the same file on both sides. The relay in the middle only sees noise.
const text = new TextEncoder();
export const b64 = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
export const unb64 = (s) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

export const SECRET = /^[\w-]{43}$/;
export const newSecret = () => b64(crypto.getRandomValues(new Uint8Array(32)));

const hkdf = (salt, info) => ({ name: 'HKDF', hash: 'SHA-256', salt, info: text.encode(`bwo-vibe ${info}`) });
const master = (secret, use) => crypto.subtle.importKey('raw', unb64(secret), 'HKDF', false, [use]);

/** Where both sides meet on the relay. The secret cannot be worked out from it. */
export async function roomOf(secret) {
  return b64(new Uint8Array(await crypto.subtle.deriveBits(hkdf(new Uint8Array(), 'room'), await master(secret, 'deriveBits'), 256)));
}

/**
 * One connection. Each side first sends `hello`, a random number; the keys come from the secret and both numbers,
 * so a recording of an earlier connection opens nothing. Messages are counted: one replayed, lost or moved breaks the link.
 */
export class Link {
  hello = crypto.getRandomValues(new Uint8Array(32));
  #sent = 0; #got = 0; #keys; #ready; #out; #in;
  /** @param side 'pc' | 'phone' ; @param send (bytes) -> void ; @param receive (value) -> void ; @param broken () -> void */
  constructor(secret, side, send, receive, broken) {
    Object.assign(this, { secret, side, transmit: send, receive, broken });
    this.#out = new Promise((resolve) => { this.#ready = resolve; });
    this.#in = Promise.resolve();
  }
  async #open(hello) {
    if (hello.length !== 32) throw new Error('hello');
    const salt = new Uint8Array(64), pc = this.side === 'pc';
    salt.set(pc ? this.hello : hello, 0);
    salt.set(pc ? hello : this.hello, 32);
    const base = await master(this.secret, 'deriveKey');
    const key = (from) => crypto.subtle.deriveKey(hkdf(salt, from), base, { name: 'AES-GCM', length: 256 }, false, from === this.side ? ['encrypt'] : ['decrypt']);
    this.#keys = { out: await key(this.side), in: await key(pc ? 'phone' : 'pc') };
    this.#ready();
  }
  static #iv(n) { const iv = new Uint8Array(12); new DataView(iv.buffer).setBigUint64(4, BigInt(n)); return { name: 'AES-GCM', iv }; }

  /** Sends a value, in order, as soon as the other side has said hello. */
  send(value) {
    this.#out = this.#out.then(async () => this.transmit(new Uint8Array(await crypto.subtle.encrypt(Link.#iv(this.#sent++), this.#keys.out, text.encode(JSON.stringify(value))))));
    this.#out.catch(() => this.broken());
  }
  /** To call with everything that arrives. */
  read(bytes) {
    this.#in = this.#in.then(async () => {
      if (!this.#keys) return this.#open(bytes);
      const value = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt(Link.#iv(this.#got++), this.#keys.in, bytes)));
      this.receive(value);
    });
    this.#in.catch(() => this.broken());
  }
}
