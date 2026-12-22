// Real bug fixes from real projects, played backwards, so the right answer is known.
// For a commit that fixed a bug and added a test, undoing only the source part brings the bug back.
//   A  the agent brings it back, uncommitted            -> this change broke it
//   B  the agent commits it, then edits the README      -> this change broke it
//   C  it is already on main, the agent edits the README -> already broken
//   node test/real.js <repos folder> <node_modules with vitest> <commits per repo> [repo...]
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { check } from '../src/check.js';
import { runTest } from '../src/sandbox.js';

const [root, mods, want, ...only] = process.argv.slice(2);
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.hooksPath=/dev/null', ...a], { cwd, stdio: 'pipe', encoding: 'utf8', maxBuffer: 1 << 28 }).trim();
const python = { src: /^src\/.*\.py$/, test: /^tests\/test_\w+\.py$/, cmd: (t) => `.venv/bin/python -m pytest -q ${t.join(' ')}`,
  setup(dir) { // the same as an editable install: a .pth file that points at this folder
    execFileSync('uv', ['venv', '-q', '--python', '3.13', '.venv'], { cwd: dir, stdio: 'pipe' });
    execFileSync('uv', ['pip', 'install', '-q', '--python', '.venv/bin/python', 'pytest', 'hypothesis', 'freezegun', 'cloudpickle'], { cwd: dir, stdio: 'pipe' });
    fs.writeFileSync(path.join(dir, '.venv/lib/python3.13/site-packages/local.pth'), `${dir}/src\n`);
  } };
const golang = { src: /^[^/]+(?<!_test)\.go$/, test: /^[^/]+_test\.go$/, cmd: () => 'go test .', setup() {} };
const REPOS = {
  click: python, attrs: python, itsdangerous: python, uuid: golang, mux: golang,
  'commander.js': { src: /^(lib\/.*|index)\.js$/, test: /^tests\/[\w.-]+\.test\.js$/, cmd: (t) => `node --test ${t.join(' ')}`, setup() {} },
  ufo: { src: /^src\/.*\.ts$/, test: /^test\/[\w.-]+\.test\.ts$/, cmd: (t) => `npx vitest run ${t.join(' ')}`,
    setup(dir) { execFileSync('cp', ['-al', mods, path.join(dir, 'node_modules')]); } },
};

/** What most agents do: put the change aside, rerun in place, compare the names. */
async function stash(cmd, dir) {
  const three = async () => { const o = []; for (let i = 0; i < 3; i++) o.push(await runTest(cmd, dir, { timeout: 90 })); return o; };
  const red = (rs) => rs.filter((x) => !x.ok).length;
  const names = (rs) => new Set(rs.flatMap((x) => [...x.failed.keys()]));
  const mine = await three();
  git(dir, 'stash', '-u');
  const base = await three();
  git(dir, 'stash', 'pop');
  if (red(mine) % 3 || red(base) % 3) return 'flaky';
  return !red(base) || [...names(mine)].some((n) => !names(base).has(n)) ? 'yours' : 'already-broken';
}

async function project(name) {
  const c = REPOS[name];
  const from = path.join(root, name);
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'real-')));
  const dir = path.join(tmp, name);
  git(tmp, 'clone', '-q', from, dir);
  git(dir, 'remote', 'remove', 'origin');
  for (const b of git(dir, 'branch', '--format=%(refname:short)').split('\n')) if (!b.includes('(')) git(dir, 'branch', '-m', b, 'upstream-copy');
  fs.appendFileSync(path.join(dir, '.git/info/exclude'), '\n.venv\nnode_modules\n__pycache__\n');
  c.setup(dir);
  const rows = [];
  let tried = 0;
  for (const sha of git(dir, 'log', '--no-merges', '--format=%H', '-400').split('\n')) {
    if (rows.length >= want * 3 || tried > want * 6) break;
    const files = git(dir, 'diff', '--name-status', '--no-renames', `${sha}~1`, sha).split('\n').map((l) => l.split('\t'));
    const src = files.filter(([s, f]) => s === 'M' && c.src.test(f)).map(([, f]) => f);
    const tests = files.filter(([s, f]) => s !== 'D' && c.test.test(f)).map(([, f]) => f);
    if (!src.length || !tests.length || tests.length > 3) continue;
    tried++;
    const cmd = c.cmd(tests);
    const start = (branch) => { git(dir, 'checkout', '-qf', '-B', branch, sha); git(dir, 'clean', '-fdq'); };
    const undo = () => git(dir, 'checkout', `${sha}~1`, '--', ...src);
    const readme = () => fs.appendFileSync(path.join(dir, git(dir, 'ls-files', ':(icase,top,glob)readme*').split('\n')[0]), '\nmore\n');
    start('main');
    if (!(await runTest(cmd, dir, { timeout: 90 })).ok) continue; // must be green with the fix
    undo();
    if ((await runTest(cmd, dir, { timeout: 90 })).ok) continue; // and red without it
    const stories = {
      A: ['yours', () => { start('main'); undo(); git(dir, 'reset', '-q'); }],
      B: ['yours', () => { start('main'); git(dir, 'checkout', '-qb', `agent-${sha.slice(0, 7)}`); undo(); git(dir, 'commit', '-qam', 'refactor'); readme(); }],
      C: ['already-broken', () => { start('main'); undo(); git(dir, 'commit', '-qam', 'broken'); readme(); }],
    };
    for (const [story, [truth, set]] of Object.entries(stories)) {
      set();
      const before = git(dir, 'status', '--porcelain') + git(dir, 'diff', 'HEAD');
      const t0 = Date.now();
      const got = await check(cmd, { cwd: dir, timeout: 90 });
      const secs = (Date.now() - t0) / 1000;
      const touched = before !== git(dir, 'status', '--porcelain') + git(dir, 'diff', 'HEAD');
      const row = { repo: name, commit: sha.slice(0, 7), subject: git(dir, 'log', '-1', '--format=%s', sha).slice(0, 60), story, truth, alibi: got.verdict, stash: await stash(cmd, dir), secs, tests: got.tests.map((t) => [t.test, t.verdict, t.why, t.message.slice(0, 160)]), touched, tripwire: got.tripwire };
      rows.push(row);
      console.log(JSON.stringify(row));
    }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
}
await Promise.all((only.length ? only : Object.keys(REPOS)).map((n) => project(n).catch((e) => console.log(JSON.stringify({ repo: n, crash: e.message.slice(0, 400) })))));
