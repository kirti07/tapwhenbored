// C. Sounds Sus, with six players: the cards, the clues, every way a vote can
// go, and every way the game can end.

import { test, expect } from "./table.js";
import { start, cards, readCards, talking, susVote, endSus, sameText } from "./play.js";

const now = (p) => p.page.locator(".ss-now").innerText().then((x) => x.replace(/\s+/g, " ").trim()).catch(() => "");

/** Start, deal, look. Returns `{ spy, word, innocents }` as phones. */
async function deal(t) {
  let seen;
  await t.step("the host starts; everyone looks at their card and taps ready", async () => {
    await start(t);
    seen = await cards(t);
    await talking(t);
  }, { screen: "game" });
  const { word, spies } = readCards(seen);
  if (spies.length !== 1) {
    await t.issue("The cards do not make one spy", "exactly one phone with the spy's card, five with the same word",
      Object.entries(seen).map(([n, c]) => `${n}: "${c}"`).join(", "));
  }
  const spy = t.phones.find((p) => p.name === spies[0]);
  return { seen, word, spy, innocents: t.phones.filter((p) => p !== spy) };
}

/** Everyone still in votes `target` out; `target` votes for `other`. */
const voteOut = (t, voters, target, other) => susVote(t, voters, (p) => (p === target ? other.name : target.name));

async function nextLap(t) {
  await (await t.hostNow()).page.getByRole("button", { name: "Next lap" }).click({ timeout: 20_000 });
  await talking(t);
}

test("sounds-sus: the cards — one spy, told so plainly; a reload keeps your card", async ({ party }) => {
  test.setTimeout(120_000);
  const t = await party("sounds-sus");
  const { seen, spy, innocents } = await deal(t);
  if (spy && !/you are the spy/i.test(seen[spy.name])) {
    await t.issue("The spy's card does not say \"You are the spy\"", "a card in its own format that reads \"You are the spy\"", `${spy.name}'s card reads "${seen[spy.name]}"`);
  }
  if (spy) {
    for (const p of [spy, innocents[0]]) {
      await t.step(`${p.name} (${p === spy ? "the spy" : "holding the word"}) reloads and peeks at the card again`, async () => {
        await p.reload();
        await p.page.getByRole("button", { name: "Peek at my card" }).click({ timeout: 20_000 });
        await expect(p.page.locator(".ss-card.is-spy, .ss-card .ss-w")).not.toHaveText("…");
        const again = (await p.page.locator(".ss-card").innerText()).replace(/\s+/g, " ").trim();
        if (again !== seen[p.name]) await t.issue("A reload changes a player's card", `"${seen[p.name]}"`, `"${again}"`);
      }, { screen: "game" });
    }
  }
});

test("sounds-sus: the clues — the spy never opens, every phone names the same speaker, turns pass", async ({ party }) => {
  test.setTimeout(150_000);
  const t = await party("sounds-sus");
  const { spy } = await deal(t);
  // A phone writes "You" for its own player.
  const speakerOn = async (p) => (await p.page.locator(".ss-order li.is-now .ss-n").textContent({ timeout: 5000 }).catch(() => "(nobody)")).replace(/^You$/, p.name);
  let first;
  await t.step("the first clue", async () => {
    await sameText(t, ".ss-order", "the speaking order");
    first = await speakerOn(t.host);
    if (spy && first === spy.name) await t.issue("The spy speaks first", "an innocent player opens every lap", `${first}, the spy, is first`);
  }, { screen: "game" });
  await t.step("the first speaker taps Done", async () => {
    await t.phones.find((p) => p.name === first).page.getByRole("button", { name: "Done", exact: true }).click();
    await expect.poll(() => speakerOn(t.host), { timeout: 10_000 }).not.toBe(first);
    await sameText(t, ".ss-order li.is-now .ss-n", "whose turn it is");
  }, { screen: "game" });
  let second;
  await t.step("the second speaker closes the tab mid-turn", async () => {
    second = await speakerOn(t.host);
    await t.phones.find((p) => p.name === second).closeTab();
  }, { screen: "game" });
  await t.step("their time runs out and the turn passes on", async () => {
    const watcher = t.here[0];
    const moved = await expect.poll(() => speakerOn(watcher), { timeout: 20_000 }).not.toBe(second).then(() => true, () => false);
    if (!moved) await t.issue("A speaker who left holds up the lap", `the turn passes on after ${second}'s time`, `still ${second}'s turn 20 s later`);
  }, { screen: "game" });
});

test("sounds-sus: a tied vote puts nobody out", async ({ party }) => {
  test.setTimeout(150_000);
  const t = await party("sounds-sus");
  await deal(t);
  const [a, b, c, d, e, f] = t.phones;
  await t.step("three vote for Aman and three for Riya", async () => {
    await susVote(t, t.here, (p) => ([b, c, d].includes(p) ? a.name : [a, e, f].includes(p) ? b.name : a.name));
    await expect.poll(() => now(a), { timeout: 20_000 }).toContain("out");
    for (const p of t.here) {
      const says = await now(p);
      if (!/Nobody's out/.test(says)) await t.issue("A tie does not read as a tie", "\"Nobody's out\" on every phone", `${p.name} sees "${says}"`);
    }
  }, { screen: "game" });
  await t.step("the host starts the next lap with all six", async () => {
    await nextLap(t);
    const n = await a.page.locator(".ss-order li:not(.is-out)").count();
    if (n !== 6) await t.issue("A tie still drops a player", "six players in lap 2", `${n} in the speaking order`);
  }, { screen: "game" });
});

test("sounds-sus: an innocent is voted out, stays in the room, reloads, and sees the reveal", async ({ party }) => {
  test.setTimeout(150_000);
  const t = await party("sounds-sus");
  const { innocents } = await deal(t);
  const [out, other] = innocents;
  await t.step(`everyone votes ${out.name} out`, async () => {
    await voteOut(t, t.here, out, other);
    await expect.poll(() => now(t.host), { timeout: 20_000 }).toContain("out");
    await sameText(t, ".ss-now .ss-hint", "who was put out");
  }, { screen: "game" });
  await t.step("the host starts the next lap", async () => {
    await nextLap(t);
    if (!(await out.page.locator(".ss-out").isVisible())) await t.issue("A voted-out player is not told", `"You're out" on ${out.name}'s phone`, "no such message");
  }, { screen: "game" });
  await t.step(`${out.name} reloads`, async () => {
    await out.reload();
    await expect(out.page.locator(".ss-order")).toBeVisible({ timeout: 20_000 });
    if (!(await out.page.locator(".ss-out").isVisible())) await t.issue("A reload forgets a player is out", `"You're out" on ${out.name}'s phone`, "no such message");
  }, { screen: "game" });
  await t.step(`${out.name} leaves for the homepage and comes back`, async () => { await out.leave(); await out.comeBack(); }, { screen: "game" });
  await t.step("the host ends the game", async () => {
    await endSus(t);
    await t.all("final");
    await sameText(t, ".ss-reveal", "the reveal");
  }, { screen: "final" });
  await t.step(`${out.name} leaves the results and comes back`, async () => { await out.leave(); await out.comeBack(); }, { screen: "final" });
});

for (const [how, heading] of [["wrong", "The room wins."], ["right", "The spy wins."], ["nobody answers", "The room wins."]]) {
  test(`sounds-sus: the spy is caught and guesses — ${how}`, async ({ party }) => {
    test.setTimeout(150_000);
    const t = await party("sounds-sus");
    const { spy, word, innocents } = await deal(t);
    await t.step("everyone votes the spy out", async () => {
      await voteOut(t, t.here, spy, innocents[0]);
      await expect.poll(() => now(spy), { timeout: 20_000 }).toContain("You're caught");
      const page = await spy.page.locator('[data-screen="game"]').innerText();
      if (word && page.includes(word)) await t.issue("The caught spy is shown the word", "the word stays off the spy's phone until the end", `"${word}" is on ${spy.name}'s screen`);
      if (await spy.page.getByRole("button", { name: "Wrong guess" }).count()) await t.issue("The spy can judge their own guess", "no judging buttons on the spy's phone", "the buttons are there");
    }, { screen: "game" });
    await t.step(how === "nobody answers" ? "nobody judges the guess; its time runs out" : `an innocent player taps "${how === "right" ? "They got it" : "Wrong guess"}"`, async () => {
      if (how !== "nobody answers") await innocents[1].page.getByRole("button", { name: how === "right" ? "They got it" : "Wrong guess" }).click();
      await t.all("final", 40_000);
      await sameText(t, "#podH", "who won");
      const said = await t.host.page.locator("#podH").textContent();
      if (said !== heading) await t.issue("The wrong side wins", `"${heading}"`, `"${said}"`);
    }, { screen: "final" });
  });
}

test("sounds-sus: with four players, two innocents out means the spy wins", async ({ party }) => {
  test.setTimeout(150_000);
  const t = await party("sounds-sus", { n: 4 });
  const { spy, innocents } = await deal(t);
  const [first, second, third] = innocents;
  await t.step(`lap 1: ${first.name} is voted out`, async () => {
    await voteOut(t, t.here, first, second);
    await expect.poll(() => now(spy), { timeout: 20_000 }).toContain("out");
  }, { screen: "game" });
  await t.step("the host starts lap 2", () => nextLap(t), { screen: "game" });
  await t.step(`lap 2: ${second.name} is voted out, leaving two`, async () => {
    await voteOut(t, [spy, second, third], second, third);
    await t.all("final", 30_000);
    const said = await t.host.page.locator("#podH").textContent();
    if (said !== "The spy wins.") await t.issue("Two players left does not end the game for the spy", "\"The spy wins.\"", `"${said}"`);
    await sameText(t, ".ss-reveal", "the reveal");
  }, { screen: "final" });
});

test("sounds-sus: play again three times — a new spy and a new word each time", async ({ party }) => {
  test.setTimeout(240_000);
  const t = await party("sounds-sus");
  const spies = [];
  const words = [];
  for (const round of ["first", "second", "third"]) {
    const { spy, word } = await deal(t);
    spies.push(spy?.name);
    words.push(word);
    await t.step(`the host ends the ${round} game and taps Same again`, async () => {
      await endSus(t);
      await t.all("final");
      await (await t.hostNow()).page.click("#rematchBtn");
      await t.all("lobby");
    }, { screen: "lobby" });
  }
  if (new Set(spies).size !== 3) await t.issue("The same player is the spy again", "three different spies in three games", spies.join(", "));
  if (new Set(words).size !== 3) await t.issue("A word repeats", "three different words in three games", words.join(", "));
});
