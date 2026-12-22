import { short } from './git.js';

const on = process.stdout.isTTY && !process.env.NO_COLOR || !!process.env.FORCE_COLOR;
const paint = (n) => (s) => (on ? `\x1b[${n}m${s}\x1b[0m` : s);
const [bold, dim, red, green, yellow] = [1, 2, 31, 32, 33].map(paint);

const HEAD = {
  passes: () => green(bold('PASSES.')) + ' Nothing to explain.',
  yours: () => red(bold('NO ALIBI.')) + ' This change broke it.',
  'already-broken': () => green(bold('ALIBI HOLDS.')) + ' It was already broken.',
  flaky: () => yellow(bold('FLAKY.')) + ' It passes and fails on the same code.',
  'cant-tell': () => yellow(bold('CAN\'T TELL.')) + ' Don\'t call it already broken yet.',
  'this-folder': () => yellow(bold('NOT THE CODE.')) + ' It only fails in this folder.',
};
const TAG = { yours: 'broke it', 'already-broken': 'already broken', flaky: 'flaky', 'cant-tell': 'can\'t tell', 'this-folder': 'this folder' };
const color = { yours: red, 'already-broken': green };

const clip = (s, n = 110) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const oneLine = (s) => clip(s.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 2).join('  '));

export function text(r) {
  const out = ['', `${bold('alibi')}  ${clip(r.command, 90)}`, ''];
  const width = Math.max(...r.sides.map((s) => s.label.length)) + 2;
  for (const s of r.sides) {
    const id = s.sha && s.key !== 'copy' && s.key !== 'start' ? short(s.sha) : '';
    const marks = s.error ? yellow('did not run') : s.runs.map((x) => (x.ok ? green('pass') : red('FAIL'))).join(' ');
    out.push(`  ${s.label.padEnd(width)}${dim(id.padEnd(9))}${marks}`);
  }
  out.push('', `  ${HEAD[r.verdict]()}`);
  const groups = new Map();
  for (const t of r.tests) {
    const key = `${t.verdict}|${t.why}`;
    groups.set(key, [...(groups.get(key) || []), t]);
  }
  for (const list of groups.values()) {
    const { verdict, why } = list[0];
    out.push('');
    for (const t of list.slice(0, 8)) {
      out.push(`  ${(color[verdict] || yellow)(TAG[verdict].padEnd(15))} ${clip(t.test, 90)}`);
      if (t.then) out.push(dim(`${' '.repeat(18)}before: ${oneLine(t.then)}`), dim(`${' '.repeat(18)}now:    ${oneLine(t.message)}`));
      else if (t.message) out.push(dim(`${' '.repeat(18)}${oneLine(t.message)}`));
    }
    if (list.length > 8) out.push(dim(`${' '.repeat(18)}and ${list.length - 8} more`));
    out.push(`${' '.repeat(18)}${why}`);
  }
  if (r.tests.some((t) => t.fix === 'setup')) out.push('', '  Next: run it again with --setup and your install command, like --setup "npm ci".');
  for (const n of r.notes) out.push('', dim(`  ${n}`));
  return `${out.join('\n')}\n`;
}

export function json(r) {
  return JSON.stringify({
    verdict: r.verdict,
    command: r.command,
    tests: r.tests.map(({ test, verdict, why, message, then, since }) => ({ test, verdict, why, error: message, errorBefore: then, brokenSince: since })),
    runs: r.sides.map((s) => ({ version: s.label, commit: s.key === 'copy' ? undefined : s.sha ?? undefined, results: s.runs.map((x) => (x.ok ? 'pass' : 'fail')), error: s.error ?? undefined })),
    sharedFolders: r.shared, notes: r.notes,
  }, null, 2);
}
