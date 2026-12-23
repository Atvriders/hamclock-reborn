// How the server introduces itself. Spothole's conditions of use and the National
// Weather Service both ask for a name that is unique and leads to somebody.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';

test('a source sees HamHQ and its address, or the name the owner of a copy has set', async (t) => {
  const seen = [];
  const source = http.createServer((req, res) => { seen.push(req.headers['user-agent']); res.end('{}'); });
  await new Promise((ready) => source.listen(0, '127.0.0.1', ready));
  t.after(() => { source.close(); delete process.env.HAMHQ_CLIENT_NAME; });
  const url = `http://127.0.0.1:${source.address().port}/`;

  delete process.env.HAMHQ_CLIENT_NAME; delete process.env.HAMCLOCK_CLIENT_NAME;
  const ours = await import('../src/feeds/core.js?ours');
  await ours.getJson(url);
  await ours.getText(url, { headers: { accept: 'text/csv' }, conditional: true });
  process.env.HAMHQ_CLIENT_NAME = 'MyShack/1.0 (+https://example.org)';
  const theirs = await import('../src/feeds/core.js?theirs');
  await theirs.getBuffer(url);

  assert.deepEqual(seen, [...Array(2).fill('HamHQ/2.0 (+https://hamhq.app)'), 'MyShack/1.0 (+https://example.org)']);
});

test('nothing asks the outside world without that name', () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(new URL(`${e.name}/`, d)) : [new URL(e.name, d)]));
  const files = walk(new URL('../src/', import.meta.url)).filter((f) => f.pathname.endsWith('.js'));
  const asking = files.filter((f) => /\bfetch\(|\bhttps?\.(get|request)\(/.test(fs.readFileSync(f, 'utf8'))).map((f) => f.pathname.split('/').pop());
  assert.deepEqual(asking, ['core.js']);
});
