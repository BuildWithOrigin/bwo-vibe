import test from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createPublicKey, verify } from 'node:crypto';
import { Push, newKeys, passport, seal } from '../src/main/push.js';
import { noticeOf } from '../src/main/phone.js';
import { nextAccount } from '../src/main/limit.js';

const raw = (s) => Buffer.from(s, 'base64url');

test('notices are sealed as in the example of RFC 8291', () => {
  const phone = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
  const sealed = seal('When I grow up, I want to be a watermelon', phone, raw('DGv6ra1nlYgDCS1FRnbzlw'), raw('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'));
  assert.equal(sealed.toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('the passport is signed for the phone’s own service; phones are forgotten with their code', async (t) => {
  const keys = newKeys(), [, token, k] = /^vapid t=(\S+), k=(\S+)$/.exec(passport('https://web.push.apple.com/abc', keys, 1e12)), [head, body, sig] = token.split('.');
  const q = raw(k), key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: q.subarray(1, 33).toString('base64url'), y: q.subarray(33).toString('base64url') } });
  assert.ok(verify('sha256', `${head}.${body}`, { key, dsaEncoding: 'ieee-p1363' }, raw(sig)));
  assert.deepEqual([JSON.parse(raw(body)).aud, JSON.parse(raw(body)).exp], ['https://web.push.apple.com', 1e9 + 43200]);

  const projects = { state: {}, save() {} }, push = new Push(projects), phone = (n) => ({ endpoint: `https://push.example/${n}`, keys: { p256dh: newKeys().public, auth: 'BTBZMqHH6r4Tts7J_aSIgg' } });
  assert.equal(push.add(phone(1)), true); assert.equal(push.add(phone(1)), false); push.add(phone(2)); push.add(phone(3));
  for (const bad of [undefined, { ...phone(4), endpoint: 'http://192.168.1.1/' }, { ...phone(4), keys: { p256dh: 'x', auth: 'x' } }]) assert.throws(() => push.add(bad));
  const called = [];
  t.mock.method(globalThis, 'fetch', async (url) => { called.push(url); return new Response(null, { status: url.endsWith('2') ? 410 : 201 }); });
  await push.send({ title: 'x' }, (e) => !e.endsWith('3'));
  assert.deepEqual(called.sort(), ['https://push.example/1', 'https://push.example/2']);
  assert.deepEqual(projects.state.push.phones.map((p) => p.endpoint), ['https://push.example/1', 'https://push.example/3']); // 410: gone for good
  const before = push.key; push.clear();
  assert.equal(projects.state.push.phones.length, 0); assert.equal(push.key, before);
});

test('only what matters is told to a phone', () => {
  const pane = (state, more) => ({ type: 'claude', name: 'Codeur', state, activity: 'Lance npm test', mission: 'Coffre', ...more });
  assert.deepEqual(noticeOf('working', pane('waiting')), { title: 'Codeur a besoin de toi', body: 'Lance npm test' });
  assert.deepEqual(noticeOf('working', pane('done')), { title: 'Codeur a terminé', body: 'Coffre' });
  assert.equal(noticeOf('waiting', pane('error')).title, 'Codeur s’est arrêté');
  for (const [before, p, reviewing] of [['waiting', pane('waiting')], [undefined, pane('waiting')], ['idle', pane('working')], ['working', pane('done'), true], ['working', pane('error', { limit: {} })], ['shell', pane('done', { type: 'terminal' })]]) assert.equal(noticeOf(before, p, reviewing), null);
});

test('the account that takes over is signed in, free, and really another one', () => {
  const a = (id, more) => ({ id, connected: true, email: `${id}@x`, org: id, ...more }), list = [a(''), a('jumeau', { email: '@x', org: '' }), a('sorti', { connected: false }), a('plein'), a('libre')];
  const limits = new Map([['plein', 2000], ['libre', 500]]);
  assert.equal(nextAccount(list, '', limits, 1000).id, 'libre');
  assert.equal(nextAccount(list, 'libre', limits, 1000).id, '');
  limits.set('libre', 3000);
  assert.equal(nextAccount(list, '', limits, 1000), undefined);
});

test('a notice is shown, then opens its screen, in the page if it is there', async () => {
  const on = {}, shown = [], went = [];
  let pages = [], waited;
  const self = { addEventListener: (k, f) => { on[k] = f; }, registration: { showNotification: (...a) => shown.push(a) }, clients: { matchAll: async () => pages, openWindow: (u) => went.push(u) } };
  new Function('self', fs.readFileSync(new URL('../src/phone/sw.js', import.meta.url), 'utf8'))(self);
  on.push({ data: { json: () => ({ title: 'T', body: 'B', tag: 'a', screen: { pane: 'p' } }) }, waitUntil() {} });
  assert.deepEqual([shown[0][0], shown[0][1].body, shown[0][1].data], ['T', 'B', { pane: 'p' }]);
  const click = async () => { on.notificationclick({ notification: { close() {}, data: { pane: 'p' } }, waitUntil: (p) => { waited = p; } }); await waited; };
  await click();
  assert.deepEqual(JSON.parse(decodeURIComponent(went[0].split('#voir=')[1])), { pane: 'p' });
  pages = [{ postMessage: (m) => went.push(m), focus: () => went.push('devant') }];
  await click();
  assert.deepEqual(went.slice(1), [{ pane: 'p' }, 'devant']);
});
