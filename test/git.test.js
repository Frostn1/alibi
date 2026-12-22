import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as g from '../src/git.js';
import { repo } from './traps.js';

test('sees an edit of the same size made right after a commit', () => {
  for (let i = 0; i < 8; i++) {
    const r = repo('a');
    try {
      r.commit('one', { 'v.txt': '1' });
      r.put({ 'v.txt': '2' });
      assert.equal(g.showFile(r.dir, g.snapshot(r.dir), 'v.txt'), '2');
    } finally { r.drop(); }
  }
});

test('the snapshot has untracked files and leaves the index alone', () => {
  const r = repo('a');
  try {
    r.commit('one', { 'a.txt': 'a', '.gitignore': 'secret\n' });
    r.put({ 'new.txt': 'n', secret: 's', 'a.txt': 'staged' });
    r.git('add', 'a.txt');
    r.put({ 'a.txt': 'later' });
    const before = r.git('status', '--porcelain');
    const sha = g.snapshot(r.dir);
    assert.equal(r.git('ls-tree', '--name-only', sha).trim(), '.gitignore\na.txt\nnew.txt');
    assert.equal(g.showFile(r.dir, sha, 'a.txt'), 'later');
    assert.equal(r.git('status', '--porcelain'), before);
  } finally { r.drop(); }
});

test('picks what to compare with', () => {
  const r = repo('a');
  try {
    r.commit('one', { a: '1' });
    r.commit('two', { a: '2' });
    const labels = (o) => g.timeline(r.dir, g.snapshot(r.dir), o).points.map((p) => p.label);
    assert.deepEqual(labels(), ['previous commit']);
    r.put({ a: '3' });
    assert.deepEqual(labels(), ['main']);
    g.mark(r.dir, 'session-1');
    r.put({ a: '4' });
    assert.deepEqual(labels({ session: 'session-1' }), ['main', 'session start']);
    assert.deepEqual(labels({ session: 'other' }), ['main'], 'marks belong to a session');
    r.git('checkout', '-qfb', 'side', 'HEAD~1');
    r.put({ a: '5' });
    const t = g.timeline(r.dir, g.snapshot(r.dir), { session: 'session-1' });
    assert.deepEqual(t.points.map((p) => p.label), ['main']);
    assert.match(t.notes[0], /another branch/);
  } finally { r.drop(); }
});
