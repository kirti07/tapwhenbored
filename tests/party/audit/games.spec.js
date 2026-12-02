// B. Each game's own edges, with six players.

import { test, expect } from "./table.js";
import { PUZZLES, start, finish, handIn, handInBlank, allHandIn, allVote, sameText } from "./play.js";

/** Every phone at the table shows `count` rows in the results. */
async function rows(t, count) {
  for (const p of t.here) {
    const n = await p.page.locator("#resList .res-row").count();
    if (n !== count) await t.issue("The results table is the wrong length", `${count} rows on every phone`, `${p.name} sees ${n}`);
  }
}

for (const game of PUZZLES) {
  test(`${game}: nobody finishes before the clock`, async ({ party }) => {
    test.setTimeout(120_000);
    const t = await party(game, { cap: "short" });
    await t.step("the host starts the round", () => start(t), { screen: "play" });
    await t.step("nobody touches the board until time is up", async () => {
      await t.all("final", 40_000);
      await sameText(t, "#podH", "who won");
      await rows(t, 6);
    }, { screen: "final" });
  });

  test(`${game}: the host calls time once half are done`, async ({ party }) => {
    test.setTimeout(120_000);
    const t = await party(game);
    const [host, riya, dev] = t.phones;
    await t.step("the host starts the round", () => start(t), { screen: "play" });
    await t.step("three of six finish", () => Promise.all([host, riya, dev].map((p) => handIn(p, game))), { screen: "play" });
    await t.step("the host taps End round", async () => {
      await host.page.click("#endBtn");
      await t.all("final");
      await sameText(t, "#podH", "who won");
      await rows(t, 6);
    }, { screen: "final" });
  });
}

test("doodle-on: every page comes back blank", async ({ party }) => {
  test.setTimeout(120_000);
  const t = await party("doodle-on");
  await t.step("the host starts the round", () => start(t), { screen: "play" });
  await t.step("all six tap Done without drawing", async () => {
    await Promise.all(t.here.map(handInBlank));
    await t.all("final", 30_000);
    await sameText(t, "#podH", "who won");
  }, { screen: "final" });
});

test("doodle-on: only one player draws, so there is nothing to vote on", async ({ party }) => {
  test.setTimeout(120_000);
  const t = await party("doodle-on");
  const [host, ...rest] = t.phones;
  await t.step("the host starts the round", () => start(t), { screen: "play" });
  await t.step("the host draws; the other five hand in blank pages", async () => {
    await Promise.all([handIn(host, "doodle-on"), ...rest.map(handInBlank)]);
    await t.all("final", 30_000);
    await sameText(t, "#podH", "who won");
    await rows(t, 6);
  }, { screen: "final" });
});

test("doodle-on: the vote — your own is off limits, a vote can change, a voter can leave", async ({ party }) => {
  test.setTimeout(120_000);
  const t = await party("doodle-on");
  const [, riya, , , , zoya] = t.phones;
  await t.step("the host starts the round", () => start(t), { screen: "play" });
  await t.step("all six draw", async () => { await allHandIn(t); await t.all("vote"); }, { screen: "vote" });
  await t.step("every phone sees six doodles with its own switched off", async () => {
    for (const p of t.here) {
      const tiles = await p.page.locator("#voteGrid .vote-tile").count();
      const own = await p.page.locator(".vote-tile.is-own:disabled").count();
      if (tiles !== 6 || own !== 1) await t.issue("The ballot is wrong", "six doodles, exactly one of them the phone's own and disabled", `${p.name} sees ${tiles} doodles, ${own} disabled as their own`);
    }
  }, { screen: ["vote", "final"] });
  await t.step("Riya votes, then changes her mind; Zoya closes the tab without voting", async () => {
    const others = riya.page.locator(".vote-tile:not(.is-own)");
    await others.nth(0).click({ timeout: 4000 }).catch(() => {});
    await others.nth(1).click({ timeout: 4000 }).catch(() => {});
    const picked = await riya.page.locator(".vote-tile.is-picked").count();
    if ((await riya.screen()) === "vote" && picked !== 1) await t.issue("A changed vote does not show as one vote", "one doodle marked as Riya's pick", `${picked} marked`);
    await zoya.closeTab();
  }, { screen: ["vote", "final"] });
  await t.step("the rest vote; the vote ends without Zoya", async () => {
    await allVote(t);
    await t.all("final", 30_000);
    await sameText(t, "#podH", "who won");
    await rows(t, 6);
  }, { screen: "final" });
});

test("humour-me: only two answers come in, so there is nothing to vote on", async ({ party }) => {
  test.setTimeout(120_000);
  const t = await party("humour-me");
  const [host, riya] = t.phones;
  await t.step("the host starts the round", () => start(t), { screen: "play" });
  await t.step("only the host and Riya answer; the clock runs out", async () => {
    await handIn(host, "humour-me");
    await handIn(riya, "humour-me");
    await t.all("final", 40_000);
    for (const p of t.here) {
      if (!(await p.page.locator(".hm-none").isVisible())) await t.issue("Too few answers is not explained", "\"Fewer than 3 answers came in\" on every phone", `${p.name} does not see it`);
    }
  }, { screen: "final" });
});

test("humour-me: skip the phrase, a long answer with emoji, the reveal", async ({ party }) => {
  test.setTimeout(120_000);
  const t = await party("humour-me");
  const [host, riya, ...rest] = t.phones;
  const long = `${"so very long ".repeat(7)}🎉🦖 fin`.slice(0, 100);
  let first;
  await t.step("the host starts the round", async () => {
    await start(t);
    await expect(host.page.locator(".hm-phrase")).toBeVisible({ timeout: 20_000 });
    first = await host.page.locator(".hm-phrase").textContent();
  }, { screen: "play" });
  await t.step("the host skips the phrase", async () => {
    await host.page.getByRole("button", { name: "Skip phrase" }).click();
    await expect(host.page.locator(".hm-phrase")).not.toHaveText(first, { timeout: 20_000 });
    await t.all("play");
    await sameText(t, ".hm-phrase", "the phrase");
    if (await host.page.getByRole("button", { name: "Skip phrase" }).isVisible()) {
      await t.issue("The host can skip twice", "one skip a round", "the Skip phrase button is still there");
    }
  }, { screen: "play" });
  await t.step("everyone answers; Riya's is 100 characters with emoji", async () => {
    await Promise.all([handIn(riya, "humour-me", long), handIn(host, "humour-me"), ...rest.map((p) => handIn(p, "humour-me"))]);
    await t.all("vote");
    const shown = await host.page.locator(".vote-tile", { hasText: "🎉🦖 fin" }).count();
    if (shown !== 1) await t.issue("A long answer with emoji is not on the ballot intact", `"${long}" as one entry`, `${shown} entries match`);
  }, { screen: ["vote", "final"] });
  await t.step("everyone votes", async () => {
    await allVote(t);
    await t.all("final", 40_000);
    await sameText(t, "#podH", "who won");
  }, { screen: "final" });
});
