// The user's account, made with Discord and kept by relay/accounts.js. What was last known stays here: the app opens even when that server is away.
import { createHash } from 'node:crypto';
import { newSecret } from '../phone/link.js';

const RETRY = 60000;

export class Profile {
  teams = []; invitations = [];
  loaded = false; // teams and invitations were read since the app started
  #session; #verifier; #last = 0; #retry;
  /** @param safe { seal (text) -> text, open (text) -> text } ; @param browse (url) ; @param port () -> the local server's ; @param changed () */
  constructor({ relay, projects, safe, browse, port, changed }) {
    Object.assign(this, { relay, projects, safe, browse, port, changed });
    try { this.#session = safe.open(projects.state.profile.session); } catch { delete projects.state.profile; } // none, or from another Windows session
  }
  get user() { return this.projects.state.profile?.user ?? null; }
  team(id) { return this.teams.find((t) => t.id === id); }

  /** Opens Discord's page in the browser, which comes back to server.js with a code. */
  connect() {
    this.#verifier = newSecret();
    return this.browse(`${this.relay}/compte/connexion?port=${this.port()}&defi=${createHash('sha256').update(this.#verifier).digest('base64url')}`);
  }
  async finish(code) {
    if (!this.#verifier) throw new Error('Reviens dans BWO Vibe et clique sur « Continuer avec Discord ».');
    const { session, ...state } = await this.#post('session', { code, verifier: this.#verifier });
    this.#verifier = undefined;
    this.#session = session;
    this.#keep(state);
  }

  async #post(action, body, session) {
    let r, answer;
    try {
      r = await fetch(`${this.relay}/compte/${action}`, { method: 'POST', body: JSON.stringify(body), headers: session ? { authorization: `Bearer ${session}` } : {}, signal: AbortSignal.timeout(15000) });
      answer = await r.json();
    } catch { throw new Error('Le serveur des comptes ne répond pas. Vérifie ta connexion, puis réessaie.'); }
    if (r.ok) return answer;
    if (r.status === 401 && answer.error && session === this.#session) this.#forget(); // ended elsewhere, or the account was deleted
    throw new Error(answer.error ?? 'Le serveur des comptes a eu un problème. Réessaie.');
  }
  #keep({ user, teams, invitations }) {
    Object.assign(this, { teams, invitations, loaded: true });
    this.#last = Date.now();
    this.projects.state.profile = { user, session: this.safe.seal(this.#session) };
    this.projects.save();
    this.changed();
  }
  #forget() {
    this.stop();
    Object.assign(this, { teams: [], invitations: [], loaded: false });
    this.#session = undefined; this.#last = 0;
    delete this.projects.state.profile;
    this.projects.save();
    this.changed();
  }

  /** Every answer brings the whole state up to date. */
  async ask(action, body = {}) {
    const session = this.#session;
    if (!session) throw new Error('Connecte-toi avec Discord.');
    const answer = await this.#post(action, body, session);
    if (session === this.#session && answer.user) this.#keep(answer);
    return answer;
  }
  /** Reads the account again, unless it was read less than `age` ago. */
  async refresh(age = RETRY) {
    if (!this.#session || Date.now() - this.#last < age) return;
    this.#last = Date.now();
    clearTimeout(this.#retry);
    try { await this.ask('moi'); } catch { if (this.#session && !this.loaded) this.#retry = setTimeout(() => this.refresh(0), RETRY); }
  }
  stop() { clearTimeout(this.#retry); }

  async signOut() { await this.ask('deconnexion').catch(() => {}); if (this.#session) this.#forget(); } // offline: at least this PC forgets it
  async erase() { await this.ask('supprimer'); this.#forget(); }
}
