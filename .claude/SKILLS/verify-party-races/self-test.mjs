#!/usr/bin/env node
// Proves check.mjs can fail. For each promise that holds today, it breaks a
// COPY of the handler in a temp folder (the repo is never touched) the way a
// careless edit would, runs check.mjs against the copy, and expects that
// promise to be reported BROKEN. Run it after changing check.mjs.
//
//   node .claude/SKILLS/verify-party-races/self-test.mjs

import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const check = fileURLToPath(new URL("./check.mjs", import.meta.url));
const FILES = ["api/_lib/party.js", "api/_lib/sounds-sus.js", "src/party/rules.js",
  "src/party/games/humour-prompts.js", "scripts/party-dev-store.js"];

// [promise, what the edit does, file, text to find (exactly once), replacement]
const BREAKS = [
  ["seats", "join takes its seat from the room it read, not from HINCRBY", "api/_lib/party.js",
    'const [n] = await store.pipeline([["HINCRBY", key, "seats", 1]]);', "const n = room.players.length + 1;"],
  ["dealt", "start no longer deals Humour Me's phrase", "api/_lib/party.js",
    'if (room.game === "humour-me") deal.push(["HSETNX", key, "pi", fresh(PROMPTS.length, used)]);', ""],
  ["one-next-room", "rematch writes next with HSET, so the last double tap wins", "api/_lib/party.js",
    '[["HSETNX", roomKey(code), "next", made.code]]', '[["HSET", roomKey(code), "next", made.code]]'],
  ["fair-votes", "vote no longer refuses a seat's own entry", "api/_lib/party.js",
    'if (target.seat === seat) reject(400, "your own");', ""],
  ["fresh-answers", "after a skip, answers to the skipped phrase still count", "api/_lib/party.js",
    'if (skips && (m[1] === "r" || m[1] === "a")) continue; // for a skipped phrase', ""],
  ["spy-present", "Sounds Sus only notices the spy leaving once play has begun", "api/_lib/sounds-sus.js",
    '[spyLeft, "left"]', '[kicked[spy], "left"]'],
  ["host-present", "a removed seat stays host", "api/_lib/party.js",
    "if (here.length) room.host = here[0].seat;", ""],
  ["seats", "two phones can both take over one quiet seat", "api/_lib/party.js",
    'if (!won) reject(409, "name taken");', ""],
  ["no-crash", "kick no longer checks that its target exists", "api/_lib/party.js",
    'if (!target || target.seat === room.host) reject(400, "bad target");', 'if (target.seat === room.host) reject(400, "bad target");'],
];

let bad = 0;
for (const [id, what, file, find, put] of BREAKS) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "verify-party-races-"));
  try {
    for (const f of FILES) cpSync(path.join(repo, f), path.join(dir, f), { recursive: true });
    writeFileSync(path.join(dir, "package.json"), '{ "type": "module" }');
    const source = readFileSync(path.join(dir, file), "utf8");
    if (source.split(find).length !== 2) {
      console.log(`STALE   ${id}: "${find}" is not in ${file} exactly once. The code moved: update BREAKS.`);
      bad++;
      continue;
    }
    writeFileSync(path.join(dir, file), source.replace(find, () => put));
    const run = spawnSync(process.execPath, [check], { env: { ...process.env, PARTY_VERIFY_ROOT: dir }, encoding: "utf8" });
    const caught = run.status === 1 && run.stdout.includes(`BROKEN  ${id}:`);
    console.log(`${caught ? "caught " : "MISSED "} ${id}: ${what}`);
    if (!caught) bad++;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
console.log(bad ? `\nFAIL: ${bad} break(s) not caught.` : "\nOK: every break was caught.");
process.exit(bad ? 1 : 0);
