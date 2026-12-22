import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { describe, test } from 'node:test';
import { check } from '../src/check.js';
import { mark } from '../src/git.js';
import { repo, traps } from './traps.js';

const opts = { timeout: 60 };
describe('traps', { concurrency: 4 }, () => {
for (const t of traps) {
  test(t.name, async () => {
    const r = repo('shop');
    try {
      t.build(r, () => mark(r.dir));
      const before = r.git('status', '--porcelain', '-uall');
      const got = await check(t.cmd, { cwd: r.dir, ...opts });
      assert.ok((t.wants ?? [t.truth]).includes(got.verdict), `${got.verdict}: ${JSON.stringify(got.tests, null, 1)}`);
      if (t.setup) assert.equal((await check(t.cmd, { cwd: r.dir, setup: t.setup, ...opts })).verdict, t.truth);
      if (t.mixed) assert.deepEqual(got.tests.map((x) => x.verdict).sort(), ['already-broken', 'yours']);
      assert.equal(r.git('status', '--porcelain', '-uall'), before, 'the working tree must not change');
      assert.equal(r.git('worktree', 'list').trim().split('\n').length, 1, 'the clean copy must be removed');
    } finally { r.drop(); }
  });
}
});

test('blames the branch, not the session', async () => {
  const r = repo('shop');
  try {
    traps.find((t) => t.name.startsWith('your own')).build(r, () => mark(r.dir));
    const got = await check('node --test', { cwd: r.dir, ...opts });
    assert.equal(got.tests[0].since, 'branch');
  } finally { r.drop(); }
});

test('command line: exit code and json', () => {
  const r = repo('shop');
  try {
    traps[0].build(r);
    let e;
    try { execFileSync('node', [new URL('../bin/alibi.js', import.meta.url).pathname, '--json', '--runs', '1', '--', 'node', '--test'], { cwd: r.dir, encoding: 'utf8' }); } catch (x) { e = x; }
    assert.equal(e.status, 1);
    assert.equal(JSON.parse(e.stdout).tests[0].verdict, 'yours');
  } finally { r.drop(); }
});
