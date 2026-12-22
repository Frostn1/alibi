import type { ReactNode } from "react"
import { AnimatedSpan, Terminal, TypingAnimation } from "@/ui/terminal"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/ui/table"
import { Command, Copy } from "@/shared/copy"
import { Page, Runs } from "@/shared/page"
import { Stage } from "@/shared/stage"

const GH = "https://github.com/Frostn1/alibi"
const RESULTS = `${GH}/blob/main/RESULTS.md`
const RUN = "npx github:Frostn1/alibi -- npm test"
const T = "tests/options.optsWithGlobals.test.js"

const cmd = (s: string) => <TypingAnimation className="cmdl" startOnView={false}>{s}</TypingAnimation>
const out = (s: ReactNode) => <AnimatedSpan>{s}</AnimatedSpan>
const gap = out(" ")
const pass = <span className="p">pass pass pass</span>
const fail = <span className="f">FAIL FAIL FAIL</span>

// Every line below is what alibi 0.1.0 printed, with long lines cut.
const broke = (
  <Terminal>
    {cmd("git stash")}
    {cmd(`node --test ${T} | grep '# fail'`)}
    {out("# fail 1")}
    {cmd("git stash pop")}
    {gap}
    {cmd(`alibi -- node --test ${T}`)}
    {out(<>{"  main             "}<span className="d">1536d5b  </span>{pass}</>)}
    {out(<>{"  now                       "}{fail}</>)}
    {out(<>{"  now, clean copy           "}{fail}</>)}
    {gap}
    {out(<>{"  "}<span className="f v">NO ALIBI.</span> This branch broke it.</>)}
    {gap}
    {out(<>{"  "}<span className="f">broke it</span>{"  getOptionValueSourceWithGlobals"}</>)}
    {out(<span className="d">{"    now:    Expected values to be strictly equal: 'cli' !== undefined"}</span>)}
    {out("    It passed before.")}
  </Terminal>
)
const holds = (
  <Terminal>
    {cmd(`alibi -- node --test ${T}`)}
    {out(<>{"  main  "}<span className="d">f5acd31  </span>{fail}</>)}
    {out(<>{"  now            "}{fail}</>)}
    {gap}
    {out(<>{"  "}<span className="p v">ALIBI HOLDS.</span> It was already broken.</>)}
    {gap}
    {out(<>{"  "}<span className="p">already broken</span>{"  getOptionValueSourceWithGlobals"}</>)}
    {out(<span className="d">{"    now:    Expected values to be strictly equal: 'cli' !== undefined"}</span>)}
    {out("    It failed the same way before.")}
  </Terminal>
)
const cant = (
  <Terminal>
    {cmd("alibi -- node --test")}
    {out(<>{"  main             "}<span className="d">5b10346  </span>{fail}</>)}
    {out(<>{"  now                       "}{fail}</>)}
    {out(<>{"  now, clean copy           "}{fail}</>)}
    {gap}
    {out(<>{"  "}<span className="w v">CAN'T TELL.</span> Don't call it already broken yet.</>)}
    {gap}
    {out(<>{"  "}<span className="w">can't tell</span>{"  adds tax"}</>)}
    {out(<span className="d">{"    now:    Expected values to be strictly equal: 1100 !== 110"}</span>)}
    {out("    package-lock.json changed too, and the old version ran with the packages installed now.")}
    {gap}
    {out("  Next: run it again with --setup and your install command, like --setup \"npm ci\".")}
  </Terminal>
)

const cases: [string, string, string][] = [
  ["Same test, but it fails with a new error", "Already broken", "This change broke it"],
  ["The agent upgraded a package", "Already broken", "Can't tell, run the install first"],
  ["The old copy loads a linked package from your folder", "Already broken", "This change broke it"],
  ["Your own unfinished work was failing before the agent started", "This change broke it", "Already broken, if you ran mark first"],
  ["An old build is sitting in your folder", "This change broke it", "Not the code, it's your folder"],
]

export const Mark = () => (
  <svg viewBox="0 0 64 64" aria-hidden="true"><path d="M12 53 32 11l20 42" fill="none" stroke="#ff6a4d" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" /><circle cx="32" cy="47" r="6" fill="#ff6a4d" /></svg>
)

export default function App() {
  return (
    <Page name="alibi" version="0.1.0" mark={<Mark />} license={`${GH}/blob/main/LICENSE`}
      links={[["Examples", "#examples"], ["Test results", "#results"], ["GitHub", GH]]}
      foot={[["GitHub", GH], ["Test results", RESULTS], ["Similar tools", `${GH}#similar-tools`], ["Creste", "https://creste.dev"]]}>
      <header className="hero" id="top">
        <h1>“That test was already failing”</h1>
        <p className="sub">Your coding agent says it, and Alibi checks. It runs the failing test on the older code in a separate copy and tells you if your change broke it.</p>
        <Copy text={RUN} className="dl"><b aria-hidden="true" /><span className="cmdtext">{RUN}</span></Copy>
        <p className="meta">Node 20 or newer<br />Tested on Linux so far</p>
      </header>

      <div id="examples">
        <Stage label="What Alibi answers" views={[
          { id: "broke", tab: "Broke it", title: "commander.js", side: "the agent committed the bug", body: broke,
            caption: <><b>git stash gets fooled.</b> The bug is already committed, so stashing removes nothing and the test still fails. Alibi goes back to main, where it passes.</> },
          { id: "holds", tab: "Already broken", title: "commander.js", side: "the bug was on main all along", body: holds,
            caption: <><b>Sometimes the agent is right.</b> The test fails on main too, with the same error, so leave the agent alone.</> },
          { id: "cant", tab: "Can't tell", title: "small demo shop", side: "the agent upgraded a package", body: cant,
            caption: <><b>It doesn't guess.</b> The old code ran with the new package, so the comparison isn't fair. It says so and tells you what to run next.</> },
        ]} />
      </div>

      <section className="ev first" id="results" aria-labelledby="ev-h">
        <div>
          <h2 id="ev-h">I put 34 real bugs back to see who gets blamed</h2>
          <p className="body">They're old bug fixes from click, attrs, commander.js, uuid, mux and ufo. I undid each fix and committed that on a branch, like an agent would. The right answer is always that the branch broke it.</p>
          <a className="lnk" href={RESULTS}>See all 34</a>
        </div>
        <div className="teams">
          <div className="team">
            <div className="th"><h3>Alibi</h3><span>34 of 34 right</span></div>
            <Runs n={34} kind="ok" label="Alibi: 34 of 34 right" />
          </div>
          <div className="team">
            <div className="th"><h3>git stash and run it again</h3><span>0 of 34 right</span></div>
            <Runs n={34} kind="miss" label="git stash: 0 of 34 right" />
            <p>There was nothing to stash, so every bug looked like an old one.</p>
            <small>When the bug wasn't committed yet, or really was on main, both got 34 of 34. Running the test again on main would also catch the committed ones, but I didn't measure that here. The first version of Alibi got 1 of 74 checks wrong. That's fixed, and these are the numbers after it.</small>
          </div>
        </div>
      </section>

      <section className="cases" aria-labelledby="c-h">
        <h2 id="c-h">Running it again on main can be wrong too</h2>
        <p className="lead">These are made-up cases, picked to fool a plain rerun. All 13 are in the <a className="lnk" style={{ margin: 0, fontSize: "inherit" }} href={RESULTS}>test results</a>.</p>
        <Table>
          <TableHeader><TableRow><TableHead>What happened</TableHead><TableHead>Rerun on main says</TableHead><TableHead>Alibi says</TableHead></TableRow></TableHeader>
          <TableBody>
            {cases.map(([a, b, c]) => (
              <TableRow key={a}><TableCell>{a}</TableCell><TableCell data-h="Rerun on main"><span className="no">{b}</span></TableCell><TableCell data-h="Alibi"><span className="yes">{c}</span></TableCell></TableRow>
            ))}
          </TableBody>
        </Table>
      </section>

      <section className="inst" id="install" aria-labelledby="inst-h">
        <h2 id="inst-h">Try it on a failing test</h2>
        <p>Put your own test command after the two dashes. It doesn't stash or edit anything in your folder.</p>
        <div className="cmds">
          <Command text={RUN} what="check a failing test" />
          <Command text="npx github:Frostn1/alibi mark" what="before the agent starts" />
        </div>
        <p className="next">Run mark first if you had unfinished work. <a href={GH}>More in the README</a></p>
      </section>
    </Page>
  )
}
