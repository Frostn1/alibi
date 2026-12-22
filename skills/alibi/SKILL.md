---
name: alibi
description: Use when a test, build or check fails after you changed code and you are about to call it pre-existing, already failing, flaky or unrelated to your change, or when the user asks whether a failure is yours. Runs the failing command on the earlier code and gives a verdict.
---

# Alibi

Don't say a failure was there before unless this says so.

1. Narrow the command to the failing tests. One file or one test name is enough.
2. Run it from the folder you normally run the tests in:

   ```
   npx -y github:Frostn1/alibi --json -- <the failing command>
   ```

   It runs the command 3 times in the working folder, then in a clean copy of the earlier code. It never stashes, checks out or edits anything in the working folder.
3. Do what the verdict says:
   - `yours`: it broke after the version in `comparedWith`, which is the start of this session, or main when the session has no mark. Don't call it an old failure. Fix it if that is in your task, and otherwise say what broke it. Don't skip, loosen or delete the test.
   - `already-broken`: you can say so. Quote the verdict and the command.
   - `flaky`: say how many runs failed. Don't add retries or skips unless the user asks.
   - `this-folder`: a clean copy of your code passes. Look at ignored files: old build output, caches, `.env`.
   - `cant-tell`: this proves nothing. Read `why`. If installed packages changed, run it again with `--setup "<install command>"`. If it still can't tell, tell the user you couldn't check.

A result with several tests can be mixed. Read the verdict of each test.
