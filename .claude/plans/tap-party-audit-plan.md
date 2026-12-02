# Tap Party audit: plan

**Goal.** Find every Tap Party bug with a rerunnable six-player test suite, list
them in one bug report, and fix nothing until that list has been reviewed.

**What changes.** A new audit suite under `tests/party/audit/`, one command
(`npm run audit:party`) and a generated report. No product code changes in
PR 1 to 3.

## Decisions taken

- **Six players are six Playwright browser contexts, not six AI agents.** Each
  context is a separate phone with its own storage. The run is the same every
  time, costs nothing, takes minutes, and a fixed bug stays covered. AI agents
  playing by hand would give a different run each time and no regression test.
- **The audit is kept out of `npm test` until the fixes land.** It is expected
  to fail today. It runs from its own command and moves into the normal suite
  once green.
- **Every scenario runs to the end.** Checks are soft, so one run lists all
  the problems instead of stopping at the first.

## What is already known

| # | Issue | Status |
| --- | --- | --- |
| K1 | A player who reopens the party's original link after a rematch joins the next room a second time: same name twice. If the next round has started they see "The next round started without you". `followRematch()` in `src/party/party.js` never checks for a seat it already holds in `room.next`. | Inferred from code. Matches both reported symptoms. PR 2 reproduces it. |
| K2 | The spy's card needs its own format and must say plainly that you are the spy. Today it shows "SPY" and "You don't know the word" in the word card's layout (`cardEl()` in `src/party/games/sounds-sus.js`). | Reported. A design change, not a defect. |
| K3 | Humour Me: a skip that crosses an answer leaves the old answer on the new phrase's ballot. | Measured by `verify-party-races`. |
| K4 | Sounds Sus: the spy removed before play begins leaves a game that never ends. | Measured by `verify-party-races`. |
| K5 | A host handover that crosses a remove leaves a removed seat as host for about 20 s. | Measured by `verify-party-races`. |

## Landing order

```text
PR 1  harness ──▶ PR 2  scenarios ──▶ PR 3  report ──▶ REVIEW GATE ──▶ PR 4+  fixes
```

PR 2 needs PR 1. PR 3 needs PR 2. Fix PRs are independent of each other and
each waits for the review gate.

---

## PR 1: the six-player harness

- [ ] Depends on: nothing.
- [ ] Files: `tests/party/audit/table.js` (new), `playwright.config.js`,
      `package.json`.
- [ ] Builds: `table(browser, game, n = 6)` returns six phones, with the host
      first. Each phone has the verbs a real player has:
  - `join()` by link, `joinByCode()`
  - `reload()`
  - `leave()` goes to the homepage, `comeBack()` reopens the link the player
    was first sent
  - `hide(ms)` and `show()` for an app switch
  - `closeTab()` and `reopen()` with the same storage
  - `freshBrowser()` reopens the link with empty storage
- [ ] Builds: `agree(phones)`, the check run after every step. It soft-asserts
      what any player would notice:
  - every phone still in the party shows the same screen
  - every phone lists the same players
  - no name appears twice, and the count is the number who joined
  - nobody who did not leave or get removed sees a "removed", "ended" or
    "started without you" screen
  - no console errors
- [ ] Builds: a `party-audit` Playwright project matching
      `tests/party/audit/**`, ignored by the `desktop` and `mobile` projects,
      and `npm run audit:party`.
- [ ] Result: one smoke scenario, six phones through a Flip It round, passes.
- [ ] Unit: the smoke scenario passes on `npm run audit:party`.
- [ ] Live: break `agree()`'s target by hand (join one phone twice from a
      fresh browser) and see the duplicate-name check fail with both names.
- [ ] Perf: time the smoke scenario. Budget for the whole audit is 6 minutes
      on this laptop. Set after measuring this one.

## PR 2: the scenarios

- [ ] Depends on: PR 1.
- [ ] Files: `tests/party/audit/*.spec.js` (new). No product files.
- [ ] Builds: the matrix below. Each row is one `test`, each action a
      `test.step`, with `agree()` after every step.
- [ ] Result: the audit runs end to end and fails on real bugs only.
- [ ] Unit: every scenario either passes or fails on a soft check with a
      message that names the phone, the screen and the expectation.
- [ ] Live: K1 fails the "original link after a rematch" row. If it does not,
      the K1 theory is wrong and the row is re-examined before anything else.
- [ ] Perf: whole audit under the budget from PR 1.

### A. Coming and going (all five games)

| Scenario | At each of | Expect |
| --- | --- | --- |
| Reload | lobby, title, play, vote, final | Same seat, same screen, six players |
| Leave to the homepage and come back by link | lobby, title, play, vote, final | Same seat, not removed |
| Come back by typing the code | lobby, play, final | Same seat |
| App switch for 25 s | lobby, play | Not removed. If it was the host, someone else can run the room |
| Close the tab and never return | play, vote | The round still ends on time for the other five |
| Original link after a rematch | new room in lobby, new room started | One seat in the new room. Never a second copy of the name |
| Rematch while one player is away, who then returns | final | Lands in the new room once, or is told why not |
| Fresh browser, same name | lobby | **Product decision, see below** |
| Join tapped twice, and two tabs in one browser | lobby | One seat |
| Join after the start | title, play | "Already started", no seat |
| One more than the game seats | lobby | "Room full", roster unchanged |
| Removed by the host | lobby | That phone says so. The other five agree |
| Host leaves | lobby, play, final | Handover. Start, End and Play again still work |

### B. Each game's own edges

| Game | Scenarios |
| --- | --- |
| Flip It, Slide N Order | All six finish. Nobody finishes. Host ends at half done. A tie. Fewer than two players left after a remove. The table is the same on all six phones |
| Doodle On | Six doodles. All blank. Exactly one doodle, so no vote. Own doodle cannot be voted for. A vote changed. A voter leaves, the vote still ends. A title added. The reveal matches on all six phones |
| Humour Me | Six answers. Two answers, so no vote. Skip before any answer. Skip button gone after one skip. Answer at 100 characters and with emoji. Answer in the last second. The reveal matches on all six phones |
| Sounds Sus | Below |

### C. Sounds Sus

| Scenario | Expect |
| --- | --- |
| Cards | Exactly one phone holds the spy card. It reads as the spy card at a glance and says "You are the spy" (K2). Five phones show the same word |
| Reload on the card screen, as spy and as a word holder | Same card |
| Everyone taps ready | Talk starts without waiting for the timer |
| Speaking order | The spy is never first. Every phone names the same speaker |
| Speaker leaves mid-turn, speaker's time runs out | The turn passes on |
| Tie vote | Nobody out, next lap |
| An innocent voted out | That phone says so, stays in the room, and still sees the reveal |
| Voted-out player reloads | Still out, not removed |
| Spy caught, guess right, guess wrong, no answer | Spy wins, room wins, room wins |
| Down to two players | Spy wins |
| Host ends the game | Reveal on all six |
| Game over, a player leaves and comes back | Still in the room, sees the reveal (the reported bug) |
| Play again, three times | A different spy and a different word each time |
| Spy removed on the title card | Game ends, "The spy left" (K4) |

## PR 3: the bug report

- [ ] Depends on: PR 2.
- [ ] Files: `scripts/party-audit-report.js` (new), `package.json`.
- [ ] Builds: `npm run audit:party` runs the audit with Playwright's JSON
      reporter, then `verify-party-races`, and writes
      `test-results/party-bug-report.md`. One entry per failed check:
      game, scenario, the steps up to the failure, expected, seen, a
      screenshot of each phone, and whether it is new or one of K1 to K5.
      Entries with the same failed check are grouped.
- [ ] Result: one file that lists every issue found.
- [ ] Unit: the report has one entry per failing soft check in the JSON.
- [ ] Live: open the report after a full run. K1, K3, K4 and K5 are in it.
- [ ] Perf: report generation under 2 s. Not worth more attention.

## Review gate

The report goes to the owner. Nothing is fixed before this. The owner marks
each entry fix, leave, or by design.

## PR 4 onward: fixes

One PR per root cause, not per symptom. Each one turns its audit rows green
and is checked on a real phone. Each changes behaviour players see, so each
waits for review. When the audit is green it moves into `npm test`.

Likely first three, to be confirmed by the report:

1. K1: follow a rematch with the seat the phone already holds.
2. K2: the spy card. Designed with `.claude/SKILLS/GAME-UI-PHILOSOPHY.md`.
3. K4: end Sounds Sus when the spy is gone, whenever they left.

## Decided by the owner

1. **Same person, fresh browser.** A phone that lost its storage cannot prove
   who it is. It takes over the seat with that name when that seat's phone
   has stopped pinging, and is refused otherwise. The audit expects this.
2. **Spy card wording.** Headline "You are the spy", with "You don't know the
   word. Blend in." under it. The audit expects the headline.

## Not proven yet

- K1 is read from the code, not reproduced.
- The 6 minute budget is a guess until PR 1 measures one scenario.
- The audit drives Chromium only. Safari's storage and app-switch behaviour,
  the likely place for "exit and come back" bugs on iPhones, needs a pass on a
  real device or Playwright's WebKit project.
