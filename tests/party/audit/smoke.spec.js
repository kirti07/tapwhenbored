// The harness, proved on the plainest party there is.

import { test } from "./table.js";
import { start, finish } from "./play.js";

test("smoke: six phones play a round of Flip It", async ({ party }) => {
  test.setTimeout(120_000);
  const t = await party("flip-it");
  await t.step("six players are in the lobby", async () => {}, { screen: "lobby" });
  await t.step("the host starts", () => start(t), { screen: "play" });
  await t.step("everyone solves the board", () => finish(t), { screen: "final" });
});
