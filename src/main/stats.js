// The published game's public figures, from Roblox's own web API: no key, no account.
async function ask(url) {
  let r;
  try { r = await fetch(url, { signal: AbortSignal.timeout(10000) }); } catch { throw new Error('Roblox ne répond pas. Vérifie ta connexion.'); }
  if (!r.ok) throw new Error(r.status === 429 ? 'Trop de demandes à Roblox : réessaie dans une minute.' : `Roblox ne donne pas les statistiques pour l’instant (erreur ${r.status}).`);
  return r.json();
}

/** The Roblox game (universe) of the project's place; null when it was never published or never seen in Studio. */
async function universeOf({ online, place }) {
  if (online && (!place || place === `place:${online.placeId}`)) return online.universeId;
  const placeId = /^place:(\d+)$/.exec(place ?? '')?.[1];
  return placeId ? (await ask(`https://apis.roblox.com/universes/v1/places/${placeId}/universe`)).universeId : null;
}

/** { playing, visits, favorites, likes, dislikes, updated }, or null when the project has no published game. */
export async function gameStats(project) {
  const id = await universeOf(project);
  if (!id) return null;
  const [games, votes] = await Promise.all([`games?universeIds=${id}`, `games/votes?universeIds=${id}`].map((q) => ask(`https://games.roblox.com/v1/${q}`)));
  const g = games.data?.[0], v = votes.data?.[0];
  if (!g) throw new Error('Roblox ne donne pas de statistiques pour ce jeu.');
  return { playing: g.playing, visits: g.visits, favorites: g.favoritedCount, likes: v?.upVotes ?? 0, dislikes: v?.downVotes ?? 0, updated: g.updated };
}
