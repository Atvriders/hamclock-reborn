// The visitor's own logbook over real HTTP: what may be asked, how often, and that
// the key turns up nowhere but in the question to QRZ.
import { test, describe, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { mountApi } from '../src/api.js';
import { NoLog } from '../src/feeds/qrz.js';

const KEY = 'ABCD-0A0B-1C1D-2E2F', SPAN = { key: KEY, from: '2026-09-24', to: '2026-12-24' };
const PAGE = { contacts: [], last: null, more: false, total: 0 };

async function serve(from, limits) {
  const app = express();
  app.use(express.json());
  mountApi(app, from, limits);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    stop: () => new Promise((done) => { server.closeAllConnections(); server.close(done); }),
    async post(path, body, headers = {}) {
      const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
      return { status: res.status, headers: res.headers, json: JSON.parse(await res.text()) };
    },
  };
}

describe('the visitor’s own logbook', () => {
  let site, asked, answer, said;
  before(async () => {
    site = await serve({ log: async (q) => { asked.push(q); return answer(); }, book: async (q) => { asked.push(q); return { call: 'W1AW', contacts: 3, confirmed: 1, countries: 2 }; } }, { asks: 1000, wrong: 1000 });
    for (const m of ['error', 'warn', 'log']) mock.method(console, m, (...args) => said.push(args.join(' ')));
  });
  after(async () => { mock.restoreAll(); await site.stop(); });
  beforeEach(() => { asked = []; said = []; answer = () => PAGE; });

  test('passes on the key, the days and where to go on, and nothing else', async () => {
    const r = await site.post('/api/v2/log', { ...SPAN, after: 12, ACTION: 'DELETE', option: 'ALL' });
    assert.deepEqual([r.status, r.json, r.headers.get('cache-control')], [200, PAGE, 'no-store']);
    assert.deepEqual(asked, [{ ...SPAN, after: 12 }]);
    assert.equal((await site.post('/api/v2/logbook', { key: KEY, after: 3 })).json.call, 'W1AW');
    assert.deepEqual(asked[1], { key: KEY });
  });

  test('anything odd is turned away before QRZ hears of it', async () => {
    const odd = [null, [], { key: 7 }, { key: 'short' }, { ...SPAN, key: `${KEY}&ACTION=DELETE` }, { ...SPAN, from: '2026-13-01' }, { ...SPAN, from: '2026-12-25' }, { ...SPAN, to: undefined },
      { ...SPAN, to: '2026-12-24,MAX:0' }, { ...SPAN, after: -1 }, { ...SPAN, after: '1' }, { ...SPAN, after: 1.5 }, { key: KEY }];
    for (const body of odd) assert.equal((await site.post('/api/v2/log', body)).status, 400, JSON.stringify(body));
    assert.equal((await site.post('/api/v2/log', SPAN, { 'sec-fetch-site': 'cross-site' })).status, 403);
    assert.deepEqual(asked, []);
    assert.equal((await site.post('/api/v2/log', SPAN, { 'sec-fetch-site': 'same-origin' })).status, 200);
  });

  test('says why there is no log, and never says the key', async () => {
    const tell = async (err) => { answer = () => { throw err; }; const r = await site.post('/api/v2/log', SPAN); return [r.status, r.json.error]; };
    assert.deepEqual(await tell(new NoLog('QRZ doesn’t know this key.', 401)), [401, 'QRZ doesn’t know this key.']);
    assert.deepEqual(await tell(Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })), [502, 'QRZ took too long to answer.']);
    assert.deepEqual(await tell(new TypeError('fetch failed')), [502, 'QRZ could not be reached.']);
    const bad = await site.post('/api/v2/log', `{"key":"${KEY}",`);
    assert.deepEqual([bad.status, bad.json.error], [400, 'That could not be read.']);
    assert.ok(!said.join('\n').includes(KEY) && !said.join('\n').includes('0A0B'), said.join('\n'));
  });

  test('has limits: questions, wrong keys, and everybody together', async () => {
    const wrongKey = () => { throw new NoLog('QRZ doesn’t know this key.', 401); };
    const run = async (limits, log, n) => { const s = await serve({ log }, limits), out = []; try { for (let i = 0; i < n; i++) out.push(await s.post('/api/v2/log', SPAN)); } finally { await s.stop(); } return out; };
    const many = await run({ asks: 2 }, async () => PAGE, 3);
    assert.deepEqual(many.map((r) => r.status), [200, 200, 429]); assert.ok(Number(many[2].headers.get('retry-after')) > 3000);
    let reached = 0;
    const guesses = await run({ wrong: 2 }, () => { reached += 1; wrongKey(); }, 5);
    assert.deepEqual(guesses.map((r) => r.status), [401, 401, 401, 429, 429]); assert.equal(reached, 3);
    assert.deepEqual((await run({ everybody: 1 }, async () => PAGE, 2)).map((r) => r.status), [200, 503]);
  });
});
