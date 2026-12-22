import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide, leaf, runsNeeded } from '../src/decide.js';

const run = (failed = {}, more = {}) => ({ ok: !Object.keys(failed).length, out: '', failed: new Map(Object.entries(failed)), passed: new Set(), brokenFiles: new Set(), ...more });
const facts = { exists: () => true, roots: ['/work/shop'] };
const one = (mine, ref, f) => decide(['t'], { runs: mine }, { runs: ref }, { ...facts, ...f })[0].verdict;

test('compares the error, not only the name', () => {
  assert.equal(one([run({ t: 'got 3' })], [run({ t: 'got 3' })]), 'already-broken');
  assert.equal(one([run({ t: 'got 4' })], [run({ t: 'got 3' })]), 'yours');
  assert.equal(one([run({ t: 'boom at /work/shop/a.js:10:2' })], [run({ t: 'boom at /work/shop/a.js:14:2' })]), 'already-broken', 'moved lines are the same failure');
});

test('messages that change on every run', () => {
  const objs = (...ids) => ids.map((i) => run({ t: `assert 'X' == '<object obje...${i}>'` }));
  assert.equal(one(objs('7f064d0c1610', '7f1b2ac0e610'), objs('7f99aa001610', '7fe0dd12b610')), 'already-broken');
  const words = (...w) => w.map((x) => run({ t: `no user called ${x} here` }));
  assert.equal(one(words('ann', 'bob'), words('cid', 'dan')), 'already-broken');
  assert.equal(one(words('ann', 'bob'), [run({ t: 'timeout' }), run({ t: 'timeout' })]), 'cant-tell');
});

test('a test that never ran proves nothing', () => {
  const crashed = run({ 'a (could not load)': 'no module' }, { brokenFiles: new Set(['a']) });
  assert.equal(one([run({ t: 'x' })], [crashed]), 'cant-tell');
  assert.equal(one([run({ t: 'x' })], [crashed], { exists: () => false }), 'yours');
});

test('more runs for rarer failures', () => {
  assert.equal(runsNeeded(3, 3), 3);
  assert.ok(runsNeeded(1, 3) > runsNeeded(2, 3));
  assert.equal(runsNeeded(1, 100), 20);
});

test('leaf names', () => {
  assert.equal(leaf('tests.test_x.TestA::test_b[1-2]'), 'test_b');
  assert.equal(leaf('pkg › TestTax/adds_tax'), 'TestTax');
  assert.equal(leaf('a.test.ts › shop > adds tax'), 'adds tax');
});
