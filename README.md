# alibi

Your coding agent says "that test was already failing before my change". Alibi checks if that's true.

![alibi running on a real repo](demo.png)

```
npx github:Frostn1/alibi -- npm test -- cart
npx github:Frostn1/alibi -- pytest tests/test_tax.py
```

It runs the failing command in your folder, then on the earlier code in a throwaway copy, and gives one answer:

| Answer | Meaning | Exit code |
|---|---|---|
| **ALIBI HOLDS** | it failed the same way before | 0 |
| **NO ALIBI** | it broke after that version | 1 |
| **FLAKY** | it passes and fails on the same code | 3 |
| **CAN'T TELL** | the comparison isn't valid, and it says why | 4 |
| **NOT THE CODE** | a clean copy passes, so it's something in your folder, like an old build | 5 |

## Why not just rerun it on main?

You can, and often that's enough. It goes wrong when:

- **The agent already committed the break.** `git stash` only removes the uncommitted part, so the test still fails and looks old.
- **The same test fails for a new reason.** Alibi compares the error, not only the name of the test.
- **The agent upgraded a package.** The old code then runs with the new package and fails too. Alibi says it can't tell until you add `--setup "npm ci"`.
- **The old copy loads your new code.** This happens with linked monorepo packages and full paths. Alibi relinks the packages, and notices when your changed files were read anyway.
- **You had half-finished work before the agent started.** With the hook or `alibi mark`, it knows what was red at the start of the session.
- **The agent wrote the test.** A new test can't have been failing before.

## With Claude Code

The plugin adds two hooks and a skill. One hook remembers your code when a session starts, uncommitted work included. The other reads the final message, and if it blames an old failure that nobody checked, it sends the agent back to check.

Without the plugin, run `alibi mark` before the agent starts.

## What it does to your files

It doesn't stash, check out or edit anything in your folder. The earlier code runs in a temporary git worktree that is removed at the end. To notice the old copy reading your new code, it sets back the "last opened" time of the files you changed. Your test command does whatever it normally does.

## Limits

- It runs the command 3 times per version, so narrow it to the failing tests.
- Test names are read from pytest, Jest, Vitest, Mocha, node:test, Go and Cargo. With other runners it compares the error lines, and says "can't tell" more often.
- Three runs can miss a flaky test. Use `--runs 10` when it matters.
- Tests that share a database or a port with your folder share it here too.
- Git submodules aren't filled in the copy. Use `--setup` for that.
- Tested on Linux. Windows and macOS haven't been tried yet, and the check for old code reading your new files is off on Windows.

## Similar tools

[was-it-me](https://github.com/nuttakulsv/was-it-me) had this idea first and is a single Python file. [jouet](https://github.com/jdx/jouet) compares with the merge base as part of a bigger tool. [diffsect](https://github.com/danielkadosh10/diffsect) finds which part of a diff broke a test, which is a good next step after NO ALIBI.

## Tests

```
npm test                 # 13 repos where the right answer is known, and unit tests
node test/compare.js     # the same repos, next to a plain rerun
```

MIT
