// Driving a round on the audit's table: the shortest honest way from one
// phase to the next for each game, for whichever phones are at the table.

import { expect, screenOf } from "./table.js";
import { solve } from "../../helpers/lights-out.js";
import { solveFifteen } from "../../helpers/fifteen.js";

const WAIT = 20_000;
export const VOTES = ["doodle-on", "humour-me"];
export const PUZZLES = ["flip-it", "slide-n-order"];
export const GAMES = [...PUZZLES, ...VOTES, "sounds-sus"];
/** The screen a game is played on: the social games draw their own. */
export const playScreen = (game) => (game === "sounds-sus" ? "game" : "play");

const frameOf = async (page) => {
  const frame = page.frameLocator("iframe.round-frame");
  await expect(frame.locator("html")).toHaveAttribute("data-party", "on", { timeout: WAIT });
  await page.waitForTimeout(450); // faster than the scaled minimum is refused
  return frame;
};

/** This phone finishes its part of the round. */
export async function handIn(p, game, text = `${p.name}'s ending`) {
  const page = p.page;
  if (game === "humour-me") {
    await page.fill(".hm-input", text, { timeout: WAIT });
    await page.click(".hm-write button[type=submit]");
    return;
  }
  const frame = await frameOf(page);
  if (game === "doodle-on") {
    const box = await frame.locator("#canvas").boundingBox();
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.5, { steps: 6 });
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.8, { steps: 6 });
    await page.mouse.up();
    await frame.locator("#doneBtn").click();
  } else if (game === "flip-it") {
    const tiles = frame.locator("#board .tile");
    const cells = await tiles.evaluateAll((els) => els.map((el) => (el.classList.contains("tile--on") ? 1 : 0)));
    for (const t of solve(Math.round(Math.sqrt(cells.length)), cells).picks) await tiles.nth(t).click();
  } else {
    const cells = await frame.locator("#tilesGrid .cell")
      .evaluateAll((els) => els.map((c) => (c.textContent.trim() ? Number(c.textContent.trim()) : null)));
    for (const v of solveFifteen(cells)) {
      await frame.locator("#tilesGrid .tile", { hasText: new RegExp(`^${v}$`) }).press("Enter");
    }
  }
}

/** Doodle On: Done on an empty page. */
export async function handInBlank(p) {
  const frame = await frameOf(p.page);
  await frame.locator("#doneBtn").click();
}

/** The host starts; everyone at the table lands on the round. */
export async function start(t) {
  const host = await t.hostNow();
  if (!host) throw new Error("nobody at the table is the host, so nobody can start");
  await host.page.click("#startBtn");
  await t.all(playScreen(t.game));
}

/** Everyone at the table hands in. */
export async function allHandIn(t, phones = t.here) {
  await Promise.all(phones.map((p) => handIn(p, t.game)));
}

/** Everyone at the table votes for the first entry that is not their own. */
export async function allVote(t, phones = t.here) {
  // A vote can close on its clock before the last tap: that is not a failure here.
  await Promise.all(phones.map((p) => p.page.locator(".vote-tile:not(.is-own)").first().click({ timeout: 4000 }).catch(() => {})));
}

/** Sounds Sus: the host ends the game. */
export async function endSus(t) {
  await (await t.hostNow()).page.getByRole("button", { name: "End game" }).click({ timeout: WAIT });
}

/** From a round in play to the results, with everyone at the table taking part. */
export async function finish(t) {
  if (t.game === "sounds-sus") await endSus(t);
  else {
    await allHandIn(t);
    if (VOTES.includes(t.game)) {
      await t.all("vote");
      await allVote(t);
    }
  }
  await t.all("final", 30_000);
}

/** Sounds Sus: every phone at the table looks at its card and taps ready.
 *  Returns what each phone's card said, by name. */
export async function cards(t, phones = t.here) {
  const seen = {};
  // The card screen is four seconds at the audit's clock. A phone that
  // misses it peeks from the clues screen, as a slow player would.
  await Promise.all(phones.map(async (p) => {
    const reveal = p.page.getByRole("button", { name: "Reveal my card" });
    const peek = p.page.getByRole("button", { name: "Peek at my card" });
    await expect(reveal.or(peek).first()).toBeVisible({ timeout: WAIT });
    await reveal.click({ timeout: 1500 }).catch(() => peek.click({ timeout: WAIT }));
    const card = p.page.locator(".ss-card.is-spy, .ss-card.is-word");
    if (!(await card.isVisible({ timeout: 1500 }).catch(() => false))) await peek.click({ timeout: WAIT }).catch(() => {});
    await expect(p.page.locator(".ss-card.is-spy, .ss-card .ss-w")).not.toHaveText("…", { timeout: WAIT });
    seen[p.name] = (await card.innerText()).replace(/\s+/g, " ").trim();
    await p.page.getByRole("button", { name: /Hide & ready|Hide my card/ }).click({ timeout: 5000 }).catch(() => {});
  }));
  return seen;
}

export const lobby = (t) => screenOf(t.host.page, "lobby");

/**
 * Do the phones at the table all show the same text at `selector`? An issue
 * if not. A phone writes "You" where the others write its player's name, so
 * that is read as the name; and phones poll a second apart, so they get a
 * few seconds to catch up.
 */
export async function sameText(t, selector, what) {
  const read = (p) => p.page.locator(selector).first().innerText({ timeout: 3000 }).catch(() => "(nothing)")
    .then((x) => x.replace(/\bYou (are|were|weren't)\b/g, (m, v) => `${p.name} ${{ are: "is", were: "was", "weren't": "wasn't" }[v]}`)
      .replace(/\bYou\b/g, p.name).replace(/\s+/g, " ").trim());
  let seen;
  for (const until = Date.now() + 5000; ;) {
    seen = await Promise.all(t.here.map(async (p) => [p.name, await read(p)]));
    if (new Set(seen.map((s) => s[1])).size === 1 || Date.now() > until) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  if (new Set(seen.map((s) => s[1])).size > 1) {
    await t.issue(`Phones disagree on ${what}`, `the same ${what} on every phone`, seen.map(([n, x]) => `${n}: "${x}"`).join(", "));
  }
}

/** Sounds Sus: the table reaches the clues (every phone shows the speaking order). */
export async function talking(t, phones = t.here) {
  await Promise.all(phones.map((p) => expect(p.page.locator(".ss-order")).toBeVisible({ timeout: WAIT })));
}

/** Sounds Sus: the host calls the vote, then each voter taps `pick(voter)`'s name. */
export async function susVote(t, voters, pick) {
  await (await t.hostNow()).page.getByRole("button", { name: "Start voting" }).click({ timeout: WAIT });
  await Promise.all(voters.map((p) => p.page.locator(".ss-tile", { hasText: pick(p) }).click({ timeout: WAIT })));
}

/** Sounds Sus: who holds the spy card, and the word, from what cards() saw. */
export function readCards(seen) {
  const texts = Object.values(seen);
  const word = texts.find((x) => texts.filter((y) => y === x).length > 1);
  const spies = Object.keys(seen).filter((n) => seen[n] !== word);
  return { word: (word || "").replace(/ ?The secret word$/i, ""), spies };
}
