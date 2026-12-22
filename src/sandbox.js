// A throwaway copy of the repo at one version, sharing installed dependencies with the real folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { git } from './git.js';
import { parse, errorLines } from './parse.js';

const DEPS = new Set(['node_modules', '.venv', 'venv', 'vendor', '.bundle', '.yarn', '.pnp.cjs', '.pnp.loader.mjs']);
const ENV_FILE = /^\.env(\.[\w-]+)?$/;
const CACHES = new Set(['.cache', '.vite', '.vitest', '.vite-temp']);
const linkType = process.platform === 'win32' ? 'junction' : undefined;
const inside = (dir, p) => p === dir || p.startsWith(dir + path.sep);

function link(src, dst) {
  const isDir = fs.statSync(src).isDirectory();
  if (process.platform === 'win32' && !isDir) fs.copyFileSync(src, dst);
  else fs.symlinkSync(src, dst, isDir ? linkType : 'file');
}

/** node_modules is rebuilt as a real folder of links. Links to the repo's own packages (workspaces) are
 *  pointed at the copy. Sharing the folder as is would load the changed packages in the old version. */
function mirrorModules(src, dst, top, copy) {
  fs.mkdirSync(dst);
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (CACHES.has(e.name)) continue;
    const from = path.join(src, e.name);
    const to = path.join(dst, e.name);
    if (e.isDirectory() && (e.name.startsWith('@') || e.name === '.bin')) { mirrorModules(from, to, top, copy); continue; }
    let target = from;
    if (e.isSymbolicLink()) {
      try { target = fs.realpathSync(from); } catch { continue; }
      if (inside(top, target) && !path.relative(top, target).split(path.sep).includes('node_modules')) {
        target = path.join(copy, path.relative(top, target));
        if (!fs.existsSync(target)) continue; // the package doesn't exist in this version
      } else target = from;
    }
    link(target, to);
  }
}

function shareDeps(top, copy, extra, withDeps) {
  const ignored = (git(top, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z']) || '')
    .split('\0').filter(Boolean).map((p) => p.replace(/\/$/, ''));
  const shared = [];
  const wanted = ignored.filter((p) => ENV_FILE.test(path.basename(p)) || (withDeps && DEPS.has(path.basename(p))));
  if (withDeps && fs.existsSync(path.join(top, 'node_modules')) && !wanted.includes('node_modules')) wanted.push('node_modules');
  for (const rel of [...wanted, ...extra]) {
    const src = path.join(top, rel);
    const dst = path.join(copy, rel);
    if (!fs.existsSync(src) || fs.existsSync(dst) || !fs.existsSync(path.dirname(dst))) continue;
    if (path.basename(rel) === 'node_modules' && fs.statSync(src).isDirectory()) mirrorModules(src, dst, top, copy);
    else link(src, dst);
    shared.push(rel);
  }
  return shared;
}

export class Sandbox {
  constructor(top, { setup, links = [], timeout }) {
    Object.assign(this, { top: fs.realpathSync(top), setup, links, timeout });
    this.tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'alibi-')));
    this.dir = path.join(this.tmp, path.basename(this.top)); // every version runs at this same path
    this.shared = [];
  }

  /** Put one version in the folder. Returns null, or why it couldn't be prepared. */
  async load(sha) {
    this.unload();
    git(this.top, ['worktree', 'add', '--detach', '--quiet', this.dir, sha], { allowFail: false });
    this.shared = shareDeps(this.top, this.dir, this.links, !this.setup);
    if (this.setup) {
      const r = await exec(this.setup, this.dir, { env: this.env(), timeout: this.timeout });
      if (r.code !== 0) return `--setup failed (exit ${r.code}): ${errorLines(r.out).split('\n').slice(-3).join(' / ')}`;
    }
    return null;
  }

  env() {
    const env = { ...process.env, CARGO_TARGET_DIR: path.join(this.tmp, 'cargo-target') };
    const remap = (p) => (inside(this.top, p) ? path.join(this.dir, path.relative(this.top, p)) : p);
    const own = [path.join(this.dir, 'node_modules', '.bin'), path.join(this.dir, '.venv', process.platform === 'win32' ? 'Scripts' : 'bin')].filter((p) => fs.existsSync(p));
    env.PATH = [...own, ...(process.env.PATH || '').split(path.delimiter).map(remap)].join(path.delimiter);
    if (['pyproject.toml', 'setup.py', 'setup.cfg'].some((f) => fs.existsSync(path.join(this.dir, f)))) {
      // An editable install points at the real folder. The copy has to come first on the import path.
      env.PYTHONPATH = [path.join(this.dir, 'src'), this.dir, ...(process.env.PYTHONPATH ? [process.env.PYTHONPATH] : [])].join(path.delimiter);
    }
    return env;
  }

  unload() {
    if (fs.existsSync(this.dir)) {
      git(this.top, ['worktree', 'remove', '--force', this.dir]);
      fs.rmSync(this.dir, { recursive: true, force: true });
    }
  }

  close() {
    this.unload();
    fs.rmSync(this.tmp, { recursive: true, force: true });
    git(this.top, ['worktree', 'prune']);
  }
}

function exec(command, cwd, { env, timeout }) {
  return new Promise((done) => {
    const start = Date.now();
    const chunks = [];
    let size = 0;
    let timedOut = false;
    const clean = { ...env, PWD: cwd };
    for (const k of Object.keys(clean)) if (/^(npm_|INIT_CWD$|NODE_TEST_CONTEXT$|GIT_DIR$|GIT_WORK_TREE$|GIT_INDEX_FILE$)/.test(k)) delete clean[k];
    const unix = process.platform !== 'win32';
    const child = spawn(command, { cwd, env: clean, shell: true, detached: unix, stdio: ['ignore', 'pipe', 'pipe'] });
    const kill = () => {
      try { unix ? process.kill(-child.pid, 'SIGKILL') : execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F']); } catch { /* already gone */ }
    };
    const timer = setTimeout(() => { timedOut = true; kill(); }, timeout * 1000);
    process.once('exit', kill);
    const take = (b) => { if (size < 32 << 20) { chunks.push(b); size += b.length; } };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.on('error', (e) => take(Buffer.from(String(e))));
    child.on('close', (code) => {
      clearTimeout(timer);
      process.removeListener('exit', kill);
      done({ code: timedOut ? 124 : code ?? 1, out: Buffer.concat(chunks).toString('utf8') + (timedOut ? '\n[timed out]' : ''), secs: (Date.now() - start) / 1000 });
    });
  });
}

/** Run the command once and read what failed. */
export async function runTest(command, cwd, { env = process.env, timeout }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alibi-report-'));
  const report = path.join(dir, 'junit.xml');
  try {
    const r = await exec(command, cwd, {
      timeout,
      env: {
        ...env,
        PYTEST_ADDOPTS: `${env.PYTEST_ADDOPTS || ''} --junitxml=${JSON.stringify(report)}`.trim(),
        GOFLAGS: `${env.GOFLAGS || ''} -count=1`.trim(), // go remembers passes, which would hide flaky tests
      },
    });
    const parsed = r.code === 0 ? { failed: new Map(), passed: new Set(), brokenFiles: new Set() } : parse(r.out, report);
    return { ok: r.code === 0, ...r, ...parsed };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Notices when an old version quietly loads your changed files from the real folder.
 *  Sets the access time of those files back, then checks whether anything read them. */
export class Tripwire {
  constructor(top, files) {
    this.files = [];
    if (process.platform === 'win32') return;
    for (const rel of files.slice(0, 500)) {
      const p = path.join(top, rel);
      if (!fs.existsSync(p) || !fs.statSync(p).isFile()) continue;
      this.files.push(p);
      const m = /^(.*)\.py$/.exec(path.basename(p)); // python reads the compiled file instead
      const cache = path.join(path.dirname(p), '__pycache__');
      if (m && fs.existsSync(cache)) for (const f of fs.readdirSync(cache)) if (f.startsWith(`${m[1]}.`) && f.endsWith('.pyc')) this.files.push(path.join(cache, f));
    }
    if (this.files.length && !this.works(top)) this.files = [];
  }

  static old(files) {
    for (let i = 0; i < files.length; i += 200) execFileSync('touch', ['-a', '-t', '200101010000', '--', ...files.slice(i, i + 200)]);
  }

  works(top) { // some disks don't record reads at all
    const probe = path.join(path.resolve(top, git(top, ['rev-parse', '--git-dir'])), `alibi-probe-${process.pid}`);
    try {
      fs.writeFileSync(probe, 'x');
      Tripwire.old([probe]);
      fs.readFileSync(probe);
      return fs.statSync(probe).atime.getFullYear() > 2001;
    } catch { return false; } finally { fs.rmSync(probe, { force: true }); }
  }

  get armed() { return this.files.length > 0; }
  set() {
    if (!this.armed) return;
    this.before = this.files.map((f) => fs.statSync(f).atime);
    Tripwire.old(this.files);
  }

  /** Files read since set(). */
  read() {
    return this.files.filter((f) => { try { return fs.statSync(f).atime.getFullYear() > 2001; } catch { return false; } });
  }
}
