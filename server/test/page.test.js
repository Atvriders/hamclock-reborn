// One process for page and data, when the site has been built next to the server.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { mountPage } from '../src/page.js';

const folder = mkdtempSync(path.join(os.tmpdir(), 'page-')), site = path.join(folder, 'dist');
let server, base;
before(async () => {
  mkdirSync(path.join(site, 'assets'), { recursive: true });
  writeFileSync(path.join(site, 'index.html'), '<title>the page</title>');
  writeFileSync(path.join(site, 'assets', 'app-1a2b.js'), 'go()');
  writeFileSync(path.join(folder, 'secret.txt'), 'not yours');
  const app = express();
  app.get('/api/v2/status', (_req, res) => void res.json([]));
  assert.equal(mountPage(app, site), true);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); rmSync(folder, { recursive: true, force: true }); });

test('the page is asked for anew, its files are kept for good', async () => {
  const page = await fetch(`${base}/`);
  assert.match(await page.text(), /the page/);
  assert.equal(page.headers.get('cache-control'), 'no-cache');
  const file = await fetch(`${base}/assets/app-1a2b.js`);
  assert.equal(await file.text(), 'go()');
  assert.match(file.headers.get('cache-control'), /max-age=31536000, immutable/);
});

test('the data stays where it was, and nothing outside the folder gets out', async () => {
  assert.deepEqual(await (await fetch(`${base}/api/v2/status`)).json(), []);
  assert.equal((await fetch(`${base}/assets/app-old.js`)).status, 404);
  for (const p of ['/..%2fsecret.txt', '/%2e%2e/secret.txt', '/assets/..%2f..%2fsecret.txt', '/secret.txt']) assert.notEqual((await fetch(base + p)).status, 200, p);
});

test('without a built page the server is only a server', () => {
  const app = express();
  assert.equal(mountPage(app, path.join(folder, 'nowhere')), false);
});
