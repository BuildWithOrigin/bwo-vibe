import test from 'node:test';
import assert from 'node:assert/strict';
import { gameStats } from '../src/main/stats.js';

test('statistics come from the linked game, and only from it', async (t) => {
  const asked = [];
  let status = 200;
  t.mock.method(globalThis, 'fetch', async (url) => {
    asked.push(url);
    const body = url.includes('/places/') ? { universeId: url.includes('/7/') ? 70 : null }
      : url.includes('votes') ? { data: [{ upVotes: 3, downVotes: 1 }] }
        : { data: url.endsWith('=404') ? [] : [{ playing: 2, visits: 50, favoritedCount: 4, updated: 'u', description: 'x' }] };
    return Response.json(body, { status });
  });
  const online = { placeId: 9, universeId: 90 };
  assert.equal(await gameStats({}), null);
  assert.equal(await gameStats({ place: 'nom:C:\\Jeu.rbxl', online }), null); // a local file is linked now
  assert.deepEqual(asked, []);
  assert.deepEqual(await gameStats({ online }), { playing: 2, visits: 50, favorites: 4, likes: 3, dislikes: 1, updated: 'u' });
  assert.ok(asked.length === 2 && asked.every((u) => u.endsWith('=90')));
  asked.length = 0;
  await gameStats({ place: 'place:7', online }); // linked to another place since
  assert.ok(asked[0].includes('/places/7/') && asked.slice(1).every((u) => u.endsWith('=70')));
  assert.equal(await gameStats({ place: 'place:8' }), null);
  await assert.rejects(gameStats({ online: { placeId: 1, universeId: 404 } }), /pas de statistiques/);
  status = 429;
  await assert.rejects(gameStats({ online }), /une minute/);
});
