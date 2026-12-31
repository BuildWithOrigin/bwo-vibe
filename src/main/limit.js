// When a Claude account reaches its usage limit: what it said, and what another agent needs to go on.
import fs from 'node:fs';

const entries = (file) => { try { return fs.readFileSync(file, 'utf8').split('\n'); } catch { return []; } };

function tail(file, size = 65536) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const all = fs.fstatSync(fd).size, buf = Buffer.alloc(Math.min(size, all));
    fs.readSync(fd, buf, 0, buf.length, all - buf.length);
    return buf.toString('utf8').split('\n');
  } catch { return []; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

/** { until } (ms, or null when unknown) if this failed turn hit the account's limit; null for any other error. */
export async function limitOf({ error, transcript_path, last_assistant_message }) {
  if (error !== 'rate_limit') return null; // also sent for a passing overload
  // Claude Code writes the time of return to its transcript a moment after it calls the hook.
  for (let i = 0; i < 15; i++) {
    const last = tail(transcript_path).findLast((l) => l.includes('"type":"assistant"')) ?? '';
    const until = last.includes('"usage_limit_reached"') && Number(/"resetsAt":(\d+)/.exec(last)?.[1]) * 1000;
    if (until > Date.now()) return { until }; // a past one belongs to an older stop
    await new Promise((r) => setTimeout(r, 100));
  }
  return /hit your .*limit/i.test(last_assistant_message ?? '') ? { until: null } : null;
}

export function backAt(until, now = new Date()) {
  if (!until) return 'Limite Claude atteinte';
  const at = new Date(until), hour = at.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  return `Limite Claude atteinte, de retour ${at.toDateString() === now.toDateString() ? '' : `${at.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })} `}à ${hour}`;
}

/** The account that can go on: signed in, not at its own limit, and not the same Claude account under another name. limits: account id -> end of its limit (ms) */
export function nextAccount(list, current, limits, now = Date.now()) {
  const me = list.find((a) => a.id === current);
  return list.find((a) => a.id !== current && a.connected && !(limits.get(a.id) > now) && !(a.email && a.email === me?.email && a.org === me.org));
}

/** The last words of an agent, from Claude Code's transcript or Codex's. */
export function lastSaid(transcript) {
  for (const l of tail(transcript, 512e3).reverse()) {
    if (!l.includes('"assistant"')) continue;
    let e; try { e = JSON.parse(l); } catch { continue; } // cut at the start of the tail
    const m = e.type === 'assistant' ? e.message : e.type === 'response_item' && e.payload?.type === 'message' && e.payload.role === 'assistant' ? e.payload : null;
    if (!m || e.isSidechain) continue;
    const text = (typeof m.content === 'string' ? m.content : (m.content ?? []).filter((b) => b.type === 'text' || b.type === 'output_text').map((b) => b.text).join('\n')).trim();
    if (text) return text;
  }
  return '';
}

/** Kept short: Windows refuses command lines over 32,767 characters, quotes counting double. The request that hands an agent's task over: what was said, without the tools' output. */
export function takeOver(transcript, waiting = [], max = 9000) {
  const said = [];
  for (const line of entries(transcript)) {
    if (!/"type":"(user|assistant)"/.test(line)) continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (e.isSidechain || e.isMeta || e.isApiErrorMessage || !['user', 'assistant'].includes(e.type)) continue;
    const c = e.message?.content, text = (typeof c === 'string' ? c : (c ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('\n')).trim();
    if (text && !text.startsWith('<')) said.push(`${e.type === 'user' ? 'Utilisateur' : 'Agent'} : ${text}`); // « < »: notes of Claude Code, not the user's words
  }
  const first = (said[0] ?? '').slice(0, 3000), all = said.join('\n\n');
  const talk = all.length <= max ? all : `${first}\n\n[…]\n\n${all.slice(-(max - first.length))}`;
  return [
    'Tu prends la suite d’un autre agent, arrêté par la limite d’utilisation de son compte. Voici votre conversation avec l’utilisateur. Regarde d’abord l’état actuel des fichiers du projet : une partie du travail est sans doute faite. Puis termine la dernière demande, sans recommencer ce qui est bon.',
    `<conversation>\n${talk || '(introuvable : demande à l’utilisateur où il en était)'}\n</conversation>`,
    waiting.length && `Messages que l’autre agent n’a pas encore lus :\n${waiting.join('\n\n').slice(0, 4000)}`,
  ].filter(Boolean).join('\n\n');
}
