#!/usr/bin/env node
// Exhaustive race check for the Tap Party room API.
//
// It runs the real handler (api/_lib/party.js) over the repo's in-memory
// store (scripts/party-dev-store.js), puts a room in a known situation, then
// sends two requests at once and tries EVERY order in which their store
// commands can reach the store. After each order it checks the promises in
// INVARIANTS. How to read and maintain it: SKILL.md, next to this file.
//
//   node .claude/SKILLS/verify-party-races/check.mjs
//     --only <text>   only situations whose "game, situation" contains text
//     --explain       print the step-by-step story for known findings too
//     --jobs <n>      worker processes (default: CPU count, at most 8)
//
// Exit 0: nothing new. 1: a new finding. 2: a request type was never raced.

import { fork } from "node:child_process";
import { readFileSync } from "node:fs";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

// The code under check: this repo's, unless self-test.mjs points at a copy.
const ROOT = process.env.PARTY_VERIFY_ROOT
  ? pathToFileURL(`${process.env.PARTY_VERIFY_ROOT}/`)
  : new URL("../../../", import.meta.url);
const { createHandler } = await import(new URL("api/_lib/party.js", ROOT));
const { createMemoryStore } = await import(new URL("scripts/party-dev-store.js", ROOT));
const R = await import(new URL("src/party/rules.js", ROOT));

const INVARIANTS = {
  "no-crash": "A request to a healthy store gets an answer, never a 503.",
  "seats": "Every phone told it joined holds its own seat, and a room never seats more than its game allows.",
  "dealt": "A started round has its content dealt: Humour Me's phrase, Sounds Sus's word and spy.",
  "spy-present": "While Sounds Sus is being played, the spy is one of the players in the game.",
  "fresh-answers": "Every Humour Me answer on the ballot was written for the phrase in play.",
  "host-present": "The host is a seat that is still in the room.",
  "one-next-room": "A rematch sends everyone to one room, and that room is complete.",
  "fair-votes": "Every stored vote is for an entry on the ballot, and not the voter's own.",
};

const ORIGIN = "http://party.test";
const API = `${ORIGIN}/api/party/`;
const T0 = 1_700_000_000_000;
const NAMES = ["Asha", "Bo", "Chen", "Dee"];
const JPEG = new Uint8Array(120);
JPEG.set([0xff, 0xd8, 0xff]);

// The handler's randomness, made repeatable: the same room code, seed, spy
// and tokens on every run of a situation.
const rng = { a: 1, n: 0 };
crypto.getRandomValues = (arr) => {
  for (let i = 0; i < arr.length; i++) {
    rng.a = (rng.a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(rng.a ^ (rng.a >>> 15), 1 | rng.a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    arr[i] = (t ^ (t >>> 14)) >>> 0;
  }
  return arr;
};
crypto.randomUUID = () => `uuid-${++rng.n}`;

async function sha256(text) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

/* ---------- talking to the handler ---------- */

async function send(handler, action) {
  const headers = new Headers({ origin: ORIGIN });
  let request;
  if (action.image) {
    headers.set("content-type", "image/jpeg");
    headers.set("x-party", JSON.stringify(action.body));
    request = { method: "POST", url: API, headers, arrayBuffer: async () => JPEG.buffer };
  } else {
    request = { method: "POST", url: API, headers, text: async () => JSON.stringify(action.body) };
  }
  const res = await handler(request);
  return { status: res.status, body: await res.json() };
}

async function get(handler, code) {
  const res = await handler({ method: "GET", url: `${API}?r=${code}`, headers: new Headers() });
  return { status: res.status, body: await res.json() };
}

async function rawOf(base, code) {
  const [flat] = await base.pipeline([["HGETALL", `party:${code}`]]);
  const raw = {};
  for (let i = 0; i < flat.length; i += 2) raw[flat[i]] = flat[i + 1];
  return raw;
}

const handlerOn = (store, w) => createHandler({ store, now: () => w.t, scale: 1, limits: null });

/* ---------- situations: a room, built one request at a time ---------- */

async function build(game, script, seed) {
  rng.a = seed;
  rng.n = 0;
  const w = { t: T0 };
  const base = createMemoryStore(() => w.t);
  const log = [];
  const handler = handlerOn({ pipeline: (list) => (log.push({ t: w.t, list }), base.pipeline(list)) }, w);
  const ctx = { game, seats: [], tags: {} };

  const b = {
    ctx,
    advance: (ms) => { w.t += ms; },
    async post(i, type, extra = {}, image = false) {
      const who = i == null ? {} : { seat: ctx.seats[i].seat, token: ctx.seats[i].token };
      const res = await send(handler, { image, body: { type, code: ctx.code, ...who, ...extra } });
      w.t += 1;
      if (res.status !== 200) throw new Error(`setup: ${type} by seat ${i} → ${res.status} ${res.body.error}`);
      return res.body;
    },
    async open(n = 4) {
      const made = await b.post(null, "create", { name: NAMES[0], emoji: 0, game });
      Object.assign(ctx, { code: made.code, seed: made.room.seed });
      ctx.seats.push({ seat: 0, token: made.token });
      for (let i = 1; i < n; i++) {
        const j = await b.post(null, "join", { name: NAMES[i] || `P${i}`, emoji: i % R.FACES.length });
        ctx.seats.push({ seat: j.seat, token: j.token });
      }
    },
    start: () => b.post(0, "start"),
    async pings(seats) { for (const i of seats) await b.post(i, "ping"); },
    async handIn(i) {
      const by = R.GAMES[game].by;
      if (game === "doodle-on") ctx.tags[i] = (await b.post(i, "doodle", { seed: ctx.seed, ms: 2500 }, true)).tag;
      else if (game === "humour-me") ctx.tags[i] = (await b.post(i, "answer", { text: `ending ${i}` })).tag;
      else if (by === "time" || by === "moves") await b.post(i, "result", { seed: ctx.seed, ms: 2500, moves: 20 + i });
    },
    async voteAll(seats) { for (const i of seats) await b.post(i, "vote", { tag: ctx.tags[(i + 1) % 4] }); },
    sus: async () => (await get(handler, ctx.code)).body.room.sus,
    spy: async () => Number((await rawOf(base, ctx.code)).spy),
    // Everyone votes for `target`, who votes for someone else.
    async accuseAll(target) {
      for (let i = 0; i < 4; i++) await b.post(i, "accuse", { target: i === target ? (target + 1) % 4 : target });
    },
  };
  await script(b);
  const raw = await rawOf(base, ctx.code);
  if (raw.spy != null) ctx.spy = Number(raw.spy);
  if (raw.start && game === "sounds-sus") ctx.speaker = (await b.sus()).speaker ?? null;
  return { game, log, t: w.t, rng: { ...rng }, ctx };
}

const lobby = async (b) => { await b.open(); b.advance(1000); };
const playing = async (b) => { await lobby(b); await b.start(); b.advance(8000); };
const allIn = async (b) => { await playing(b); for (const i of [0, 1, 2, 3]) await b.handIn(i); b.advance(1000); };
const quiet = async (b) => { b.advance(15000); await b.pings([1, 2, 3]); b.advance(10000); };
const talking = async (b) => { await playing(b); for (const i of [0, 1, 2, 3]) await b.post(i, "ready"); b.advance(1000); };
const discussing = async (b) => {
  await talking(b);
  for (let s; (s = (await b.sus()).speaker) != null;) await b.post(s, "said");
  b.advance(1000);
};
const susVote = async (b) => { await discussing(b); await b.post(0, "call"); b.advance(1000); };

const COMMON = {
  "lobby": lobby,
  "lobby, host quiet for 25 s": async (b) => { await b.open(); await quiet(b); },
  "title card": async (b) => { await lobby(b); await b.start(); b.advance(2000); },
  "playing": playing,
  "playing, host quiet for 25 s": async (b) => { await lobby(b); await b.start(); await quiet(b); },
};
const HAND_IN = {
  "playing, 2 of 4 done": async (b) => { await playing(b); await b.handIn(1); await b.handIn(2); b.advance(1000); },
  "playing, 3 of 4 done": async (b) => { await playing(b); for (const i of [0, 1, 2]) await b.handIn(i); b.advance(1000); },
};
const VOTES = {
  "voting": allIn,
  "voting, 3 of 4 voted": async (b) => { await allIn(b); await b.voteAll([0, 1, 2]); b.advance(1000); },
  "final": async (b) => { await allIn(b); await b.voteAll([0, 1, 2, 3]); b.advance(3100); },
};
const SUS = {
  "talking": talking,
  "discussing": discussing,
  "voting": susVote,
  "a player voted out": async (b) => {
    await susVote(b);
    const spy = await b.spy();
    await b.accuseAll([1, 2, 3].find((s) => s !== spy));
    b.advance(3100);
  },
  "spy caught, guessing": async (b) => { await susVote(b); await b.accuseAll(await b.spy()); b.advance(3100); },
  "final": async (b) => { await playing(b); await b.post(0, "end"); b.advance(1000); },
};

function scriptsFor(game) {
  const g = R.GAMES[game];
  if (g.by === "spy") return { ...COMMON, ...SUS };
  const out = { ...COMMON, ...HAND_IN };
  if (g.by === "votes") Object.assign(out, VOTES);
  else out.final = allIn;
  if (game === "humour-me") {
    out["playing, after a skip"] = async (b) => { await playing(b); await b.post(0, "skip"); b.advance(8000); };
  }
  if (game === "flip-it" || game === "doodle-on") {
    out["lobby, one seat left"] = async (b) => { await b.open(R.maxPlayers(game) - 1); b.advance(1000); };
  }
  return out;
}

/** Every situation to check. Sounds Sus gets each one twice: with the spy in
 *  the host's seat, and in another. */
async function plan() {
  const out = [];
  for (const game of Object.keys(R.GAMES)) {
    for (const [name, script] of Object.entries(scriptsFor(game))) {
      if (game !== "sounds-sus") { out.push({ name, ...(await build(game, script, 1)) }); continue; }
      const want = new Map();
      for (let seed = 1; seed <= 60 && want.size < 2; seed++) {
        const sit = await build(game, script, seed);
        let spy = sit.ctx.spy;
        if (spy == null) { // not started yet: who would a start, alone, deal?
          const w = await restore(sit);
          await send(handlerOn(w.base, w), startAction(sit.ctx));
          spy = Number((await rawOf(w.base, sit.ctx.code)).spy);
          sit.ctx.spy = spy; // a guess, good only for building the menu
        }
        const kind = spy === 0 ? "the spy is the host" : `the spy is seat ${spy}`;
        if (!want.has(spy === 0)) want.set(spy === 0, { name: `${name}; ${kind}`, ...sit });
      }
      if (want.size < 2) throw new Error(`no seed gave both spy placements for sounds-sus, ${name}`);
      out.push(...want.values());
    }
  }
  return out;
}

async function restore(sit) {
  const w = { t: T0 };
  w.base = createMemoryStore(() => w.t);
  for (const e of sit.log) { w.t = e.t; await w.base.pipeline(e.list); }
  w.t = sit.t;
  Object.assign(rng, sit.rng);
  return w;
}

/* ---------- the menu: what a phone might send in a situation ---------- */

const startAction = (ctx) => ({ kind: "start", label: "start by seat 0", body: { type: "start", code: ctx.code, ...ctx.seats[0] } });

function menu(ctx) {
  const { code, game, seats, seed, tags } = ctx;
  const g = R.GAMES[game];
  const out = [];
  const seen = new Set();
  const add = (i, type, extra = {}, image = false) => {
    const body = { type, code, ...(i == null ? {} : seats[i]), ...extra };
    const key = JSON.stringify(body);
    if (seen.has(key)) return;
    seen.add(key);
    const detail = Object.entries(extra).filter(([k]) => !["seed", "ms", "moves", "name", "emoji"].includes(k))
      .map(([k, v]) => ` ${k}=${JSON.stringify(v)}`).join("");
    out.push({ kind: type, label: i == null ? `${type} as "${extra.name}" from a new phone` : `${type}${detail} by seat ${i}`, body, image });
  };

  add(null, "join", { name: "Zed", emoji: 5 });
  // A name already in the room: a takeover if that seat is quiet, else refused.
  add(null, "join", { name: NAMES[0].toUpperCase(), emoji: 5 });
  add(null, "join", { name: NAMES[1], emoji: 5 });
  add(0, "ping"); add(1, "ping");
  add(0, "start"); add(1, "start");
  for (const target of [1, 2, 3]) add(0, "kick", { target });
  add(1, "kick", { target: 0 }); add(1, "kick", { target: 2 });
  add(0, "kick", { target: 11 }); // a seat nobody holds, as a stale phone might send
  add(0, "end"); add(0, "rematch");

  if (g.by === "time" || g.by === "moves") for (const i of [0, 1, 2, 3]) add(i, "result", { seed, ms: 2500, moves: 20 + i });
  if (game === "doodle-on") {
    for (const i of [0, 1, 2]) add(i, "doodle", { seed, ms: 2500 }, true);
    add(3, "result", { seed, ms: 2500, blank: true });
    add(1, "title", { title: "a cat" });
  }
  if (game === "humour-me") {
    for (const i of [0, 1, 2, 3]) add(i, "answer", { text: `late ending ${i}` });
    add(0, "skip");
  }
  if (g.by === "votes" && tags[0]) {
    add(0, "vote", { tag: tags[1] }); add(1, "vote", { tag: tags[2] });
    add(3, "vote", { tag: tags[0] }); add(3, "vote", { tag: tags[3] }); // the last is seat 3's own
  }
  if (g.by === "spy") {
    const spy = ctx.spy ?? 2;
    const others = [0, 1, 2, 3].filter((s) => s !== spy);
    add(1, "card"); add(1, "ready"); add(2, "ready");
    add(1, "said"); add(2, "said");
    if (ctx.speaker != null) add(ctx.speaker, "said");
    add(0, "call"); add(0, "lap");
    add(1, "accuse", { target: 2 }); add(2, "accuse", { target: 1 });
    add(others[0], "accuse", { target: spy }); add(others[1], "accuse", { target: spy });
    add(others[0], "guess", { right: true }); add(others[1], "guess", { right: false });
    add(spy, "guess", { right: true });
  }
  return out;
}

/* ---------- one race, one order ---------- */

/**
 * Restore the situation, start every racer, then let one store command
 * through at a time, in the order `prefix` picks (first waiting racer beyond
 * it). Upstash runs a pipeline's commands in order but not as a transaction,
 * so each command is its own step; EXPIRE rides with the command before it.
 */
async function runRace(sit, racers, prefix) {
  const w = await restore(sit);
  const st = racers.map(() => ({ go: null, cmd: null, res: null }));
  const trace = [];
  const choices = [];
  const fails = new Map();
  const fail = (id, msg) => { if (!fails.has(id)) fails.set(id, msg); };
  let wake;
  const arm = () => new Promise((r) => { wake = r; });
  const gated = (i) => ({
    async pipeline(list) {
      const out = [];
      for (const cmd of list) {
        if (cmd[0] !== "EXPIRE") await new Promise((go) => { st[i].go = go; st[i].cmd = cmd; wake(); });
        out.push((await w.base.pipeline([cmd]))[0]);
      }
      return out;
    },
  });

  for (let i = 0; i < racers.length; i++) {
    const parked = arm();
    send(handlerOn(gated(i), w), racers[i]).then((res) => { st[i].res = res; wake(); });
    await parked;
  }
  for (;;) {
    const waiting = st.flatMap((s, i) => (s.go ? [i] : []));
    if (!waiting.length) break;
    const pick = prefix[choices.length] ?? 0;
    choices.push({ n: waiting.length, pick });
    const i = waiting[pick];
    const { go, cmd } = st[i];
    st[i].go = null;
    w.t += 1;
    trace.push({ i, cmd });
    const parked = arm();
    go();
    await parked;
    await checkStep(w, sit, fail);
  }
  const results = st.map((s) => s.res);
  await checkEnd(w, sit, racers, results, fail);
  return { choices, trace, results, fails };
}

async function explore(sit, racers, onRun) {
  let prefix = [];
  for (;;) {
    const run = await runRace(sit, racers, prefix);
    onRun(run);
    const c = run.choices;
    let d = c.length - 1;
    while (d >= 0 && c[d].pick + 1 >= c[d].n) d--;
    if (d < 0) return;
    prefix = c.slice(0, d).map((x) => x.pick);
    prefix.push(c[d].pick + 1);
  }
}

/* ---------- the promises ---------- */

function hostAndNext(raw, room, nextRaw, fail) {
  // The host as phones see it: the snapshot's, not the stored `h` field.
  if (room && raw[`x:${room.host}`] != null) fail("host-present", `seat ${room.host} is the host and has been removed from the room`);
  if (raw.next && !(nextRaw.g && nextRaw["p:0"] && nextRaw["t:0"])) {
    fail("one-next-room", `the room points to next room ${raw.next} before that room has a game and a host`);
  }
}

/** After every store command. */
async function checkStep(w, sit, fail) {
  const raw = await rawOf(w.base, sit.ctx.code);
  const seen = await get(handlerOn(w.base, w), sit.ctx.code);
  hostAndNext(raw, seen.body.room, raw.next ? await rawOf(w.base, raw.next) : {}, fail);
}

/** Once both requests have been answered, and then as the clock runs on. */
async function checkEnd(w, sit, racers, results, fail) {
  const { code } = sit.ctx;
  const game = sit.game;
  const plain = handlerOn(w.base, w);
  const at = (t) => `+${((t - sit.t) / 1000).toFixed(3)} s`;

  results.forEach((r, i) => {
    if (r.status === 503) fail("no-crash", `"${racers[i].label}" was answered 503 ${r.body.error}`);
  });

  const raw = await rawOf(w.base, code);
  const seen = await get(plain, code);
  if (seen.status !== 200) return fail("no-crash", `reading the room was answered ${seen.status} ${seen.body.error}`);
  const room = seen.body.room;

  // seats
  const max = R.maxPlayers(game);
  const given = new Set();
  for (let i = 0; i < racers.length; i++) {
    if (racers[i].kind !== "join" || results[i].status !== 200) continue;
    const { seat, token } = results[i].body;
    if (given.has(seat)) fail("seats", `two phones were both given seat ${seat}`);
    given.add(seat);
    if (seat >= max) fail("seats", `a phone was given seat ${seat} in a game that seats ${max}`);
    if (raw[`t:${seat}`] !== (await sha256(token))) fail("seats", `the room did not keep the token it gave seat ${seat}`);
    if (!room.players.some((p) => p.seat === seat)) fail("seats", `seat ${seat} was told it joined but is not in the room`);
  }
  if (room.players.length > max) fail("seats", `${room.players.length} players are in a game that seats ${max}`);

  // dealt
  if (raw.start && game === "humour-me" && raw.pi == null) fail("dealt", "the round started with no phrase");
  if (raw.start && game === "sounds-sus" && (raw.spy == null || raw.w == null)) fail("dealt", "the round started with no spy or no word");

  // fresh-answers: what counts is what the room hands out, `room.results`.
  if (game === "humour-me" && raw.start) {
    const playAt = R.timetable(room).playAt;
    for (const [seat, r] of Object.entries(room.results)) {
      if (r.at < playAt) {
        fail("fresh-answers", `seat ${seat}'s answer was handed in at ${at(r.at)}, but the phrase now in play (number ${room.prompt}) only opens for answers at ${at(playAt)}; it was written for the phrase before`);
      }
    }
  }

  // fair-votes. A tag is party.js's tagOf(): sha256(`${k}:${seat}`), 12 hex.
  if (R.GAMES[game].by === "votes" && raw.start) {
    const drew = R.drew(room, R.timetable(room).playAt);
    const tagOf = async (seat) => (await sha256(`${raw.k}:${seat}`)).slice(0, 12);
    const owners = new Map();
    for (const p of drew) owners.set(await tagOf(p.seat), p.seat);
    for (const k of Object.keys(raw)) {
      const m = /^v:(\d+)$/.exec(k);
      if (!m) continue;
      const tag = JSON.parse(raw[k]).tag;
      if (!owners.has(tag)) fail("fair-votes", `seat ${m[1]}'s vote is for an entry that is not on the ballot`);
      else if (owners.get(tag) === Number(m[1])) fail("fair-votes", `seat ${m[1]} voted for its own entry`);
    }
  }

  // one-next-room
  const nextRaw = raw.next ? await rawOf(w.base, raw.next) : {};
  hostAndNext(raw, room, nextRaw, fail);
  for (let i = 0; i < racers.length; i++) {
    if (racers[i].kind !== "rematch" || results[i].status !== 200) continue;
    const b = results[i].body;
    const sent = b.code ?? b.room?.next;
    if (sent !== raw.next) fail("one-next-room", `"${racers[i].label}" was sent to room ${sent}, but the party's next room is ${raw.next}`);
    if (b.code && nextRaw["t:0"] !== (await sha256(b.token))) fail("one-next-room", `the next room did not keep the host's token`);
  }

  // spy-present, and nothing crashes, as time passes with no one tapping.
  const end = w.t;
  const later = game === "sounds-sus"
    ? [0, 5100, 12000, 26000, 40000, 60000, 100000, 200000, 320000, 500000]
    : [6000, 60000, 400000];
  for (const off of later) {
    w.t = end + off;
    const o = await get(plain, code);
    if (o.status !== 200) { fail("no-crash", `reading the room ${at(w.t)} later was answered ${o.status} ${o.body.error}`); continue; }
    const r = o.body.room;
    if (game !== "sounds-sus" || r.start == null || w.t < r.start + R.TITLE_MS) continue;
    const spy = Number(raw.spy);
    if (r.sus.phase !== "over" && !r.sus.alive.includes(spy)) {
      const p = r.players.find((x) => x.seat === spy);
      fail("spy-present", `at ${at(w.t)} the game is in "${r.sus.phase}" with players ${JSON.stringify(r.sus.alive)}, but the spy is seat ${spy}${p?.kickedAt ? `, removed at ${at(p.kickedAt)}` : ""}; nobody left can be the spy and the game does not end`);
    }
  }
  w.t = end;
}

/* ---------- running it all ---------- */

function describe(cmd, code) {
  const [name, key, ...rest] = cmd;
  const where = key === `party:${code}` ? "" : ` (${key})`;
  if (name === "HGETALL" || name === "GET") return `reads the room${where}`;
  const cut = (v) => (String(v).length > 70 ? `${String(v).slice(0, 67)}...` : String(v));
  if (name === "HSET") return `HSET ${rest.filter((_, i) => i % 2 === 0).join(", ")}${where}`;
  return `${name} ${rest.map(cut).join(" ")}${where}`;
}

function story(sit, racers, run, id) {
  const letter = (i) => String.fromCharCode(65 + i);
  const lines = [`    ${sit.game}, ${sit.name}. ${racers.length > 1 ? "Two requests in flight at once" : "One request"}:`];
  racers.forEach((a, i) => lines.push(`      ${letter(i)} = ${a.label}`));
  run.trace.forEach((s, n) => lines.push(`      ${String(n + 1).padStart(2)}. ${letter(s.i)} ${describe(s.cmd, sit.ctx.code)}`));
  run.results.forEach((r, i) => lines.push(`      ${letter(i)} is answered ${r.status}${r.body.error ? ` "${r.body.error}"` : ""}`));
  lines.push(`    Broken: ${run.fails.get(id)}`);
  return lines.join("\n");
}

async function checkSituation(sit) {
  const actions = menu(sit.ctx);
  const out = { runs: 0, races: 0, ok: {}, findings: {} };
  const record = (racers, alone) => (run) => {
    out.runs++;
    run.results.forEach((r, i) => { if (r.status === 200) out.ok[racers[i].kind] = (out.ok[racers[i].kind] || 0) + 1; });
    for (const id of run.fails.keys()) {
      // A break one request causes by itself is reported once, as that request's.
      if (racers.some((a) => alone.get(a)?.has(id))) continue;
      const kinds = [...new Set(racers.map((a) => a.kind))].sort().join(" + ");
      const sig = `${id} | ${sit.game} | ${kinds}`;
      // The clearest story: two different phones, in the fewest steps.
      const steps = run.trace.length + (racers.length > 1 && racers[0].body.seat === racers[1].body.seat ? 100 : 0);
      const f = (out.findings[sig] ||= { id, situations: [], steps: Infinity });
      if (steps < f.steps) Object.assign(f, { story: story(sit, racers, run, id), steps });
      if (!f.situations.includes(sit.name)) f.situations.push(sit.name);
    }
  };

  const alone = new Map();
  for (const a of actions) {
    const broke = new Set();
    alone.set(a, new Set());
    out.races++;
    await explore(sit, [a], (run) => { record([a], alone)(run); for (const id of run.fails.keys()) broke.add(id); });
    alone.set(a, broke);
  }
  for (let i = 0; i < actions.length; i++) {
    for (let j = i; j < actions.length; j++) {
      let second = actions[j];
      if (i === j) { // a double tap; or, for join, a second new phone
        second = { ...second, label: `${second.label} (again)` };
        if (second.kind === "join" && second.body.name === "Zed") second = { ...second, label: 'join as "Yan" from another new phone', body: { ...second.body, name: "Yan" } };
        alone.set(second, alone.get(actions[i]));
      }
      out.races++;
      await explore(sit, [actions[i], second], record([actions[i], second], alone));
    }
  }
  return out;
}

const args = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const only = opt("--only");
const shard = opt("--shard");

async function work(index, of) {
  const todo = (await plan()).filter((s) => !only || `${s.game}, ${s.name}`.includes(only));
  const out = { situations: 0, runs: 0, races: 0, ok: {}, findings: {} };
  for (let n = 0; n < todo.length; n++) {
    if (n % of !== index) continue;
    const r = await checkSituation(todo[n]);
    out.situations++;
    out.runs += r.runs;
    out.races += r.races;
    for (const [k, v] of Object.entries(r.ok)) out.ok[k] = (out.ok[k] || 0) + v;
    for (const [sig, f] of Object.entries(r.findings)) {
      const have = out.findings[sig];
      if (!have) out.findings[sig] = f;
      else {
        have.situations.push(...f.situations);
        if (f.steps < have.steps) Object.assign(have, { story: f.story, steps: f.steps });
      }
    }
  }
  return out;
}

if (shard) {
  const [index, of] = shard.split("/").map(Number);
  process.send(await work(index, of));
  process.exit(0);
}

const began = Date.now();
const jobs = Number(opt("--jobs")) || Math.min(8, os.cpus().length);
const parts = await Promise.all(Array.from({ length: jobs }, (_, i) => new Promise((resolve, reject) => {
  const child = fork(fileURLToPath(import.meta.url), [...args, "--shard", `${i}/${jobs}`]);
  let got = null;
  child.on("message", (m) => { got = m; });
  child.on("exit", (status) => (got ? resolve(got) : reject(new Error(`worker ${i} exited ${status} without a result`))));
})));

const total = { situations: 0, runs: 0, races: 0, ok: {}, findings: {} };
for (const p of parts) {
  total.situations += p.situations;
  total.runs += p.runs;
  total.races += p.races;
  for (const [k, v] of Object.entries(p.ok)) total.ok[k] = (total.ok[k] || 0) + v;
  for (const [sig, f] of Object.entries(p.findings)) {
    const have = total.findings[sig];
    if (!have) total.findings[sig] = f;
    else {
      have.situations.push(...f.situations);
      if (f.steps < have.steps) Object.assign(have, { story: f.story, steps: f.steps });
    }
  }
}

const known = JSON.parse(readFileSync(new URL("./known-findings.json", import.meta.url), "utf8"));
const sigs = Object.keys(total.findings).sort();
const fresh = sigs.filter((s) => !Object.hasOwn(known, s));
const gone = only ? [] : Object.keys(known).filter((s) => !total.findings[s]);
// A request type that never once succeeded was never really raced.
const ACTIONS = ["join", "ping", "start", "kick", "end", "rematch", "result", "doodle", "title", "vote", "answer", "skip",
  "card", "ready", "said", "accuse", "call", "lap", "guess"];
const hollow = only ? [] : ACTIONS.filter((k) => !total.ok[k]);

console.log(`verify-party-races: ${total.situations} situations, ${total.races} races, ${total.runs} orders tried, ${((Date.now() - began) / 1000).toFixed(1)} s\n`);
for (const [id, text] of Object.entries(INVARIANTS)) {
  const mine = sigs.filter((s) => total.findings[s].id === id);
  const state = !mine.length ? "holds " : mine.some((s) => fresh.includes(s)) ? "BROKEN" : "known ";
  console.log(`  ${state}  ${id}: ${text}`);
}
for (const sig of sigs) {
  const f = total.findings[sig];
  const isNew = fresh.includes(sig);
  console.log(`\n${isNew ? "NEW FINDING" : "known finding"}  ${sig}`);
  console.log(`    seen in: ${[...new Set(f.situations)].join(" / ")}`);
  if (isNew || args.includes("--explain")) console.log(f.story);
  else console.log(`    ${known[sig]}`);
}
if (gone.length) console.log(`\nNo longer reproduces (remove from known-findings.json once you know why):\n  ${gone.join("\n  ")}`);
if (hollow.length) console.log(`\nCOVERAGE HOLE: these requests never succeeded in any situation, so they were not really checked:\n  ${hollow.join(", ")}`);
console.log(fresh.length ? `\nFAIL: ${fresh.length} new finding(s).` : hollow.length ? "\nFAIL: coverage hole." : "\nOK: no new findings.");
process.exit(fresh.length ? 1 : hollow.length ? 2 : 0);
