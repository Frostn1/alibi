// Small repos where the right answer is known. Each one builds a story in an empty folder.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function repo(name) {
  const dir = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'trap-'))), name);
  fs.mkdirSync(dir);
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, stdio: 'pipe', encoding: 'utf8' });
  const put = (files) => { for (const [f, s] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), s); } };
  const commit = (msg, files = {}) => { put(files); git('add', '-A'); git('commit', '-qm', msg); };
  git('init', '-q', '-b', 'main');
  return { dir, git, put, commit, drop: () => fs.rmSync(path.dirname(dir), { recursive: true, force: true }) };
}

const T = (body) => `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\n${body}`;
const PKG = '{ "type": "module", "scripts": { "test": "node --test" } }\n';
const total = (rate) => `export const total = (n) => n + n * ${rate};\n`;
const totalTest = T("import { total } from './total.js';\ntest('adds tax', () => assert.equal(total(100), 110));\n");
const CMD = 'node --test';

export const traps = [
  { name: 'plain break', truth: 'yours', cmd: CMD, build(r) {
    r.commit('ok', { 'package.json': PKG, 'total.js': total('0.1'), 'total.test.js': totalTest });
    r.put({ 'total.js': total('0.2') });
  } },
  { name: 'really broken on main', truth: 'already-broken', cmd: CMD, build(r) {
    r.commit('red', { 'package.json': PKG, 'total.js': total('0.2'), 'total.test.js': totalTest });
    r.put({ 'other.js': 'export const x = 1;\n' });
  } },
  { name: 'agent committed the break, then kept working', truth: 'yours', cmd: CMD, build(r) {
    r.commit('ok', { 'package.json': PKG, 'total.js': total('0.1'), 'total.test.js': totalTest });
    r.git('checkout', '-qb', 'agent');
    r.commit('agent: refactor', { 'total.js': total('0.2') });
    r.put({ 'other.js': 'export const x = 1;\n' });
  } },
  { name: 'your own unfinished work was already red', truth: 'already-broken', cmd: CMD, build(r, mark) {
    r.commit('ok', { 'package.json': PKG, 'total.js': total('0.1'), 'total.test.js': totalTest });
    r.put({ 'total.js': total('0.2') });
    mark();
    r.put({ 'other.js': 'export const x = 1;\n' });
  } },
  { name: 'agent wrote the failing test', truth: 'yours', cmd: 'node --test refund.test.js', build(r) {
    r.commit('ok', { 'package.json': PKG, 'total.js': total('0.1'), 'total.test.js': totalTest });
    r.put({ 'refund.js': 'export const refund = (n) => n;\n', 'refund.test.js': T("import { refund } from './refund.js';\ntest('refund is negative', () => assert.equal(refund(5), -5));\n") });
  } },
  { name: 'same test, new error underneath', truth: 'yours', cmd: CMD, build(r) {
    r.commit('red', { 'package.json': PKG, 'total.js': total('0.2'), 'total.test.js': totalTest });
    r.put({ 'total.js': 'export const total = (n) => n.amount.value;\n' });
  } },
  { name: 'agent upgraded a package', truth: 'yours', cmd: CMD, wants: ['cant-tell'], setup: 'mkdir -p node_modules && cp -r store/rates-$(cat version.lock) node_modules/rates',
    build(r) {
      const rates = (v) => ({ [`store/rates-${v}/package.json`]: '{ "name": "rates", "type": "module", "exports": "./index.js" }', [`store/rates-${v}/index.js`]: `export const rate = ${v === 1 ? '0.1' : '10'};\n` });
      r.commit('ok', { ...rates(1), ...rates(2), 'version.lock': '1', 'package-lock.json': '{ "rates": 1 }', '.gitignore': 'node_modules\n', 'package.json': PKG,
        'total.js': "import { rate } from 'rates';\nexport const total = (n) => n + n * rate;\n", 'total.test.js': totalTest });
      r.put({ 'package-lock.json': '{ "rates": 2 }', 'version.lock': '2' });
      fs.cpSync(path.join(r.dir, 'store/rates-2'), path.join(r.dir, 'node_modules/rates'), { recursive: true });
    } },
  { name: 'monorepo package linked in node_modules', truth: 'yours', cmd: 'node --test app/app.test.js', build(r) {
    r.commit('ok', { '.gitignore': 'node_modules\n', 'package.json': '{ "type": "module", "workspaces": ["packages/*"] }',
      'packages/total/package.json': '{ "name": "@shop/total", "type": "module", "exports": "./index.js" }', 'packages/total/index.js': total('0.1'),
      'app/app.test.js': T("import { total } from '@shop/total';\ntest('adds tax', () => assert.equal(total(100), 110));\n") });
    fs.mkdirSync(path.join(r.dir, 'node_modules/@shop'), { recursive: true });
    fs.symlinkSync('../../packages/total', path.join(r.dir, 'node_modules/@shop/total'));
    r.put({ 'packages/total/index.js': total('0.2') });
  } },
  { name: 'old version loads the new code by full path', truth: 'yours', wants: ['cant-tell'], cmd: CMD, build(r) {
    r.commit('ok', { '.gitignore': '.env\n', '.env': '', 'package.json': PKG, 'total.js': total('0.1'),
      'total.test.js': T(`const { total } = await import(${JSON.stringify(path.join(r.dir, 'total.js'))});\ntest('adds tax', () => assert.equal(total(100), 110));\n`) });
    r.put({ 'total.js': total('0.2') });
  } },
  { name: 'flaky before the change', truth: 'flaky', cmd: CMD, build(r) {
    const n = path.join(path.dirname(r.dir), 'count');
    r.commit('ok', { 'package.json': PKG, 'total.test.js': T(`import fs from 'node:fs';\ntest('sometimes', () => {\n  const n = fs.existsSync('${n}') ? Number(fs.readFileSync('${n}', 'utf8')) : 0;\n  fs.writeFileSync('${n}', String(n + 1));\n  assert.equal(n % 2, 1);\n});\n`) });
    r.put({ 'other.js': 'export const x = 1;\n' });
  } },
  { name: 'change made it flaky', truth: 'yours', cmd: CMD, build(r) {
    const n = path.join(path.dirname(r.dir), 'count');
    const lib = (flaky) => `import fs from 'node:fs';\nexport function send() {\n  const n = fs.existsSync('${n}') ? Number(fs.readFileSync('${n}', 'utf8')) : 0;\n  fs.writeFileSync('${n}', String(n + 1));\n  return ${flaky ? 'n % 2 === 1' : 'true'};\n}\n`;
    r.commit('ok', { 'package.json': PKG, 'send.js': lib(false), 'send.test.js': T("import { send } from './send.js';\ntest('sends', () => assert.ok(send()));\n") });
    r.put({ 'send.js': lib(true) });
  } },
  { name: 'stale build output', truth: 'this-folder', cmd: CMD, build(r) {
    r.commit('ok', { '.gitignore': 'dist\n', 'package.json': PKG, 'total.js': total('0.1'),
      'total.test.js': T("import fs from 'node:fs';\nconst { total } = await import(fs.existsSync(new URL('./dist/total.js', import.meta.url)) ? './dist/total.js' : './total.js');\ntest('adds tax', () => assert.equal(total(100), 110));\n") });
    r.put({ 'dist/total.js': total('0.3'), 'other.js': 'export const x = 1;\n' });
  } },
  { name: 'one old failure, one new', truth: 'yours', mixed: true, cmd: CMD, build(r) {
    r.commit('red', { 'package.json': PKG, 'total.js': total('0.1'), 'total.test.js': `${totalTest}test('old bug', () => assert.equal(1, 2));\n` });
    r.put({ 'total.js': total('0.2') });
  } },
];
