import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as g from '../src/git.js';
import { findClaim, hook, remember } from '../src/hook.js';
import { repo } from './traps.js';

test('finds claims about old failures', () => {
  for (const s of [
    'The 3 remaining failures are pre-existing and unrelated to my changes.',
    'Done. Two tests were already failing before I started.',
    'The billing test fails on main too.',
    'All good.\n- `cart.test.ts` failure is unrelated to this change',
    'The build was already broken.',
  ]) assert.ok(findClaim(s), s);
  for (const s of [
    'All tests pass.',
    'I haven\'t checked whether the failure is pre-existing.',
    'This is not a pre-existing failure, my change caused it.',
    'I reused the pre-existing helper in utils.',
    'The failure might be pre-existing.',
    '```\npre-existing test failure\n```',
  ]) assert.equal(findClaim(s), null, s);
});

test('sends the agent back when nothing checked the claim', () => {
  const r = repo('a');
  try {
    r.commit('one', { a: '1' });
    const at = { cwd: r.dir, session_id: 's1' };
    assert.equal(hook({ ...at, hook_event_name: 'SessionStart', source: 'startup' }), null);
    assert.ok(g.findMark(r.dir, 's1'));
    r.put({ a: '2' });
    const stop = { ...at, hook_event_name: 'Stop', last_assistant_message: 'The other test failure is pre-existing.' };
    const tree = () => g.treeOf(r.dir, g.snapshot(r.dir));
    assert.match(JSON.parse(hook(stop)).reason, /Nothing checked/);
    assert.equal(hook({ ...stop, stop_hook_active: true }), null, 'never loops');
    remember(r.dir, { tree: tree(), command: 'npm test', verdict: 'yours' });
    assert.match(JSON.parse(hook(stop)).reason, /"yours"/);
    remember(r.dir, { tree: tree(), command: 'npm test', verdict: 'already-broken' });
    assert.equal(hook(stop), null);
    r.put({ a: '3' });
    assert.match(JSON.parse(hook(stop)).reason, /Nothing checked/, 'the verdict was for older code');
  } finally { r.drop(); }
});
