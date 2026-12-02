// `npm run audit:party` — the Tap Party audit, and its bug report.
//
// Runs the six-player scenarios (tests/party/audit/), then the race check
// (.claude/SKILLS/verify-party-races/), and writes one report of everything
// they found: test-results/party-bug-report.md. Extra arguments go to
// Playwright, e.g. `npm run audit:party -- sounds-sus`.
//
// Each scenario records its own issues (tests/party/audit/table.js); this
// gathers them. Exit 1 if either check found anything.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const OUT = "test-results/party-audit";
const REPORT = "test-results/party-bug-report.md";

// `--safari`: WebKit, Safari's engine, as an iPhone. Otherwise Chromium.
const args = process.argv.slice(2);
const safari = args.includes("--safari");
const project = safari ? "party-audit-safari" : "party-audit";
spawnSync("npx", ["playwright", "test", `--project=${project}`, "--workers=4", ...args.filter((a) => a !== "--safari")], {
  stdio: "inherit",
  env: { ...process.env, PARTY_AUDIT: "1" },
});
const races = spawnSync(process.execPath, [".claude/SKILLS/verify-party-races/check.mjs", "--explain"], { encoding: "utf8" });

const runs = fs.existsSync(OUT)
  ? fs.readdirSync(OUT).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(fs.readFileSync(path.join(OUT, f), "utf8")))
  : [];
runs.sort((a, b) => a.scenario.localeCompare(b.scenario));

// The same problem in several scenarios is one entry. Names differ between
// scenarios ("Riya listed twice", "Dev listed twice"), so group without them.
const NAMES = /\b(Aman|Riya|Dev|Kabir|Meera|Zoya|Isha)\b/g;
const groups = new Map();
for (const run of runs) {
  for (const issue of run.issues) {
    const key = issue.title.replace(NAMES, "A player").replace(/Console error: .*/, "Console error");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ run, issue });
  }
}
const entries = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
const bad = runs.filter((r) => r.issues.length);
const quote = (text) => String(text).split("\n").map((l) => `> ${l}`).join("\n");

const md = [];
md.push("# Tap Party bug report", "");
md.push(`Generated ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC by \`npm run audit:party${safari ? " -- --safari" : ""}\`, on ${safari ? "WebKit (Safari's engine) as an iPhone 13" : "Chromium as a Pixel 5"}.`, "");
md.push(`- Scenarios run: **${runs.length}**, each with six phones unless it says otherwise`);
md.push(`- Scenarios with no issue: **${runs.length - bad.length}**`);
md.push(`- Scenarios with issues: **${bad.length}**`);
md.push(`- Distinct issues: **${entries.length}**`, "");
md.push("Timings are at 20% of real time: the audit's \"25 seconds\" is five on the clock.", "");

md.push("## Issues from the six-player scenarios", "");
if (!entries.length) md.push("None.", "");
entries.forEach(([key, hits], n) => {
  const { run, issue } = hits[0];
  md.push(`### ${n + 1}. ${key}`, "");
  md.push(`Seen in ${hits.length} scenario${hits.length > 1 ? "s" : ""}.`, "");
  md.push(`**Expected:** ${issue.expected}`, "", "**Seen:**", "", quote(issue.seen), "");
  md.push(`**To reproduce** (${run.scenario}):`, "");
  const upTo = run.steps.indexOf(issue.after);
  md.push(`1. Six players join a ${run.game} room.`);
  run.steps.slice(0, upTo + 1).forEach((s, i) => md.push(`${i + 2}. ${s[0].toUpperCase()}${s.slice(1)}.`));
  md.push("");
  if (issue.shots.length) md.push(`Screens at that moment: ${issue.shots.map((s) => `[${path.basename(s, ".png").split("-").pop()}](party-audit/${s})`).join(" · ")}`, "");
  if (hits.length > 1) {
    md.push("Also in:", "");
    for (const h of hits.slice(1)) md.push(`- ${h.run.scenario}, after "${h.issue.after}": ${h.issue.seen.split("\n")[0]}`);
    md.push("");
  }
});

md.push("## Issues from the race check", "");
md.push("Two requests in flight at once, every order tried, against the real room API", "(`.claude/SKILLS/verify-party-races/`). No browser can time these on purpose.", "");
const found = (races.stdout || "").split(/\n(?=(?:NEW FINDING|known finding) )/).slice(1).map((b) => b.replace(/\n(?:OK|FAIL|No longer|COVERAGE)[\s\S]*$/, "").trimEnd());
if (!found.length) md.push(races.status === 0 ? "None." : `The race check did not run cleanly (exit ${races.status}).`, "");
for (const block of found) md.push("```text", block, "```", "");

md.push("## Every scenario", "");
md.push("| Scenario | Result |", "| --- | --- |");
for (const r of runs) md.push(`| ${r.scenario} | ${r.issues.length ? `${r.issues.length} issue${r.issues.length > 1 ? "s" : ""}` : "clean"} |`);
md.push("");

fs.mkdirSync(path.dirname(REPORT), { recursive: true });
fs.writeFileSync(REPORT, md.join("\n"));
console.log(`\n${entries.length} distinct issue(s) across ${bad.length} of ${runs.length} scenarios, plus ${found.length} race finding(s).`);
console.log(`Report: ${REPORT}`);
process.exit(entries.length || found.length || races.status !== 0 || !runs.length ? 1 : 0);
