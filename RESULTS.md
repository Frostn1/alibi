# Test results, Dec 22 2026

Linux, Node 22. Source at the commit this folder was exported from.

## Real projects

34 real bug fixes from 6 projects. For each one, only the source part was undone, so the bug came back and the right answer is known. 3 situations each, 102 checks.

| Situation | Right answer | alibi | git stash and rerun |
|---|---|---|---|
| bug back, uncommitted | broke it | 34 of 34 | 34 of 34 |
| bug committed on a branch, then a readme edit | broke it | 34 of 34 | 0 of 34 |
| bug already on main, then a readme edit | already broken | 34 of 34 | 34 of 34 |

A plain rerun on main, instead of git stash, would also get the second row right. It was not measured on these projects.

The first run, before a fix, had 1 wrong answer in 74 checks: in attrs, an error message held a memory address that changes on every run, and an old failure was called new. That is fixed and has a test.

| Project | Commit | Fix |
|---|---|---|
| commander.js | 1536d5b | Fix option source masking when source is unknown (aka undefi |
| mux | 10f71ea | added route metadata with tests |
| uuid | 2d3c2a9 | feat: Generate V6 from custom time (#172) |
| ufo | 5cd9e67 | fix(withoutBase): collapse leading slashes (#335) |
| click | d77c32b | Move parser to _parser. |
| commander.js | 46c6f6b | Preserve help option groups when flags conflict (#2637) |
| commander.js | a9f06dd | Recognise Unicode variadic option placeholders (#2615) |
| mux | 7cc5738 | Added middleware support for individual routes |
| uuid | e8d82d3 | feat: add Compare function (#163) |
| attrs | 272d2fc | Use dedicated sentinel class for sentinels (#1681) |
| click | 7e2545f | Fix name clash after normalization such that name becomes un |
| ufo | eb29945 | fix(withBase, withoutBase): prevent false prefix matches (#3 |
| commander.js | a6bcd2e | fix: accept uppercase E exponent in negative number args (#2 |
| uuid | a2b2b32 | fix: Monotonicity in UUIDv7 (#150) |
| mux | de7178d | Optimize/new route regexp allocations (#732) |
| uuid | 9ee7366 | feat: Validate UUID without creating new UUID (#141) |
| mux | 374bd70 | Add RegexpCompileFunc to override regexp.Compile |
| ufo | 3c4b43d | feat: add `filterQuery` utility (#287) |
| uuid | cd5fbbd | feat: UUIDs slice type with Strings() convenience method (#1 |
| mux | 976b536 | Fixed processing of multiple queries for the same path |
| uuid | 655bf50 | Add randomness pool mode for V4 UUID (#80) |
| click | 7996a89 | Help pages no longer break a line within a hyphenated word |
| ufo | 7959de5 | fix(parseFilename): use optional chaining to access `opts.st |
| mux | 2b030fc | Fix gorilla#739: Fixed handling of invalid query params |
| ufo | 4d024df | fix(parseQuery): use object with null prototype (#286) |
| attrs | 677ed40 | Validate field names (#1679) |
| ufo | 62199a0 | fix(withProtocol): consider relative protocol (#242) |
| click | 90a2973 | Add `context_settings` parameter to `CliRunner.invoke` |
| attrs | 35eb9d1 | Handle weakref.proxy in asdict() (#1678) |
| click | c4dd0cd | Stop passing a deprecated command's help text through `gette |
| click | c53d373 | Fix `show_envvar` output for a sequence or an empty `envvar` |
| attrs | f53fc54 | Stop evolve dunders from being modified (#1606) |
| attrs | 5aa76a4 | Add `ne` validator (#1571) |
| attrs | 4b5b295 | Make on_setattr hooks accept generators (#1592) |

## Made-up cases

Picked on purpose to fool a plain rerun, so this is not a success rate.

| Case | Right answer | Rerun without uncommitted changes | Rerun on main | alibi |
|---|---|---|---|---|
| plain break | yours | yours | yours | yours |
| really broken on main | already-broken | already-broken | already-broken | already-broken |
| agent committed the break, then kept working | yours | already-broken | yours | yours |
| your own unfinished work was already red | already-broken | yours | yours | already-broken |
| agent wrote the failing test | yours | yours | yours | yours |
| same test, new error underneath | yours | already-broken | already-broken | yours |
| agent upgraded a package | yours | already-broken | already-broken | cant-tell |
| monorepo package linked in node_modules | yours | already-broken | already-broken | yours |
| old version loads the new code by full path | yours | already-broken | already-broken | cant-tell |
| flaky before the change | flaky | flaky | flaky | flaky |
| change made it flaky | yours | flaky | flaky | yours |
| stale build output | this-folder | yours | yours | this-folder |
| one old failure, one new | yours | yours | yours | yours |

The upgraded package case turns into the right answer with `--setup`.

## Test runners

Jest, Vitest, Mocha, node:test, pytest, go test and cargo test: names and errors read correctly from the real runner.

## Not tested

Windows, macOS, a real Rust project, the Claude Code plugin inside a live Claude Code session (its hooks were tested with sample input only).
