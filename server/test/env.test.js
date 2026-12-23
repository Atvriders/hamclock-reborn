import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { env } from '../src/env.js';

test('settings go by the new name, and the old one still works', () => {
  assert.equal(env('NOT_SET_ANYWHERE'), undefined);
  process.env.HAMCLOCK_SOMETHING = 'old';
  assert.equal(env('SOMETHING'), 'old');
  process.env.HAMHQ_SOMETHING = 'new';
  assert.equal(env('SOMETHING'), 'new');
  // An empty value is how a compose file says "not set"
  process.env.HAMHQ_SOMETHING = '';
  assert.equal(env('SOMETHING'), 'old');
});

test('no part of the server reads a setting past that rule', () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(new URL(e.name + '/', d)) : [new URL(e.name, d)]));
  const files = walk(new URL('../src/', import.meta.url)).filter((f) => f.pathname.endsWith('.js') && !f.pathname.endsWith('/env.js'));
  assert.ok(files.length > 10);
  for (const f of files) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /process\.env\.HAM/, f.pathname);
});
