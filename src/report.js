import { short } from './git.js';

const on = process.stdout.isTTY && !process.env.NO_COLOR || !!process.env.FORCE_COLOR;
const paint = (n) => (s) => (on ? `\x1b[${n}m${s}\x1b[0m` : s);
const [bold, dim, red, green, yellow] = [1, 2, 31, 32, 33].map(paint);

const HEAD = {
  passes: () => green(bold('PASSES.')) + ' Nothing to explain.',
  yours: (r) => red(bold('NO ALIBI.')) + ` ${blame(r)} broke it.`,
  'already-broken': () => green(bold('ALIBI HOLDS.')) + ' It was already broken.',
  flaky: () => yellow(bold('FLAKY.')) + ' It passes and fails on the same code.',
  'cant-tell': () => yellow(bold('CAN\'T TELL.')) + ' Don\'t call it already broken yet.',
  'this-folder': () => yellow(bold('NOT THE CODE.')) + ' It only fails in this folder.',
};
const blame = ({ comparedWith: c }) => ({ start: 'This session', main: 'This branch', head: 'The uncommitted work' }[c?.key] ?? `Something after ${c?.label}`);
const TAG = { yours: 'broke it', 'already-broken': 'already broken', flaky: 'flaky', 'cant-tell': 'can\'t tell', 'this-folder': 'this folder' };
const color = { yours: red, 'already-broken': green };

const cols = Math.max(50, Math.min(process.stdout.columns || 100, 100));
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const oneLine = (s, n) => clip(s.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 2).join(' '), n);
function wrap(s, pad) {
  const lines = [''];
  for (const w of s.split(' ')) {
    if (lines.at(-1) && pad + lines.at(-1).length + w.length + 1 > cols) lines.push('');
    lines[lines.length - 1] += (lines.at(-1) ? ' ' : '') + w;
  }
  return lines.map((l) => ' '.repeat(pad) + l);
}

export function text(r) {
  const out = ['', `${bold('alibi')}  ${clip(r.command, cols - 8)}`, ''];
  const width = Math.max(...r.sides.map((s) => s.label.length)) + 2;
  for (const s of r.sides) {
    const id = s.sha && s.key !== 'copy' && s.key !== 'start' ? short(s.sha) : '';
    const marks = s.error ? yellow('did not run') : s.runs.map((x) => (x.ok ? green('pass') : red('FAIL'))).join(' ');
    out.push(`  ${s.label.padEnd(width)}${dim(id.padEnd(9))}${marks}`);
  }
  out.push('', `  ${HEAD[r.verdict](r)}`);
  const groups = new Map();
  for (const t of r.tests) {
    const key = `${t.verdict}|${t.why}`;
    groups.set(key, [...(groups.get(key) || []), t]);
  }
  for (const list of groups.values()) {
    const { verdict, why } = list[0];
    out.push('');
    for (const t of list.slice(0, 8)) {
      out.push(`  ${(color[verdict] || yellow)(TAG[verdict])}  ${clip(t.test, cols - TAG[verdict].length - 5)}`);
      for (const [when, message] of [['before:', t.then], ['now:', t.message]]) {
        if (!message) continue;
        const [first, ...rest] = wrap(oneLine(message, 180), 12);
        out.push(dim(`    ${when.padEnd(8)}${first.trimStart()}`), ...rest.map(dim));
      }
    }
    if (list.length > 8) out.push(dim(`    and ${list.length - 8} more`));
    out.push(...wrap(why, 4));
  }
  if (r.tests.some((t) => t.fix === 'setup')) out.push('', ...wrap('Next: run it again with --setup and your install command, like --setup "npm ci".', 2));
  for (const n of r.notes) out.push('', ...wrap(n, 2).map(dim));
  return `${out.join('\n')}\n`;
}

export function json(r) {
  return JSON.stringify({
    verdict: r.verdict,
    command: r.command,
    comparedWith: r.comparedWith && `${r.comparedWith.label} (${short(r.comparedWith.sha)})`,
    tests: r.tests.map(({ test, verdict, why, message, then, since }) => ({ test, verdict, why, error: message, errorBefore: then, brokenSince: since })),
    runs: r.sides.map((s) => ({ version: s.label, commit: s.key === 'copy' ? undefined : s.sha ?? undefined, results: s.runs.map((x) => (x.ok ? 'pass' : 'fail')), error: s.error ?? undefined })),
    sharedFolders: r.shared, notes: r.notes,
  }, null, 2);
}
