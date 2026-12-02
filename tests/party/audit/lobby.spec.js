// The lobby's edges: who may take a seat, and what happens to a seat when its
// phone forgets it, doubles up, is removed, or belongs to a host who walks off.

import { test, expect, screenOf } from "./table.js";
import { start, finish } from "./play.js";

/** A phone outside the table opens the link and tries to join as `name`. */
async function stranger(t, name, { taps = 1 } = {}) {
  const context = await t.browser.newContext();
  const page = await context.newPage();
  await page.goto(t.link);
  if (await screenOf(page, "join").isVisible({ timeout: 5000 }).catch(() => false)) {
    await page.fill("#joinName", name);
    const go = page.locator("#joinForm button[type=submit]");
    if (taps === 2) await go.dblclick(); else await go.click();
    await page.waitForTimeout(1500);
  }
  const screen = await page.evaluate(() => document.querySelector("main [data-screen]:not([hidden])")?.dataset.screen);
  const said = screen === "join" ? await page.locator("#joinErr").textContent() : screen === "gone" ? await page.locator("#goneH").textContent() : "";
  return { context, page, screen, said };
}

test("a player whose browser forgot them comes back after their phone went quiet", async ({ party }) => {
  test.setTimeout(120_000);
  const t = await party("flip-it");
  const riya = t.phones[1];
  // Decided: the returning phone takes over the quiet seat with that name.
  await t.step("Riya's browser loses its storage; 25 s later she opens her link and joins as Riya again", async () => {
    await riya.context.close();
    await riya.page.waitForTimeout(0).catch(() => {});
    await new Promise((r) => setTimeout(r, 5500));
    await riya.open();
    await riya.page.goto(riya.link);
    await expect(screenOf(riya.page, "join")).toBeVisible({ timeout: 20_000 });
    await riya.page.fill("#joinName", riya.name);
    await riya.page.click("#joinForm button[type=submit]");
    await expect(screenOf(riya.page, "lobby")).toBeVisible({ timeout: 20_000 });
  }, { screen: "lobby" });
  await t.step("the host starts the round", () => start(t), { screen: "play" });
  await t.step("the round is played to the end", () => finish(t), { screen: "final" });
});

test("a second phone tries to join under a name that is already playing", async ({ party }) => {
  test.setTimeout(120_000);
  const t = await party("flip-it");
  // Decided: refused while the first phone with that name is still there.
  await t.step("a second phone opens the link and joins as Riya, while Riya is still in the lobby", async () => {
    const s = await stranger(t, "Riya");
    if (s.screen !== "join" || !s.said) {
      await t.issue("A second phone could take a name already in the room", "the join is refused, with a reason", `the second phone is on the ${s.screen} screen${s.said ? `, told "${s.said}"` : ""}`);
    }
    await s.context.close();
  }, { screen: "lobby" });
});

test("joining: a double tap, a second tab, a late phone", async ({ party }) => {
  test.setTimeout(120_000);
  const t = await party("flip-it");
  const riya = t.phones[1];
  await t.step("Isha opens the link and double-taps Join", async () => {
    const isha = await t.guest("Isha");
    await isha.page.goto(t.link);
    await isha.page.fill("#joinName", "Isha");
    await isha.page.locator("#joinForm button[type=submit]").dblclick();
  }, { screen: "lobby" });
  await t.step("Riya opens her link in a second tab of the same browser", async () => {
    const tab = await riya.context.newPage();
    await tab.goto(riya.link);
    await tab.waitForTimeout(1500);
    const on = await tab.evaluate(() => document.querySelector("main [data-screen]:not([hidden])")?.dataset.screen);
    if (on !== "lobby") await t.issue("A second tab does not find the seat", "the second tab shows the lobby, in Riya's seat", `the second tab shows the ${on} screen`);
    await tab.close();
  }, { screen: "lobby" });
  await t.step("the host starts the round", () => start(t), { screen: "play" });
  await t.step("a new phone opens the link after the start", async () => {
    const s = await stranger(t, "Late");
    if (s.screen !== "gone" || !/already started/i.test(s.said)) {
      await t.issue("A late phone is not turned away clearly", "\"This party has already started\"", `the ${s.screen} screen${s.said ? `, "${s.said}"` : ""}`);
    }
    await s.context.close();
  }, { screen: "play" });
});

test("a full room turns the next phone away", async ({ party }) => {
  test.setTimeout(180_000);
  const t = await party("flip-it", { n: 10 });
  await t.step("an eleventh phone tries to join a game that seats ten", async () => {
    const s = await stranger(t, "Eleven");
    if (s.screen !== "join" || !/full/i.test(s.said)) {
      await t.issue("A full room does not say it is full", "the join is refused: \"This room is full\"", `the ${s.screen} screen${s.said ? `, "${s.said}"` : ""}`);
    }
    await s.context.close();
  }, { screen: "lobby" });
});

test("the host removes a player in the lobby", async ({ party }) => {
  test.setTimeout(120_000);
  const t = await party("flip-it");
  const [host, riya] = t.phones;
  await t.step("the host taps × next to Riya", async () => {
    await host.page.locator('button[aria-label="Remove Riya"]').click();
    t.removed.add("Riya");
    riya.present = false;
    await expect(screenOf(riya.page, "gone")).toBeVisible({ timeout: 20_000 });
    const told = await riya.page.locator("#goneH").textContent();
    if (!/removed/i.test(told)) await t.issue("A removed player is not told they were removed", "\"You were removed from this party\"", `"${told}"`);
  }, { screen: "lobby" });
  await t.step("Riya reopens her link", async () => {
    await riya.page.goto(riya.link);
    await riya.page.waitForTimeout(1500);
    const on = await riya.screen();
    if (on !== "gone") await t.issue("A removed player can walk back in", "Riya still sees that she was removed", `Riya is on the ${on} screen`);
  }, { screen: "lobby" });
  await t.step("the host starts the round with five", () => start(t), { screen: "play" });
  await t.step("the round is played to the end", () => finish(t), { screen: "final" });
});

test("the host walks away: someone else can start, and later play again", async ({ party }) => {
  test.setTimeout(180_000);
  const t = await party("flip-it");
  const host = t.phones[0];
  await t.step("the host closes the tab in the lobby", () => host.closeTab(), { screen: "lobby" });
  await t.step("after the handover, the new host starts the round", () => start(t), { screen: "play" });
  await t.step("the round is played to the end", () => finish(t), { screen: "final" });
  await t.step("the new host taps Same again", async () => {
    t.removed.add(host.name); // the first host is not there to follow
    const now = await t.hostNow();
    if (!now) throw new Error("nobody at the table is the host, so nobody can play again");
    await now.page.click("#rematchBtn");
    await t.all("lobby");
  }, { screen: "lobby" });
});

test("a game that needs four cannot start with three", async ({ party }) => {
  test.setTimeout(120_000);
  const t = await party("sounds-sus", { n: 4 });
  const host = t.phones[0];
  await t.step("the host removes Kabir, leaving three", async () => {
    await host.page.locator('button[aria-label="Remove Kabir"]').click();
    t.removed.add("Kabir");
    t.phones[3].present = false;
    await expect(host.page.locator("#startBtn")).toBeDisabled({ timeout: 10_000 }).catch(async () => {
      await t.issue("A game can start below its minimum", "Start is disabled with three players in Sounds Sus", `Start reads "${await host.page.locator("#startBtn").textContent()}" and is enabled`);
    });
  }, { screen: "lobby" });
});
