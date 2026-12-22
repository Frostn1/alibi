// Checks the output readers against the real runners. Needs them installed:
//   RUNNERS=/path/to/node_modules node test/runners.js
// Every repo has the same story: `old` was red before, `adds tax` breaks now, `fine` passes, `fresh` is a new red test.
import fs from 'node:fs';
import path from 'node:path';
import { check } from '../src/check.js';
import { repo } from './traps.js';

const js = (rate) => `exports.total = (n) => n + n * ${rate};\n`;
const vjs = (rate) => `export const total = (n) => n + n * ${rate};\n`;
const body = (fresh, eq) => `describe('shop', () => {\n  it('adds tax', () => { ${eq('total(100)', 110)} });\n  it('old', () => { ${eq('1', 2)} });\n  it('fine', () => { ${eq('1', 1)} });\n${fresh ? `  it('fresh', () => { ${eq('5', 6)} });\n` : ''}});\n`;
const expect = (a, b) => `expect(${a}).toBe(${b});`;
const strict = (a, b) => `require('assert').strictEqual(${a}, ${b});`;
const ignore = { '.gitignore': 'node_modules\n__pycache__\ntarget\n.venv\n' };
const go = (rate, fresh) => ({ 'shop/total.go': `package shop\n\nfunc Total(n int) int { return n + n*${rate}/100 }\n`,
  'shop/total_test.go': `package shop\n\nimport "testing"\n\nfunc TestTax(t *testing.T) {\n\tt.Run("adds tax", func(t *testing.T) {\n\t\tif got := Total(100); got != 110 {\n\t\t\tt.Errorf("got %d, want 110", got)\n\t\t}\n\t})\n}\nfunc TestOld(t *testing.T) { t.Fatal("old bug") }\nfunc TestFine(t *testing.T) {}\n${fresh ? 'func TestFresh(t *testing.T) { t.Fatal("new") }\n' : ''}` });
const rust = (rate, fresh) => ({ 'src/lib.rs': `pub fn total(n: i32) -> i32 { n + n * ${rate} / 100 }\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn adds_tax() { assert_eq!(super::total(100), 110); }\n    #[test]\n    fn old() { assert_eq!(1, 2); }\n    #[test]\n    fn fine() {}\n${fresh ? '    #[test]\n    fn fresh() { panic!("new"); }\n' : ''}}\n` });
const py = (rate, fresh) => ({ 'total.py': `def total(n):\n    return n + n * ${rate} // 100\n`, 'test_total.py': `from total import total\n\nclass TestShop:\n    def test_adds_tax(self):\n        assert total(100) == 110\n\ndef test_old():\n    assert 1 == 2\n\ndef test_fine():\n    pass\n${fresh ? '\ndef test_fresh():\n    assert 5 == 6\n' : ''}` });

const mods = process.env.RUNNERS;
const all = {
  jest: { cmd: 'npx jest', needs: mods, a: { 'package.json': '{}', 'total.js': js(0.1), 'total.test.js': `const { total } = require('./total');\n${body(false, expect)}` }, b: { 'total.js': js(0.2), 'total.test.js': `const { total } = require('./total');\n${body(true, expect)}` } },
  vitest: { cmd: 'npx vitest run', needs: mods, a: { 'package.json': '{ "type": "module" }', 'total.js': vjs(0.1), 'total.test.js': `import { describe, it, expect } from 'vitest';\nimport { total } from './total.js';\n${body(false, expect)}` }, b: { 'total.js': vjs(0.2), 'total.test.js': `import { describe, it, expect } from 'vitest';\nimport { total } from './total.js';\n${body(true, expect)}` } },
  mocha: { cmd: 'npx mocha total.test.js', needs: mods, a: { 'package.json': '{}', 'total.js': js(0.1), 'total.test.js': `const { total } = require('./total');\n${body(false, strict)}` }, b: { 'total.js': js(0.2), 'total.test.js': `const { total } = require('./total');\n${body(true, strict)}` } },
  'node --test': { cmd: 'node --test', a: { 'package.json': '{}', 'total.js': js(0.1), 'total.test.js': `const { describe, it } = require('node:test');\nconst { total } = require('./total');\n${body(false, strict)}` }, b: { 'total.js': js(0.2), 'total.test.js': `const { describe, it } = require('node:test');\nconst { total } = require('./total');\n${body(true, strict)}` } },
  'node --test, spec': { cmd: 'node --test --test-reporter=spec', like: 'node --test' },
  pytest: { cmd: 'python3 -m pytest', a: py(10), b: py(20, true) },
  'pytest -q -x-less, no junit': { cmd: 'env -u PYTEST_ADDOPTS python3 -m pytest -q', like: 'pytest' },
  'go test': { cmd: 'go test ./...', a: { 'go.mod': 'module example.com/shop\n\ngo 1.21\n', ...go(10) }, b: go(20, true) },
  'go test -v': { cmd: 'go test -v ./...', like: 'go test' },
  'cargo test': { cmd: 'cargo test --offline', a: { 'Cargo.toml': '[package]\nname = "shop"\nversion = "0.1.0"\nedition = "2021"\n', ...rust(10) }, b: rust(20, true) },
};

const only = process.argv.slice(2);
const row = async ([name, c]) => {
  const src = c.like ? { ...all[c.like], cmd: c.cmd } : c;
  if ('needs' in src && !src.needs) return { runner: name, result: 'skipped, not installed' };
  const r = repo('shop');
  try {
    r.commit('one', { ...ignore, ...src.a });
    if (src.needs) fs.symlinkSync(path.resolve(src.needs), path.join(r.dir, 'node_modules'));
    r.put(src.b);
    const got = await check(src.cmd, { cwd: r.dir, runs: 2, timeout: 120 });
    const v = (rx) => got.tests.find((t) => rx.test(t.test));
    const want = { tax: [/tax/i, 'yours'], old: [/old/i, 'already-broken'], fresh: [/fresh/i, 'yours'] };
    const bad = Object.entries(want).filter(([, [rx, w]]) => v(rx)?.verdict !== w || !v(rx).message).map(([k, [rx]]) => `${k}: ${v(rx)?.verdict} ${v(rx)?.why ?? ''} ${v(rx)?.message ?? ''}`);
    if (process.env.SHOW) console.log(got.tests);
    if (got.tests.length !== 3) bad.push(`tests: ${got.tests.map((t) => t.test).join(' | ')}`);
    return { runner: name, result: bad.length ? `WRONG ${bad.join('; ')}` : 'ok', example: v(/tax/i)?.test };
  } finally { r.drop(); }
};
const out = await Promise.all(Object.entries(all).filter(([n]) => !only.length || only.some((o) => n.startsWith(o))).map(row));
for (const o of out) console.log(`${o.result === 'ok' ? 'ok     ' : ''}${o.runner}  ${o.result === 'ok' ? o.example : o.result}`);
if (out.some((o) => o.result.startsWith('WRONG'))) process.exitCode = 1;
