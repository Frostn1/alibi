// Reads test runner output into { failed: Map<name, message>, passed: Set<name>, brokenFiles: Set<string> }.
// "brokenFiles" are files or packages that never got as far as running their tests.
import fs from 'node:fs';

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
export const strip = (s) => s.replace(ANSI, '').replace(/\r\n?/g, '\n');

const unxml = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

export function junit(xml) {
  const r = empty();
  const attr = (tag, name) => unxml(new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1] ?? '');
  for (const m of xml.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const [, tag, body = ''] = m;
    const cls = attr(tag, 'classname');
    const name = attr(tag, 'name');
    const bad = /<(failure|error)\b([^>]*)>([\s\S]*?)<\/\1>|<(failure|error)\b([^>]*)\/>/.exec(body);
    if (!bad) { if (!/<skipped\b/.test(body)) r.passed.add(cls ? `${cls}::${name}` : name); continue; }
    const message = attr(bad[2] ?? bad[5] ?? '', 'message');
    if (/^collection failure/.test(message)) {
      const detail = unxml(bad[3] ?? '');
      const why = [...detail.matchAll(/^E\s+(.*)$/gm)].map((x) => x[1]).join('\n') || message;
      r.brokenFiles.add(name);
      r.failed.set(`${name} (could not load)`, why);
    } else r.failed.set(cls ? `${cls}::${name}` : name, message);
  }
  return r;
}

const empty = () => ({ failed: new Map(), passed: new Set(), brokenFiles: new Set() });

/** First useful lines of an indented block: stops at a stack trace or a code frame. */
function firstLines(block, max = 8) {
  const out = [];
  for (const raw of block) {
    const line = raw.trim();
    if (!line) { if (out.length > 5) break; continue; }
    if (/^at .+[:(]|^❯ |^\d+ ?\||^> ?\d+ ?\||^⎯{3,}/.test(line)) break;
    out.push(line);
    if (out.length === max) break;
  }
  return out.join('\n');
}

function jest(lines, r) {
  let file = '';
  for (let i = 0; i < lines.length; i++) {
    const f = /^\s*(PASS|FAIL)\s+(\S+\.[cm]?[jt]sx?)\b/.exec(lines[i]);
    if (f) { file = f[2]; continue; }
    const t = /^\s{0,4}● (.+)$/.exec(lines[i]);
    if (!t || /^Console$/.test(t[1])) continue;
    let end = i + 1;
    while (end < lines.length && !/^\s{0,4}● |^\s*(PASS|FAIL)\s+\S+\.[cm]?[jt]sx?|^Test Suites:|^Summary of all failing/.test(lines[end])) end++;
    const msg = firstLines(lines.slice(i + 1, end));
    if (/^Test suite failed to run/.test(t[1])) { r.brokenFiles.add(file); r.failed.set(`${file} (could not load)`, msg); }
    else r.failed.set(`${file} › ${t[1].trim()}`, msg);
    i = end - 1;
  }
}

function vitest(lines, r) {
  for (let i = 0; i < lines.length; i++) {
    const t = /^\s*FAIL\s+(?:\|?[\w@/-]+\|?\s+)?(\S+\.[cm]?[jt]sx?)(?: > (.+?))?(?:\s+\[ .+ \])?\s*$/.exec(lines[i]);
    if (!t) continue;
    let j = i + 1;
    while (j < lines.length && /^\s*FAIL\s/.test(lines[j])) j++; // several tests can share one error
    let end = j;
    while (end < lines.length && !/^\s*FAIL\s|^⎯{3,}/.test(lines[end])) end++;
    const msg = firstLines(lines.slice(j, end));
    if (t[2]) r.failed.set(`${t[1]} › ${t[2]}`, msg);
    else { r.brokenFiles.add(t[1]); r.failed.set(`${t[1]} (could not load)`, msg); }
  }
}

function mocha(lines, r) {
  const from = lines.findIndex((l) => /^\s+\d+ failing\b/.test(l));
  if (from < 0) return;
  for (let i = from + 1; i < lines.length; i++) {
    const t = /^  (\d+)\) (.+)$/.exec(lines[i]);
    if (!t) continue;
    const title = [t[2].trim()];
    let j = i + 1;
    while (!/:$/.test(title.at(-1)) && j < lines.length && lines[j].trim()) title.push(lines[j++].trim());
    let end = j;
    while (end < lines.length && !/^  \d+\) /.test(lines[end])) end++;
    r.failed.set(title.join(' › ').replace(/:$/, ''), firstLines(lines.slice(j, end)));
    i = end - 1;
  }
}

function tap(lines, r) {
  const parents = [];
  for (let i = 0; i < lines.length; i++) {
    const sub = /^(\s*)# Subtest: (.+)$/.exec(lines[i]);
    if (sub) { parents.length = sub[1].length / 4; parents.push(sub[2]); continue; }
    const t = /^(\s*)(not )?ok \d+ - (.+?)(?: # (.*))?$/.exec(lines[i]);
    if (!t || /^(SKIP|TODO)/i.test(t[4] || '')) continue;
    const name = [...parents.slice(0, t[1].length / 4), t[3]].join(' › ');
    if (!t[2]) { r.passed.add(name); continue; }
    let msg = '';
    if (/^\s*---$/.test(lines[i + 1] || '')) {
      const block = [];
      for (let j = i + 2; j < lines.length && !/^\s*\.\.\.$/.test(lines[j]); j++) block.push(lines[j]);
      const text = block.join('\n');
      if (/failureType: '(subtestsFailed)'/.test(text)) continue; // the parent of the test that really failed
      const e = block.findIndex((l) => /^\s*error: /.test(l));
      if (e >= 0) {
        const pad = /^\s*/.exec(block[e])[0].length;
        const first = block[e].trim().slice(7);
        const rest = [];
        for (let j = e + 1; j < block.length && (/^\s*/.exec(block[j])[0].length > pad || !block[j].trim()); j++) rest.push(block[j]);
        msg = /^[|>]-?$/.test(first) ? firstLines(rest) : first.replace(/^(['"])(.*)\1$/, '$2');
      }
    }
    r.failed.set(name, msg);
  }
}

function nodeSpec(lines, r) {
  const from = lines.findIndex((l) => /^\s*✖ failing tests:/.test(l));
  if (from < 0) return;
  let file = '';
  for (let i = from + 1; i < lines.length; i++) {
    const at = /^test at (.+?):\d+:\d+$/.exec(lines[i]);
    if (at) { file = at[1]; continue; }
    const t = /^✖ (.+?)(?: \([\d.]+m?s\))?$/.exec(lines[i]);
    if (!t) continue;
    let end = i + 1;
    while (end < lines.length && !/^✖ |^test at /.test(lines[end])) end++;
    r.failed.set(file ? `${file} › ${t[1]}` : t[1], firstLines(lines.slice(i + 1, end)));
  }
}

function go(lines, r) {
  const said = new Map();
  let current = null;
  let pending = [];
  let passed = [];
  for (let i = 0; i < lines.length; i++) {
    const run = /^=== (?:RUN|CONT|NAME)\s+(\S+)/.exec(lines[i]);
    if (run) { current = run[1]; continue; }
    const end = /^(\s*)--- (FAIL|PASS|SKIP): (\S+)/.exec(lines[i]);
    if (end) {
      current = end[3];
      if (end[2] === 'FAIL') pending.push(current);
      else if (end[2] === 'PASS') passed.push(current);
      continue;
    }
    const pkg = /^(FAIL|ok)\s+(\S+)(?:\s+(.*))?$/.exec(lines[i]);
    if (pkg) {
      for (const n of pending) if (!pending.some((o) => o.startsWith(`${n}/`))) r.failed.set(`${pkg[2]} › ${n}`, firstLines(said.get(n) || []));
      for (const n of passed) r.passed.add(`${pkg[2]} › ${n}`);
      if (/\[(build|setup) failed\]/.test(pkg[3] || '')) {
        const at = lines.findIndex((l) => l.startsWith(`# ${pkg[2]}`));
        const why = at < 0 ? [] : lines.slice(at + 1).filter((l) => /^\S+\.go:\d+/.test(l)).slice(0, 5);
        r.brokenFiles.add(pkg[2]);
        r.failed.set(`${pkg[2]} (could not build)`, why.join('\n'));
      }
      pending = []; passed = []; said.clear(); current = null;
      continue;
    }
    if (current && /^\s+\S/.test(lines[i])) said.set(current, [...(said.get(current) || []), lines[i]]);
    const panic = /^panic: (.+)/.exec(lines[i]);
    if (panic && current) said.set(current, [...(said.get(current) || []), lines[i]]);
  }
}

function cargo(lines, r) {
  const names = new Set();
  for (const l of lines) {
    const t = /^test (\S+)(?: - should panic)? \.\.\. (ok|FAILED)$/.exec(l);
    if (t) t[2] === 'ok' ? r.passed.add(t[1]) : names.add(t[1]);
  }
  for (const n of names) {
    const at = lines.findIndex((l) => l === `---- ${n} stdout ----`);
    const block = [];
    for (let i = at + 1; at >= 0 && i < lines.length && !/^---- |^failures:/.test(lines[i]); i++) if (!/^note: |^stack backtrace/.test(lines[i])) block.push(lines[i].replace(/^thread '.*?'(?: \(\d+\))? panicked/, 'panicked'));
    r.failed.set(n, firstLines(block));
  }
  if (!names.size && lines.some((l) => /^error: could not compile/.test(l))) {
    r.brokenFiles.add('crate');
    r.failed.set('crate (could not build)', lines.filter((l) => /^error(\[E\d+\])?: (?!could not compile|aborting)/.test(l)).slice(0, 5).join('\n'));
  }
}

function pytestText(lines, r) {
  for (const l of lines) {
    const t = /^(FAILED|ERROR) (\S+?)(?: - (.*))?$/.exec(l);
    if (t && /\.py\b/.test(t[2])) r.failed.set(t[2], t[3] || '');
  }
}

export function parse(output, junitFile) {
  if (junitFile && fs.existsSync(junitFile)) {
    const r = junit(fs.readFileSync(junitFile, 'utf8'));
    if (r.failed.size || r.passed.size) return r;
  }
  const lines = strip(output).split('\n');
  for (const reader of [pytestText, go, cargo, nodeSpec, tap, mocha, jest, vitest]) {
    const r = empty();
    reader(lines, r);
    if (r.failed.size) return r;
  }
  return empty();
}

/** Same failure, written the same way: paths, line numbers, times, addresses and ids taken out. */
export function signature(message, roots = [], { digits = false } = {}) {
  let s = strip(message);
  for (const root of roots) s = s.split(root).join('<repo>');
  s = s
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<id>')
    .replace(/0x[0-9a-f]+/gi, '<addr>')
    .replace(/\d{4}-\d\d-\d\d[T ]\d\d:\d\d(:\d\d)?([.,]\d+)?(Z|[+-]\d\d:?\d\d)?/g, '<time>')
    .replace(/(\/private)?\/(tmp|var\/folders)\/[^\s'":)]+/g, '<tmp>')
    .replace(/(\.\w{1,5}):\d+(:\d+)?/g, '$1')
    .replace(/\bline \d+/g, 'line N')
    .replace(/\b\d+(\.\d+)?\s?(ms|s|µs|ns|seconds?|minutes?)\b/g, '<duration>');
  if (digits) s = s.replace(/\b[0-9a-f]*\d[0-9a-f]*\b/gi, 'N').replace(/\d+/g, 'N');
  return s.replace(/\s+/g, ' ').trim();
}

/** For commands whose output has no test names: the lines that look like an error, or the last few lines. */
export function errorLines(output) {
  const lines = strip(output).split('\n').map((l) => l.trim()).filter(Boolean);
  const bad = lines.filter((l) => /error|fail|assert|expected|exception|panic|cannot|can't|not found|undefined|unexpected|refused|denied/i.test(l));
  return (bad.length ? bad : lines).slice(-12).join('\n');
}
