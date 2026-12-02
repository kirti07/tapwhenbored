---
name: verify-party-races
description: Exhaustively checks the Tap Party room API for races between two phones. Use after any change to api/_lib/party.js, api/_lib/sounds-sus.js, src/party/rules.js or scripts/party-dev-store.js, when adding a party action or room field, or when asked whether two requests arriving at once can break a party room.
---

# Verify Tap Party races

Tap Party keeps a room in one Redis hash and has no locks. Each request reads
the room, decides, then writes, so two phones can each decide from a room the
other is about to change. Playwright sends requests one at a time and never
reaches those orders. This check does: it runs the real handler, sends two
requests at once, and tries every order in which their store commands can
land.

## Run it

```bash
node .claude/SKILLS/verify-party-races/check.mjs
```

About 10 seconds, Node only, no install, no network. Exit 0 means nothing new,
1 means a new finding, 2 means a request type never succeeded in any
situation and so was not really checked.

- `--only "humour-me, playing"` runs the situations whose name contains the text.
- `--explain` prints the step-by-step story for known findings too.

## When a change needs it

Run it when a change touches any file under "What it covers". A change to
`src/party/party.js`, `src/party/net.js`, the game modules in
`src/party/games/` or any CSS does not need it: this check never loads the
page.

## What it promises

Each line of the output is one promise, marked `holds`, `known` or `BROKEN`.

| Promise | If it breaks |
| --- | --- |
| `no-crash`: a request to a healthy store gets an answer, never a 503 | A phone shows "store unavailable" though nothing is down |
| `seats`: every phone told it joined holds its own seat, and a room never seats more than its game allows | Two phones share a seat, or one is locked out of the room it joined |
| `dealt`: a started round has its phrase, or its word and spy | The round opens with nothing to play |
| `spy-present`: while Sounds Sus is played, the spy is one of the players | The room hunts a spy who is gone and can never win |
| `fresh-answers`: every Humour Me answer on the ballot was written for the phrase in play | An answer to a skipped phrase is voted on under a different phrase |
| `host-present`: the host every phone is told about is a seat still in the room | Nobody can start, end, remove or rematch |
| `one-next-room`: a rematch sends everyone to one complete room | The party splits across two rooms |
| `fair-votes`: every stored vote is for a ballot entry that is not the voter's own | A player votes for themselves |

## Reading a result

A finding is a short story in the code's words:

```text
humour-me, playing. Two requests in flight at once:
  A = answer text="late ending 1" by seat 1
  B = skip by seat 0
   1. A reads the room
   2. A HSETNX a:1 late ending 1
   3. B reads the room
   ...
Broken: seat 1's answer ... was written for the phrase before
```

"Reads the room" is the `HGETALL` each request starts and ends with. Every
other line is one write, named by its field from the list at the top of
`api/_lib/party.js`. The signature on the `NEW FINDING` line is
`promise | game | request types`.

**Known findings** live in `known-findings.json`, which is empty: every
finding so far has been fixed. A signature goes in only when the user has
seen the finding and chosen to leave it. Never add one to make a run pass.
A listed finding does not fail the run; when a fix makes it stop reproducing
the run says so, and you remove its line.

**A new finding is a real bug** when you can read the story against
`api/_lib/party.js` and each step is something the handler does. That is the
normal case, because the check runs the handler itself. Report it with the
story. Do not weaken the promise or drop the situation to get a pass.

**It is a checking error** only when one of these is true, and then you fix
`check.mjs`, not the product:

- The promise no longer matches what the product intends. For example, the
  design now lets a removed host stay host. Confirm that with the user first.
- A situation script in `check.mjs` (`COMMON`, `HAND_IN`, `VOTES`, `SUS`) no
  longer builds the phase its name says, because a timing constant or a rule
  changed. This shows up as a `setup:` error or as exit 2.
- `check.mjs` copies one formula from the handler: an entry's tag is
  `sha256(k:seat)` cut to 12 hex, as `tagOf()` in `api/_lib/party.js`. If
  `tagOf()` changes, change the copy in `checkEnd()`.

## Changing it

- **New action in `actions`:** add it to `menu()` and to the `ACTIONS` list
  at the bottom of `check.mjs`, and make sure some situation lets it succeed.
- **New game in `GAMES`:** it is picked up by its `by` value. A new `by`
  needs its own situation scripts and a `handIn()` branch.
- **New promise:** add it to `INVARIANTS` and check it in `checkEnd()`, or in
  `checkStep()` if it must hold between two commands. Then add a line to
  `BREAKS` in `self-test.mjs` that breaks it, and run the self-test.
- **New store command:** the handler's commands must also exist in
  `scripts/party-dev-store.js`, or the check throws.

After any change to `check.mjs`, prove it can still fail:

```bash
node .claude/SKILLS/verify-party-races/self-test.mjs
```

It copies the covered files to a temp folder, breaks the copy one way per
promise, and expects `check.mjs` to report that promise `BROKEN`. It never
edits the repo. `STALE` means the line it breaks has moved: update `BREAKS`.

## What it covers

| File | What is exercised |
| --- | --- |
| `api/_lib/party.js` | `createHandler()`: every POST action except `create` raced against every other, and the GET snapshot |
| `api/_lib/sounds-sus.js` | `play()`, at each phase and as time passes after the race |
| `src/party/rules.js` | `derive()`, `timetable()`, `eligible()`, `drew()`, `maxPlayers()` |
| `scripts/party-dev-store.js` | Stands in for Redis, one command at a time |

Last confirmed to describe the code at commit **`1d1abd4`**.

It also describes the fixes made on top of that commit and not yet committed
when this was written: one name per seat in `join`, per-phrase answer fields,
the derived host, and the spy's removal in `play()`. Once those are
committed, replace `1d1abd4` on this page with that commit and delete this
paragraph.

Before trusting a pass, run
`git diff 1d1abd4 -- api/_lib src/party/rules.js scripts/party-dev-store.js`.
If it shows a new action, field, game, phase or timing constant, update
`check.mjs` as above first. Move the commit on this line forward only after
you have done that, and both commands above exit 0 at the new commit.

## Bounds and assumptions

A pass covers exactly this, and nothing wider:

- **`host-present` and `fresh-answers` judge the snapshot**, what phones are
  sent, not the stored `h`, `a:` and `r:` fields: the handler derives the
  host and the current phrase's answers in `parseRoom()`.
- **Two requests at a time.** Three phones racing at once are not checked.
- **One room of four players**, in 61 situations: every game in the lobby, on
  the title card, playing, with a quiet host, part done, voting and final;
  Sounds Sus in each of its phases, with the spy as host and as a guest; and
  a lobby with one seat left. Other room sizes are not checked.
- **Each store command is one step.** Upstash runs a pipeline in order but
  not as a transaction, so another phone's command can land between two of
  ours. `EXPIRE` is treated as part of the command before it, so nothing here
  says anything about a room's lifetime.
- **Redis is `scripts/party-dev-store.js`.** A difference between it and
  Upstash is not caught.
- **The clock moves 1 ms per command** during a race. A request that stalls
  for seconds between its read and its write is not checked.
- **A join under a name already in the room** is in the menu twice: the
  host's name (a takeover where the host is quiet) and seat 1's (refused
  where seat 1 is pinging).
- **Not checked at all:** rate limits (off, as in `vite.config.js`), the
  doodle image GET, what a snapshot may reveal about votes or the spy,
  whether final standings can still shift after they are first shown, room
  creation racing a join, and everything in the browser.
