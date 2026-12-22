import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const markRef = (session) => `refs/worktree/alibi/${/^[\w-]{1,64}$/.test(session || '') ? session : 'mark'}`;
const NO_HOOKS = ['-c', `core.hooksPath=${os.devNull}`];

export function git(cwd, args, { env, allowFail = true } = {}) {
  try {
    return execFileSync('git', [...NO_HOOKS, ...args], {
      cwd, encoding: 'utf8', maxBuffer: 256 << 20, env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    }).replace(/\n$/, '');
  } catch (e) {
    if (allowFail) return null;
    throw new Error(`git ${args[0]} failed: ${String(e.stderr || e.message).trim()}`);
  }
}

export const topLevel = (cwd) => git(cwd, ['rev-parse', '--show-toplevel']);
export const resolve = (top, ref) => git(top, ['rev-parse', '-q', '--verify', `${ref}^{commit}`]);
export const treeOf = (top, ref) => git(top, ['rev-parse', '-q', '--verify', `${ref}^{tree}`]);
export const short = (sha) => sha.slice(0, 7);
export const isAncestor = (top, a, b) => git(top, ['merge-base', '--is-ancestor', a, b]) !== null;

/** Commit object holding the working tree as it is now, untracked files included.
 *  Uses a private index, so the real index, HEAD and files are not modified. */
export function snapshot(top) {
  const head = resolve(top, 'HEAD');
  if (!head) throw new Error('this repository has no commits yet, so there is nothing to compare with');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alibi-index-'));
  const index = path.join(dir, 'index');
  try {
    const real = path.resolve(top, git(top, ['rev-parse', '--git-path', 'index']));
    if (fs.existsSync(real)) {
      fs.copyFileSync(real, index);
      // git trusts file times older than the index. A fresh copy looks newer than an edit made in the same
      // second as the last commit, and that edit would be missed. An older time makes git read those files.
      const t = Math.floor(fs.statSync(real).mtimeMs / 1000) - 1;
      fs.utimesSync(index, t, t);
    }
    const env = {
      GIT_INDEX_FILE: index,
      GIT_AUTHOR_NAME: 'alibi', GIT_AUTHOR_EMAIL: 'alibi@localhost',
      GIT_COMMITTER_NAME: 'alibi', GIT_COMMITTER_EMAIL: 'alibi@localhost',
    };
    git(top, ['add', '-A', '--', '.', ':(exclude,glob)**/node_modules/**'], { env, allowFail: false });
    const tree = git(top, ['write-tree'], { env, allowFail: false });
    return git(top, ['commit-tree', tree, '-p', head, '-m', 'alibi snapshot'], { env, allowFail: false });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Remember the current state as "before the agent touched anything". Kept per worktree and per session. */
export function mark(top, session) {
  const sha = snapshot(top);
  git(top, ['update-ref', markRef(session), sha], { allowFail: false });
  return sha;
}

export const findMark = (top, session) => (session && resolve(top, markRef(session))) || resolve(top, markRef());

/** Where this branch left main, or null when HEAD is not ahead of any main branch. */
export function forkPoint(top) {
  const head = resolve(top, 'HEAD');
  for (const ref of ['origin/HEAD', 'origin/main', 'origin/master', 'upstream/main', 'upstream/master', 'main', 'master']) {
    if (!resolve(top, ref)) continue;
    const sha = git(top, ['merge-base', 'HEAD', ref]);
    if (sha) return { sha, ref, ahead: sha !== head };
  }
  return null;
}

/** The earlier versions worth running, oldest first: [{ key, sha, label }]. The last one is the reference. */
export function timeline(top, now, { base, session } = {}) {
  const notes = [];
  if (base) {
    const sha = resolve(top, base);
    if (!sha) throw new Error(`can't find ${JSON.stringify(base)}`);
    return { points: [{ key: 'base', sha, label: base }], notes };
  }
  const head = resolve(top, 'HEAD');
  const nowTree = treeOf(top, now);
  const same = (sha) => treeOf(top, sha) === nowTree;
  const fork = forkPoint(top);
  const marked = findMark(top, session);
  const points = [];

  if (fork) points.push({ key: 'main', sha: fork.sha, label: fork.ref.replace(/^origin\/HEAD$/, 'origin') });
  if (marked) {
    const started = resolve(top, `${marked}~1`);
    if (!isAncestor(top, started, 'HEAD')) notes.push('Ignored the session mark: it was made on another branch.');
    else if (fork && !isAncestor(top, fork.sha, marked)) notes.push('Ignored the session mark: newer commits were pulled in after it.');
    else points.push({ key: 'start', sha: marked, label: 'session start' });
  }
  const useful = points.filter((p, i) => !same(p.sha) && points.findIndex((q) => treeOf(top, q.sha) === treeOf(top, p.sha)) === i);
  if (useful.length) return { points: useful, notes };

  // On main itself, no mark: the last commit if there is uncommitted work, otherwise the one before it.
  if (!same(head)) return { points: [{ key: 'head', sha: head, label: 'last commit' }], notes };
  const parent = resolve(top, 'HEAD~1');
  if (!parent) throw new Error('nothing to compare with: no uncommitted changes and no earlier commit');
  notes.push('No branch and no uncommitted work here, so this compares with the commit before the last one. Use --base to pick another.');
  return { points: [{ key: 'parent', sha: parent, label: 'previous commit' }], notes };
}

export const changedFiles = (top, a, b) =>
  (git(top, ['diff', '--name-only', '--no-renames', '-z', a, b]) || '').split('\0').filter(Boolean);

export const showFile = (top, sha, file) => git(top, ['show', `${sha}:${file}`]);

/** Does this text appear anywhere in the tracked files of that version? */
export const mentions = (top, sha, text) => git(top, ['grep', '-qF', '-e', text, sha, '--']) !== null;
