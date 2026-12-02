// Play again. The host's rematch opens a new room and every phone follows
// into it, once. The link a player was first sent still points at the old
// room, and that is the link they tap when they come back.

import { test, expect, screenOf } from "./table.js";
import { playScreen, start, finish } from "./play.js";

async function rematch(t) {
  await (await t.hostNow()).page.click("#rematchBtn");
  await t.all("lobby");
}

for (const game of ["flip-it", "sounds-sus"]) {
  const play = playScreen(game);

  test(`${game}: after a rematch, a player reopens the link they were first sent`, async ({ party }) => {
    test.setTimeout(180_000);
    const t = await party(game);
    const [, riya, dev] = t.phones;
    await t.step("the host starts the round", () => start(t), { screen: play });
    await t.step("the round is played to the end", () => finish(t), { screen: "final" });
    await t.step("the host taps Same again and everyone follows", () => rematch(t), { screen: "lobby" });
    await t.step("Riya leaves for the homepage", () => riya.leave(), { screen: "lobby" });
    await t.step("Riya comes back by the link she was first sent", () => riya.comeBack(), { screen: "lobby" });
    await t.step("Dev reloads in the new lobby", () => dev.reload(), { screen: "lobby" });
    await t.step("the host starts the second round", () => start(t), { screen: play });
    await t.step("Dev leaves, then comes back by the link he was first sent", async () => {
      await dev.leave();
      await dev.comeBack();
    }, { screen: play });
    await t.step("the second round is played to the end", () => finish(t), { screen: "final" });
  });

  test(`${game}: a player is away when the host rematches, then returns`, async ({ party }) => {
    test.setTimeout(180_000);
    const t = await party(game);
    const [, riya, dev] = t.phones;
    await t.step("the host starts the round", () => start(t), { screen: play });
    await t.step("the round is played to the end", () => finish(t), { screen: "final" });
    await t.step("Riya and Dev leave for the homepage", async () => { await riya.leave(); await dev.leave(); }, { screen: "final" });
    // Neither is in the new room until their phone follows.
    t.removed.add(riya.name).add(dev.name);
    await t.step("the host taps Same again", () => rematch(t), { screen: "lobby" });
    t.removed.delete(riya.name);
    await t.step("Riya comes back by her link and is pulled into the new room", () => riya.comeBack(), { screen: "lobby" });
    await t.step("the host starts the second round", () => start(t), { screen: play });
    // Dev missed the start. He cannot be seated, and must be told why.
    t.log.push("Dev comes back after the second round has started");
    await dev.page.goto(dev.link);
    await expect(screenOf(dev.page, "gone")).toBeVisible({ timeout: 20_000 });
    const told = await dev.page.locator("#goneH").textContent();
    if (!/started without you/i.test(told)) await t.issue("A player who missed the rematch is not told why", "\"The next round started without you\"", `"${told}"`);
    await t.step("the second round is played to the end", () => finish(t), { screen: "final" });
  });

  test(`${game}: three rematches in a row keep the same six players`, async ({ party }) => {
    test.setTimeout(240_000);
    const t = await party(game);
    for (const round of ["first", "second", "third"]) {
      await t.step(`the host starts the ${round} round`, () => start(t), { screen: play });
      await t.step(`the ${round} round is played to the end`, () => finish(t), { screen: "final" });
      await t.step(`the host taps Same again after the ${round} round`, () => rematch(t), { screen: "lobby" });
    }
  });
}
