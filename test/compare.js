// The same repos, judged by alibi and by the two usual shortcuts. Prints a table.
//   simple: rerun in a clean checkout, sharing installed packages, and compare the names of failing tests
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { check } from '../src/check.js';
import { mark } from '../src/git.js';
import { runTest } from '../src/sandbox.js';
import { repo, traps } from './traps.js';

async function simple(cmd, r, ref) {
  const git = (...a) => execFileSync('git', a, { cwd: r.dir, stdio: 'pipe', encoding: 'utf8' }).trim();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'simple-'));
  const copy = path.join(tmp, 'shop');
  const three = async (cwd) => { const o = []; for (let i = 0; i < 3; i++) o.push(await runTest(cmd, cwd, { timeout: 60 })); return o; };
  try {
    const mine = await three(r.dir);
    git('worktree', 'add', '--detach', '-q', copy, ref);
    if (fs.existsSync(path.join(r.dir, 'node_modules'))) fs.symlinkSync(path.join(r.dir, 'node_modules'), path.join(copy, 'node_modules'));
    const base = await three(copy);
    const red = (rs) => rs.filter((x) => !x.ok).length;
    const names = (rs) => new Set(rs.flatMap((x) => [...x.failed.keys()]));
    if (red(mine) % 3 || red(base) % 3) return 'flaky';
    if (!red(base) || [...names(mine)].some((n) => !names(base).has(n))) return 'yours';
    return 'already-broken';
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

async function one(t) {
  const fresh = async (fn) => { const r = repo('shop'); try { t.build(r, () => mark(r.dir)); return await fn(r); } finally { r.drop(); } };
  const [head, main, alibi] = await Promise.all([fresh((r) => simple(t.cmd, r, 'HEAD')), fresh((r) => simple(t.cmd, r, 'main')), fresh((r) => check(t.cmd, { cwd: r.dir, timeout: 60 }).then((x) => x.verdict))]);
  return { case: t.name, truth: t.truth, 'without uncommitted changes': head, 'on main': main, alibi };
}
const rows = [];
for (let i = 0; i < traps.length; i += 2) rows.push(...await Promise.all(traps.slice(i, i + 2).map(one)));
if (process.argv.includes('--json')) console.log(JSON.stringify(rows, null, 1)); else console.table(rows);
