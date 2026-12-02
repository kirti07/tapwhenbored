// The Tap Party audit's table: six phones in one room.
//
// Each phone is its own browser context, so its own storage, and has the verbs
// a real player has: join, reload, leave, come back, switch apps, close the
// tab, or turn up in a browser that remembers nothing. After every step
// `agree()` checks what any player at the table would notice: everyone is in
// the same room on the same screen, nobody is listed twice or missing, nobody
// was thrown out, and no page logged an error.
//
// A broken expectation is an *issue*: recorded, screenshotted, and the
// scenario carries on, so one run lists every problem. The issues land in
// test-results/party-audit/, which scripts/party-audit.js turns into the bug
// report. Run with `npm run audit:party`.

import { test as base, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

export { expect };

export const NAMES = ["Aman", "Riya", "Dev", "Kabir", "Meera", "Zoya"];
export const OUT = path.resolve("test-results/party-audit");
const WAIT = 20_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 90);
const codeOf = (url) => { try { return new URL(url).searchParams.get("r"); } catch { return null; } };

// What a browser logs that is not the page's fault: a failed fetch (the page
// handles those), the homepage's leaderboard host, which the test config
// makes unresolvable, and WebKit's wording for a request cut off by leaving
// the page ("... due to access control checks").
const NOISE = /^Failed to load resource|leaderboard\.test\.invalid|due to access control checks/;

export const screenOf = (page, name) => page.locator(`[data-screen="${name}"]`);

class Phone {
  constructor(table, name) {
    Object.assign(this, { table, name, present: true, link: null, page: null, context: null });
  }

  async open() {
    this.context = await this.table.browser.newContext();
    await this.newPage();
  }

  async newPage() {
    this.page = await this.context.newPage();
    const { errors } = this.table;
    this.page.on("pageerror", (e) => {
      if (!NOISE.test(e.message)) errors.push(`${this.name}: ${e.message}`);
    });
    this.page.on("console", (m) => {
      // The party page's errors only. A phone that has left for the homepage
      // logs the homepage's: its leaderboard is pointed at a host that cannot
      // resolve (playwright.config.js), which WebKit reports several ways.
      // A request cut off by navigating back is logged after the URL changes.
      if (m.type() !== "error" || NOISE.test(m.text())) return;
      if (new URL(this.page.url()).pathname.startsWith("/party")) errors.push(`${this.name}: ${m.text()}`);
    });
    this.page.on("dialog", (d) => d.accept());
  }

  /** The screen this phone shows, by its data-screen name. */
  async screen() {
    try {
      return await this.page.evaluate(() => document.querySelector("main [data-screen]:not([hidden])")?.dataset.screen || "none");
    } catch {
      return "loading"; // mid-navigation
    }
  }

  /** The seat this phone remembers for the room it is in, or null. */
  async seat() {
    return this.page.evaluate(() => {
      const code = new URLSearchParams(location.search).get("r");
      return JSON.parse(localStorage.getItem("twb:party.seats") || "{}")[code]?.seat ?? null;
    });
  }

  /** Open `link` and take a seat under this phone's name. */
  async join(link = this.table.link) {
    this.link ||= link;
    await this.page.goto(link);
    await expect(screenOf(this.page, "join")).toBeVisible({ timeout: WAIT });
    await this.page.fill("#joinName", this.name);
    await this.page.click("#joinForm button[type=submit]");
  }

  async reload() { await this.page.reload(); }

  /** Off to the homepage: the phone is no longer at the table. */
  async leave() {
    await this.page.goto("/");
    this.present = false;
  }

  /** Back by the link this player was first sent. */
  async comeBack() {
    await this.page.goto(this.link);
    this.present = true;
  }

  /** Back by typing a room code on the join page. */
  async comeBackByCode(code) {
    await this.page.goto("/party/?join");
    await this.page.fill("#codeInput", code);
    await this.page.click("#codeForm button[type=submit]");
    this.present = true;
  }

  /** An app switch: the page is hidden, so it stops polling and pinging. */
  async hide() {
    await this.page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    this.present = false;
  }

  async show() {
    await this.page.evaluate(() => {
      delete document.hidden;
      delete document.visibilityState;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    this.present = true;
  }

  async closeTab() {
    await this.page.close();
    this.present = false;
  }

  /** A new tab in the same browser, on the link this player was first sent. */
  async reopen() {
    await this.newPage();
    await this.page.goto(this.link);
    this.present = true;
  }

  /** The same person in a browser that remembers nothing. With `keepOld` the
   *  first browser stays open, still pinging. */
  async freshBrowser({ keepOld = false } = {}) {
    const old = this.context;
    if (!keepOld) await old.close();
    await this.open();
    await this.page.goto(this.link);
    this.present = true;
    return old;
  }
}

class Table {
  constructor(browser, info, game) {
    Object.assign(this, { browser, info, game, phones: [], errors: [], issues: [], log: [], removed: new Set(), shot: false });
  }

  get host() { return this.phones[0]; }
  get here() { return this.phones.filter((p) => p.present); }
  /** The room code the table is in now: it changes on a rematch. */
  get code() { return codeOf(this.here[0].page.url()); }

  /** Everyone still expected in the room: joined, and not removed by a host. */
  get people() { return this.phones.map((p) => p.name).filter((n) => !this.removed.has(n)); }

  async seat(n, cap) {
    const host = new Phone(this, NAMES[0]);
    await host.open();
    this.phones.push(host);
    await host.page.goto("/party/");
    await host.page.fill("#setupName", host.name);
    await host.page.locator(`#setupPick .pick--${this.game}`).click();
    // The longest limit on offer, so a step never races the clock; "short"
    // for the scenarios that wait a clock out.
    const caps = host.page.locator("#setupPick .pick-cap");
    if (await host.page.locator("#setupPick .pick-caps").isVisible()) await (cap === "short" ? caps.first() : caps.last()).click();
    await host.page.click("#setupGo");
    await expect(screenOf(host.page, "lobby")).toBeVisible({ timeout: WAIT });
    this.link = `/party/?r=${codeOf(host.page.url())}`;
    host.link = this.link;
    for (let i = 1; i < n; i++) {
      const p = new Phone(this, NAMES[i] || `P${i}`);
      await p.open();
      this.phones.push(p);
      await p.join();
      await expect(screenOf(p.page, "lobby")).toBeVisible({ timeout: WAIT });
    }
  }

  /** The room as the server gives it to any phone. */
  async room(code = this.code) {
    const res = await this.here[0].page.request.get(`/api/party/?r=${code}`);
    return res.ok() ? (await res.json()).room : null;
  }

  /** The phone at the table that is the host right now. It moves on a
   *  handover, which takes a few seconds: null if nobody has it after 15. */
  async hostNow() {
    for (const until = Date.now() + 15_000; ;) {
      const room = await this.room();
      for (const p of this.here) if ((await p.seat()) === room.host) return p;
      if (Date.now() > until) return null;
      await sleep(500);
    }
  }

  /** One more person with a phone, not yet in the room. */
  async guest(name) {
    const p = new Phone(this, name);
    await p.open();
    p.link = this.link;
    this.phones.push(p);
    return p;
  }

  /** Record a problem and carry on. Each distinct problem is recorded once per scenario. */
  async issue(title, expected, seen) {
    if (this.issues.some((i) => i.title === title)) return;
    const shots = await this.screenshots(`issue-${this.issues.length + 1}`);
    this.issues.push({ title, expected, seen, after: this.log.at(-1) || "setup", shots });
    expect.soft(false, `[audit] ${title}\n  expected: ${expected}\n  seen: ${seen}`).toBe(true);
  }

  async screenshots(tag) {
    const out = [];
    for (const p of this.phones) {
      if (p.page.isClosed()) continue;
      const file = path.join("shots", `${slug(this.info.title)}-${tag}-${p.name}.png`);
      try {
        fs.mkdirSync(path.join(OUT, "shots"), { recursive: true });
        await p.page.screenshot({ path: path.join(OUT, file), timeout: 3000 });
        out.push(file);
      } catch { /* a page mid-navigation: the others still tell the story */ }
    }
    return out;
  }

  /** One thing that happens at the table, then the checks. */
  async step(what, body, checks = {}) {
    this.log.push(what);
    await base.step(what, async () => {
      await body();
      await this.agree(checks);
    });
  }

  /**
   * What everyone at the table would notice. Phones poll once a second, so
   * they get a few seconds to catch up before a disagreement counts.
   * `screen`: the screen (or screens) they should all be on, when known.
   */
  async agree({ screen } = {}) {
    const want = screen ? [].concat(screen) : null;
    const here = this.here;
    let seen;
    for (const until = Date.now() + 8000; ;) {
      seen = await Promise.all(here.map(async (p) => ({ name: p.name, code: codeOf(p.page.url()), screen: await p.screen() })));
      const screens = new Set(seen.map((s) => s.screen));
      const settled = new Set(seen.map((s) => s.code)).size === 1 && screens.size === 1
        && !screens.has("loading") && (!want || want.includes(seen[0].screen));
      if (settled || Date.now() > until) break;
      await sleep(250);
    }
    const list = (key) => seen.map((s) => `${s.name}: ${s[key]}`).join(", ");
    // A phone that was thrown out cannot play on: it is reported below, once,
    // and the rest of the scenario goes on without it.
    for (const s of seen) if (s.screen === "gone" || s.screen === "join") here.find((p) => p.name === s.name).present = false;

    for (const s of seen.filter((x) => x.screen === "gone")) {
      const p = here.find((x) => x.name === s.name);
      await this.issue(`${s.name} was put out of the party`, `${s.name} stays in the room`,
        `${s.name}'s screen says "${await p.page.locator("#goneH").textContent()}"`);
    }
    for (const s of seen.filter((x) => x.screen === "join")) {
      await this.issue(`${s.name} was asked to join again`, `${s.name} is back in their seat`, `${s.name} is on the join form`);
    }
    if (new Set(seen.map((s) => s.code)).size > 1) {
      await this.issue("The table is split across rooms", "every phone in the same room", list("code"));
    }
    const settled = seen.filter((s) => s.screen !== "gone" && s.screen !== "join");
    if (new Set(settled.map((s) => s.screen)).size > 1) {
      await this.issue("Phones show different screens", "every phone on the same screen", list("screen"));
    } else if (want && settled.length && !want.includes(settled[0].screen)) {
      await this.issue(`The table is not on the ${want.join(" or ")} screen`, want.join(" or "), list("screen"));
    }

    const room = await this.room();
    if (!room) await this.issue("The room cannot be read", "a room", `no room for code ${this.code}`);
    else {
      const names = room.players.filter((p) => p.kickedAt == null).map((p) => p.name).sort();
      const twice = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
      if (twice.length) {
        await this.issue(`${twice.join(" and ")} listed twice in the room`, `players: ${this.people.sort().join(", ")}`, `players: ${names.join(", ")}`);
      } else if (names.join() !== [...this.people].sort().join()) {
        await this.issue("The room's player list is wrong", `players: ${[...this.people].sort().join(", ")}`, `players: ${names.join(", ")}`);
      }
    }

    for (const e of this.errors.splice(0)) await this.issue(`Console error: ${e.slice(0, 80)}`, "no console errors", e);
  }

  /** Wait for every phone at the table to reach `screen`; an issue if they do not. */
  async all(screen, timeout = WAIT) {
    const want = [].concat(screen);
    const until = Date.now() + timeout;
    for (;;) {
      const seen = await Promise.all(this.here.map((p) => p.screen()));
      if (seen.every((s) => want.includes(s))) return true;
      if (Date.now() > until) return false; // agree() reports who is where
      await sleep(200);
    }
  }
}

/** `party(game, { n, cap })` seats a table; the fixture files its issues afterwards. */
export const test = base.extend({
  party: async ({ browser }, use, info) => {
    const tables = [];
    await use(async (game, { n = 6, cap = "long" } = {}) => {
      const t = new Table(browser, info, game);
      tables.push(t);
      await t.seat(n, cap);
      return t;
    });
    for (const t of tables) {
      // A scenario that could not go on (a button that never came, say) is an issue too.
      const hard = info.errors.find((e) => !String(e.message).includes("[audit]"));
      if (hard) {
        const shots = await t.screenshots("stuck");
        t.issues.push({
          title: "The scenario could not continue", expected: "the next step is possible",
          seen: String(hard.message || hard).replace(/\u001b\[\d+m/g, "").split("\n").slice(0, 6).join("\n"),
          after: t.log.at(-1) || "setup", shots,
        });
      }
      fs.mkdirSync(OUT, { recursive: true });
      fs.writeFileSync(path.join(OUT, `${slug(info.title)}.json`), JSON.stringify({
        scenario: info.title, file: path.basename(info.file), game: t.game, steps: t.log, issues: t.issues,
      }, null, 2));
      for (const p of t.phones) await p.context.close().catch(() => {});
    }
  },
});
