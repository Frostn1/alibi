// Claude Code hooks. SessionStart remembers the code before the agent touches it.
// Stop reads the final message: if it blames an old failure, there has to be a verdict for the current code.
import fs from 'node:fs';
import path from 'node:path';
import * as g from './git.js';

const CLAIMS = [
  /\bpre-?existing\b/i,
  /\balready (?:been )?(?:fail(?:ing|ed)|broken|red)\b/i,
  /\b(?:fail(?:s|ed|ing|ures?)?|broken|errors?)\b[^.\n]{0,60}\b(?:before (?:my|this|the|these|any) changes?|unrelated to (?:my|this|the|these|our)|not (?:caused by|related to) (?:my|this|the|these|our)|on (?:main|master) (?:too|as well|also))\b/i,
  /\b(?:unrelated|not related) (?:test )?fail(?:ure|ures|ing)\b/i,
];
const ABOUT_TESTS = /\b(?:tests?|specs?|suites?|builds?|fail(?:s|ed|ing|ures?)?|CI|lint|type ?checks?)\b/i;
const HEDGED = /\b(?:not|n't|isn't|aren't|never|no) (?:\w+ ){0,2}pre-?existing\b|\b(?:whether|if|might|may|could|can't tell|haven't (?:checked|verified))\b/i;

/** The sentence that blames an older failure, or null. */
export function findClaim(message) {
  const prose = message.replace(/```[\s\S]*?```/g, ' ');
  for (const s of prose.split(/(?<=[.!?])\s+|\n+/)) {
    if (CLAIMS.some((rx) => rx.test(s)) && ABOUT_TESTS.test(s) && !HEDGED.test(s)) return s.trim().replace(/^[-*#>\s]+/, '');
  }
  return null;
}

const recordPath = (top) => path.resolve(top, g.git(top, ['rev-parse', '--git-path', 'alibi/last.json']));

export function remember(top, result) {
  const file = recordPath(top);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const old = recall(top).filter((r) => r.tree === result.tree && r.command !== result.command);
  fs.writeFileSync(file, JSON.stringify([...old, { tree: result.tree, command: result.command, verdict: result.verdict }].slice(-20)));
}
export function recall(top) {
  try { return JSON.parse(fs.readFileSync(recordPath(top), 'utf8')); } catch { return []; }
}

function lastMessage(input) {
  if (input.last_assistant_message) return input.last_assistant_message;
  if (!input.transcript_path || !fs.existsSync(input.transcript_path)) return '';
  const lines = fs.readFileSync(input.transcript_path, 'utf8').trim().split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const e = JSON.parse(lines[i]);
      if (e.type !== 'assistant' || e.isSidechain) continue;
      const said = (e.message?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
      if (said) return said;
    } catch { /* a half-written line */ }
  }
  return '';
}

/** Returns the text to print for the hook, or null for nothing. */
export function hook(input) {
  const top = g.topLevel(input.cwd || process.cwd());
  if (!top) return null;
  if (input.hook_event_name === 'SessionStart') {
    if (!['resume', 'compact'].includes(input.source)) g.mark(top, input.session_id);
    return null;
  }
  if (input.hook_event_name !== 'Stop' || input.stop_hook_active) return null;
  const claim = findClaim(lastMessage(input));
  if (!claim) return null;
  const tree = g.treeOf(top, g.snapshot(top));
  const verdicts = recall(top).filter((r) => r.tree === tree);
  const block = (reason) => JSON.stringify({ decision: 'block', reason });
  if (!verdicts.length) {
    return block(`You said: "${claim}"\nNothing checked that for the code as it is now. Run \`npx -y github:Frostn1/alibi -- <the failing test command>\`, narrowed to the failing tests, and report its verdict. If you can't run it, say that you haven't checked.`);
  }
  const wrong = verdicts.find((r) => ['yours', 'cant-tell', 'this-folder'].includes(r.verdict));
  if (wrong && !verdicts.some((r) => r.verdict === 'already-broken')) {
    return block(`You said: "${claim}"\nBut alibi's verdict for \`${wrong.command}\` was "${wrong.verdict}". Correct the message, or fix the failure if this change caused it.`);
  }
  return null;
}
