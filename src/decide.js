// Pure logic: from runs of each version to a verdict per failing test.
import { errorLines, signature } from './parse.js';

export const COMMAND = '(the command)';
const COULD_NOT = / \(could not (load|build)\)$/;

/** Every test that failed at least once in these runs. Falls back to the command when no names were readable. */
export function failingTests(runs) {
  const names = new Set();
  for (const r of runs) if (!r.ok) for (const n of r.failed.keys()) names.add(n);
  if (!names.size && runs.some((r) => !r.ok)) names.add(COMMAND);
  return [...names];
}

export const messageOf = (run, test) => (test === COMMAND ? errorLines(run.out) : run.failed.get(test) ?? '');
const failedIn = (run, test) => !run.ok && (test === COMMAND || run.failed.has(test));

function signatures(runs, test, roots) {
  const one = (digits) => new Set(runs.filter((r) => failedIn(r, test)).map((r) => signature(messageOf(r, test), roots, { digits })));
  return { exact: one(false), loose: one(true) };
}

/** Same failure on both sides? 'same', 'different', or 'unclear' when the message changes on every run.
 *  Numbers count (got 3 and got 4 are different failures), unless they already change from run to run. */
export function compareFailures(a, b) {
  const meet = (x, y) => [...x].some((v) => y.has(v));
  if (meet(a.exact, b.exact)) return 'same';
  if (a.exact.size <= 1 && b.exact.size <= 1) return 'different';
  if (meet(a.loose, b.loose)) return 'same';
  const steady = (set) => {
    const all = [...set].map((m) => m.split(' '));
    return all[0].filter((w) => all.every((o) => o.includes(w))).join(' ');
  };
  return steady(a.exact) === steady(b.exact) ? 'same' : 'unclear';
}

/** The bare name to look for in the source: last part, no parameters. */
export function leaf(test) {
  const last = test.replace(COULD_NOT, '').split(/ › |::| > /).at(-1);
  return (/^Test\w+\//.test(last) ? last.split('/')[0] : last).replace(/\[.*\]$/, '').trim();
}

/** What a version did with a test: fails | sometimes | passes | missing | not-run. `exists(test)` looks in its source. */
export function statusOf(test, runs, exists) {
  const n = runs.filter((r) => failedIn(r, test)).length;
  if (n === runs.length) return 'fails';
  if (n > 0) return 'sometimes';
  if (test === COMMAND) return runs.every((r) => r.ok) ? 'passes' : 'not-run';
  if (runs.some((r) => r.passed.has(test))) return 'passes';
  if (runs.every((r) => r.ok)) return exists(test) ? 'passes' : 'missing';
  if (!exists(test)) return 'missing';
  // Red for some other reason. Did it get as far as this test?
  const started = runs.every((r) => r.ok || (r.failed.size > 0 && r.passed.size + r.failed.size > r.brokenFiles.size && ![...r.brokenFiles].some((f) => test.includes(f) || test.startsWith(f.replace(/\//g, '.')))));
  const listed = runs.some((r) => r.passed.size > 0); // the runner lists passes, so silence means it never ran
  return started && !listed ? 'passes' : 'not-run';
}

/** How many clean runs it takes to be about 95% sure a test that fails k of n times would have shown up.
 *  The rate is a guess from few runs, so it is taken a bit lower than measured. */
export const runsNeeded = (k, n) => (k >= n ? n : Math.min(20, Math.ceil(Math.log(0.05) / Math.log(1 - k / (n + 1)))));

/**
 * mine/ref: { runs }, facts: { exists, roots, depsChanged, leaked, copy: { runs } | null, setupError }
 * -> { test, verdict, why }[]
 */
export function decide(tests, mine, ref, facts) {
  return tests.map((test) => {
    const k = mine.runs.filter((r) => failedIn(r, test)).length;
    const n = mine.runs.length;
    const message = messageOf(mine.runs.find((r) => failedIn(r, test)), test);
    const say = (verdict, why, extra) => ({ test, verdict, why, message, ...extra });
    if (facts.setupError) return say('cant-tell', facts.setupError);

    const status = statusOf(test, ref.runs, facts.exists);
    const then = status === 'fails' || status === 'sometimes' ? messageOf(ref.runs.find((r) => failedIn(r, test)), test) : undefined;
    const match = then !== undefined && compareFailures(signatures(mine.runs, test, facts.roots), signatures(ref.runs, test, facts.roots));

    if (status === 'fails' && match === 'same') {
      if (facts.leaked?.length) return say('cant-tell', `The old version loaded your changed files (${facts.leaked.slice(0, 2).join(', ')}), so it wasn't really the old version.`);
      if (facts.depsChanged?.length) return say('cant-tell', `${facts.depsChanged.join(', ')} changed too, and the old version ran with the packages installed now.`, { fix: 'setup' });
      return say('already-broken', 'It failed the same way before.');
    }
    if (status === 'fails' && match === 'unclear') return say('cant-tell', 'It fails before and after, but the error text changes on every run, so the two can\'t be compared.', { then });
    if (status === 'fails' && test === COMMAND) return say('cant-tell', 'It fails before and after, but the errors are different, and no test names could be read.', { then });
    if (status === 'fails') return say('yours', 'It failed before too, but with a different error. The error you see now is new.', { then });
    if (status === 'sometimes') return say('flaky', `It already failed ${ref.runs.filter((r) => failedIn(r, test)).length} of ${ref.runs.length} times before.`, { then });
    if (status === 'not-run') {
      const copyWorks = facts.copy && facts.copy.runs.some((r) => failedIn(r, test) && compareFailures(signatures(mine.runs, test, facts.roots), signatures([r], test, facts.roots)) !== 'different');
      return copyWorks
        ? say('cant-tell', 'This test exists in the old version but never got to run there.', { then: errorLines(ref.runs[0].out).split('\n').slice(0, 2).join('\n') })
        : say('cant-tell', 'The command doesn\'t run in a clean copy of the repo, so there is nothing to compare.', { fix: 'setup', then: errorLines(ref.runs[0].out).split('\n').slice(0, 2).join('\n') });
    }
    if (facts.copy && facts.copy.runs.length && facts.copy.runs.every((r) => r.ok || (statusOf(test, [r], () => true) === 'passes'))) {
      if (k === n) return say('this-folder', 'A clean copy of the same code passes. Something in this folder that git ignores is causing it, like a stale build, a cache or an .env file.');
    }
    if (k < n) {
      if (ref.runs.length >= runsNeeded(k, n)) return say('yours', `It fails ${k} of ${n} times now and never failed in ${ref.runs.length} runs before. This change made it flaky.`);
      return say('flaky', `It fails ${k} of ${n} times on the same code. Not enough runs to say if it did before.`);
    }
    if (status === 'missing') return say('yours', 'This test didn\'t exist before, so it can\'t have been failing.');
    return say('yours', 'It passed before.');
  });
}

const ORDER = ['yours', 'cant-tell', 'this-folder', 'flaky', 'already-broken'];
export const overall = (results) => ORDER.find((v) => results.some((r) => r.verdict === v)) ?? 'passes';
export const EXIT = { passes: 0, 'already-broken': 0, yours: 1, flaky: 3, 'cant-tell': 4, 'this-folder': 5 };
