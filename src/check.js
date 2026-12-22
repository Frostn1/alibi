import fs from 'node:fs';
import path from 'node:path';
import * as g from './git.js';
import { Sandbox, Tripwire, runTest } from './sandbox.js';
import { decide, failingTests, leaf, overall, runsNeeded, COMMAND } from './decide.js';

const LOCKS = {
  node_modules: /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|package\.json)$/,
  venv: /(^|\/)(requirements[\w.-]*\.txt|poetry\.lock|uv\.lock|Pipfile\.lock|pdm\.lock|pyproject\.toml|setup\.py|setup\.cfg)$/,
  vendor: /(^|\/)(Gemfile\.lock|composer\.lock)$/,
};
const depsOf = (json) => {
  try { const p = JSON.parse(json); return JSON.stringify([p.dependencies, p.devDependencies, p.peerDependencies, p.optionalDependencies, p.overrides, p.resolutions]); } catch { return json; }
};
const pyDeps = (toml) => (toml || '').split('\n').filter((l) => /^\s*["'][\w.-]+(\[.*\])?\s*([<>=!~@;].*)?["'],?\s*$|dependencies|requires/.test(l)).join('\n');

/** Files that decide which packages are installed, and that differ between two versions. */
export function changedDeps(top, a, b, files) {
  return files.filter((f) => Object.values(LOCKS).some((rx) => rx.test(f))).filter((f) => {
    const [x, y] = [g.showFile(top, a, f), g.showFile(top, b, f)];
    if (f.endsWith('package.json')) return depsOf(x) !== depsOf(y);
    if (f.endsWith('pyproject.toml')) return pyDeps(x) !== pyDeps(y);
    return true;
  });
}

export async function check(command, { cwd = process.cwd(), base, runs = 3, setup, links = [], timeout = 600, session, log = () => {} }) {
  const top = g.topLevel(cwd);
  if (!top) throw new Error('run this inside a git repository');
  const rel = path.relative(fs.realpathSync(top), fs.realpathSync(cwd));
  const now = g.snapshot(top);
  const result = { command, tree: g.treeOf(top, now), notes: [], sides: [] };

  const repeat = async (dir, env, times, label, stopOnPass) => {
    const out = [];
    for (let i = 0; i < times; i++) {
      log(`${label}: run ${i + 1} of ${times}`);
      out.push(await runTest(command, dir, { env, timeout }));
      if (stopOnPass && out[0].ok) break;
    }
    return out;
  };

  const mine = { key: 'now', label: 'now', sha: null, runs: await repeat(cwd, process.env, runs, 'your folder') };
  result.sides.push(mine);
  if (mine.runs.every((r) => r.ok)) return { ...result, verdict: 'passes', tests: [] };

  const { points, notes } = g.timeline(top, now, { base, session });
  result.notes.push(...notes);
  const tests = failingTests(mine.runs);
  const least = Math.max(runs, ...tests.map((t) => {
    const k = t === COMMAND ? mine.runs.filter((r) => !r.ok).length : mine.runs.filter((r) => r.failed.has(t)).length;
    return runsNeeded(k, runs);
  }));

  const box = new Sandbox(top, { setup, links, timeout });
  const stop = () => { box.close(); process.exit(130); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const at = async (point, times, wire) => {
      const side = { ...point, runs: [], error: await box.load(point.sha) };
      const dir = path.join(box.dir, rel);
      if (!side.error && !fs.existsSync(dir)) side.error = `The folder ${rel} doesn't exist in that version.`;
      if (!side.error) {
        wire?.set();
        side.runs = await repeat(dir, box.env(), times, point.label);
        side.leaked = wire?.read().map((f) => path.relative(top, f)) ?? [];
      }
      result.shared = box.shared;
      return side;
    };
    const factsFor = (point, files) => {
      const cache = new Map();
      const exists = (t) => {
        if (!cache.has(t)) {
          const name = leaf(t);
          const file = /\(could not (load|build)\)$/.test(t);
          const inRef = file ? g.git(top, ['cat-file', '-e', `${point.sha}:${name}`]) !== null || /could not build/.test(t) : g.mentions(top, point.sha, name);
          // A name built at run time appears in neither version. Then don't call it new.
          cache.set(t, inRef || (!file && !g.mentions(top, now, name)));
        }
        return cache.get(t);
      };
      const deps = setup || !box.shared.some((s) => !path.basename(s).startsWith('.env')) ? [] : changedDeps(top, point.sha, now, files);
      return { exists, roots: [box.dir, box.top, top], depsChanged: deps };
    };

    const judge = async (point) => {
      const files = g.changedFiles(top, point.sha, now);
      const wire = new Tripwire(top, files);
      let side = await at(point, least, wire);
      // An editor or a file watcher can trip it too, so ask twice.
      if (side.leaked?.length && side.runs.some((r) => !r.ok)) { side = await at(point, least, wire); }
      result.tripwire = wire.armed;
      const facts = { ...factsFor(point, files), leaked: side.leaked, setupError: side.error };
      return { side, facts };
    };

    const ref = points.at(-1);
    result.comparedWith = ref;
    const { side, facts } = await judge(ref);
    result.sides.unshift(side);
    let verdicts = decide(tests, mine, side, facts);

    // Blame needs a second look: does a clean copy of the current code fail as well?
    if (!side.error && verdicts.some((v) => v.verdict === 'yours' || v.verdict === 'cant-tell')) {
      const copy = await at({ key: 'copy', sha: now, label: 'now, clean copy' }, runs);
      result.sides.push(copy);
      if (!copy.error) verdicts = decide(tests, mine, side, { ...facts, copy });
    }
    // It was broken before this session. Was it already broken on main, or by the work in between?
    if (points.length > 1 && verdicts.some((v) => v.verdict === 'already-broken')) {
      const first = await judge(points[0]);
      result.sides.unshift(first.side);
      const older = decide(tests, mine, first.side, first.facts);
      verdicts = verdicts.map((v, i) => {
        if (v.verdict !== 'already-broken') return v;
        const o = older[i].verdict;
        const since = o === 'already-broken' ? `It fails on ${points[0].label} too.` : o === 'yours' ? `It passes on ${points[0].label}. The work already on this branch before the session broke it.` : '';
        return { ...v, why: `It was already failing when this session started. ${since}`.trim(), since: o === 'already-broken' ? 'main' : o === 'yours' ? 'branch' : 'unknown' };
      });
    }
    return { ...result, verdict: overall(verdicts), tests: verdicts };
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    box.close();
  }
}
