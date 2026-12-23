import test from 'node:test';
import assert from 'node:assert/strict';
import { quiet, scriptOf } from './unattended.ts';

test('the script of a built page is found, and nothing in a page that has none', () => {
  assert.equal(scriptOf('<head>\n<script type="module" crossorigin src="/assets/index-Ab_1-x.js"></script>'), '/assets/index-Ab_1-x.js');
  assert.equal(scriptOf('<script src="/assets/index-9.js"></script>'), '/assets/index-9.js');
  assert.equal(scriptOf('<script type="module" src="/src/main.tsx"></script>'), null);
  assert.equal(scriptOf('<h1>502 Bad Gateway</h1>'), null);
  // What a proxy adds to the page is not a new version of it
  assert.equal(scriptOf('<script defer src="https://static.example.com/beacon.min.js"></script><script type="module" crossorigin src="/assets/index-2.js"></script>'), '/assets/index-2.js');
});

test('nobody is interrupted', () => {
  const nothing = { dialog: null, big: null, target: null }, min = 60_000;
  assert.equal(quiet(4 * min, nothing), false);
  assert.equal(quiet(6 * min, nothing), true);
  assert.equal(quiet(6 * min, { ...nothing, big: 'contests' }), false);
  assert.equal(quiet(31 * min, { ...nothing, target: {} }), true);
  assert.equal(quiet(600 * min, { ...nothing, dialog: 'settings' }), false);
});
