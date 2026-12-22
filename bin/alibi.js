#!/usr/bin/env node
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { check } from '../src/check.js';
import { EXIT } from '../src/decide.js';
import * as g from '../src/git.js';
import { hook, remember } from '../src/hook.js';
import { json, text } from '../src/report.js';

const HELP = `alibi: was that test really failing before this change?

  alibi [options] -- <failing test command>
  alibi mark                 remember the code as it is now, before the agent starts

  --base <ref>       compare with this commit instead of the session start or main
  --runs <n>         runs of each version (default 3)
  --setup <cmd>      install command to run in the clean copy, like "npm ci"
  --link <path>      share one more ignored file or folder with the clean copy
  --timeout <sec>    per run (default 600)
  --json             for scripts and agents

Exit code: 0 passes or already broken, 1 this change broke it, 3 flaky,
4 can't tell, 5 only fails in this folder, 2 wrong usage.
`;

const quote = (a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : process.platform === 'win32' ? `"${a.replace(/"/g, '\\"')}"` : `'${a.replace(/'/g, `'\\''`)}'`);

async function main(argv) {
  const cut = argv.indexOf('--');
  const own = cut < 0 ? argv : argv.slice(0, cut);
  const rest = cut < 0 ? [] : argv.slice(cut + 1);
  const session = process.env.CLAUDE_CODE_SESSION_ID;

  if (own[0] === 'hook') {
    // A broken hook must never stop the agent from working.
    try {
      const said = hook(JSON.parse(fs.readFileSync(0, 'utf8')));
      if (said) process.stdout.write(said);
    } catch (e) { process.stderr.write(`alibi hook: ${e.message}\n`); }
    return 0;
  }
  const { values: o, positionals } = parseArgs({
    args: own, allowPositionals: true,
    options: {
      base: { type: 'string' }, runs: { type: 'string', default: '3' }, setup: { type: 'string' }, timeout: { type: 'string', default: '600' },
      link: { type: 'string', multiple: true, default: [] }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    },
  });
  if (positionals[0] === 'mark' && !rest.length) {
    const top = g.topLevel(process.cwd());
    if (!top) throw new Error('run this inside a git repository');
    process.stdout.write(`Remembered ${g.short(g.mark(top, session))} as the state before the agent.\n`);
    return 0;
  }
  const runs = Number(o.runs);
  const timeout = Number(o.timeout);
  if (o.help || !rest.length || positionals.length || !(runs >= 1) || !(timeout > 0)) {
    (o.help ? process.stdout : process.stderr).write(HELP);
    return o.help ? 0 : 2;
  }
  const command = rest.length === 1 ? rest[0] : rest.map(quote).join(' ');
  const live = process.stderr.isTTY && !o.json;
  const log = live ? (s) => process.stderr.write(`\r\x1b[2K  ${s} ...`) : () => {};
  const result = await check(command, { base: o.base, runs: Math.floor(runs), setup: o.setup, links: o.link, timeout, session, log });
  if (live) process.stderr.write('\r\x1b[2K');
  remember(g.topLevel(process.cwd()), result);
  process.stdout.write(o.json ? `${json(result)}\n` : text(result));
  return EXIT[result.verdict];
}

main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => {
  process.stderr.write(`alibi: ${e.message}\n`);
  process.exitCode = 2;
});
