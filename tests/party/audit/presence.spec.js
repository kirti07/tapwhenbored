// A. Coming and going. In every game, at every phase, a player who reloads,
// leaves and returns, switches apps or closes the tab must find their seat
// again, and must not disturb anyone else's party.

import { test } from "./table.js";
import { GAMES, VOTES, playScreen, start, finish, allHandIn, allVote } from "./play.js";

for (const game of GAMES) {
  const play = playScreen(game);

  test(`${game}: reload at every phase`, async ({ party }) => {
    test.setTimeout(180_000);
    const t = await party(game);
    const [host, riya, dev, kabir, meera] = t.phones;
    await t.step("Riya reloads in the lobby", () => riya.reload(), { screen: "lobby" });
    await t.step("the host reloads in the lobby", () => host.reload(), { screen: "lobby" });
    await t.step("the host starts the round", () => start(t), { screen: play });
    await t.step("Dev reloads during the round", () => dev.reload(), { screen: play });
    if (VOTES.includes(game)) {
      await t.step("everyone hands in", async () => { await allHandIn(t); await t.all("vote"); }, { screen: "vote" });
      await t.step("Kabir reloads during the vote", () => kabir.reload(), { screen: ["vote", "final"] });
      await t.step("everyone votes", async () => { await allVote(t); await t.all("final", 30_000); }, { screen: "final" });
    } else {
      await t.step("the round is played to the end", () => finish(t), { screen: "final" });
    }
    await t.step("Meera reloads on the results", () => meera.reload(), { screen: "final" });
    await t.step("the host reloads on the results", () => host.reload(), { screen: "final" });
  });

  test(`${game}: leave for the homepage and come back, at every phase`, async ({ party }) => {
    test.setTimeout(180_000);
    const t = await party(game);
    const [, riya, dev, kabir, meera, zoya] = t.phones;
    await t.step("Riya leaves the lobby for the homepage", () => riya.leave(), { screen: "lobby" });
    await t.step("Riya comes back by her link", () => riya.comeBack(), { screen: "lobby" });
    await t.step("Dev leaves the lobby and comes back by typing the code", async () => {
      const code = t.code;
      await dev.leave();
      await dev.comeBackByCode(code);
    }, { screen: "lobby" });
    await t.step("the host starts the round", () => start(t), { screen: play });
    await t.step("Kabir leaves during the round", () => kabir.leave(), { screen: play });
    await t.step("Kabir comes back by his link", () => kabir.comeBack(), { screen: play });
    await t.step("Meera leaves during the round and comes back by typing the code", async () => {
      const code = t.code;
      await meera.leave();
      await meera.comeBackByCode(code);
    }, { screen: play });
    await t.step("the round is played to the end", () => finish(t), { screen: "final" });
    await t.step("Zoya leaves the results for the homepage", () => zoya.leave(), { screen: "final" });
    await t.step("Zoya comes back by her link", () => zoya.comeBack(), { screen: "final" });
    await t.step("Riya leaves the results and comes back by typing the code", async () => {
      const code = t.code;
      await riya.leave();
      await riya.comeBackByCode(code);
    }, { screen: "final" });
  });

  test(`${game}: a player closes the tab mid-round and never returns`, async ({ party }) => {
    test.setTimeout(180_000);
    const t = await party(game, { cap: "short" });
    const zoya = t.phones[5];
    await t.step("the host starts the round", () => start(t), { screen: play });
    await t.step("Zoya closes the tab", () => zoya.closeTab(), { screen: play });
    // The other five play on. The round must not wait for Zoya past its clock.
    await t.step("the other five finish, and the round ends without her", () => finish(t), { screen: "final" });
  });
}

for (const game of ["flip-it", "sounds-sus"]) {
  const play = playScreen(game);

  test(`${game}: a guest switches apps for 25 seconds`, async ({ party }) => {
    test.setTimeout(180_000);
    const t = await party(game);
    const riya = t.phones[1];
    await t.step("Riya switches to another app in the lobby", async () => {
      await riya.hide();
      await riya.page.waitForTimeout(5500); // 25 s at the suite's 20% clock, and a bit
    }, { screen: "lobby" });
    await t.step("Riya comes back to the party", () => riya.show(), { screen: "lobby" });
    await t.step("the host starts the round", () => start(t), { screen: play });
    await t.step("the round is played to the end", () => finish(t), { screen: "final" });
  });

  test(`${game}: the host switches apps for 25 seconds, in the lobby and mid-round`, async ({ party }) => {
    test.setTimeout(180_000);
    const t = await party(game);
    const host = t.phones[0];
    await t.step("the host switches to another app in the lobby", async () => {
      await host.hide();
      await host.page.waitForTimeout(5500);
    }, { screen: "lobby" });
    await t.step("the host comes back", () => host.show(), { screen: "lobby" });
    await t.step("whoever is host now starts the round", () => start(t), { screen: play });
    await t.step("the first host switches apps again", async () => {
      await host.hide();
      await host.page.waitForTimeout(5500);
    }, { screen: play });
    await t.step("the first host comes back", () => host.show(), { screen: play });
    await t.step("the round is played to the end", () => finish(t), { screen: "final" });
  });
}
