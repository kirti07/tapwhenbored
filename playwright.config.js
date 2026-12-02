import { defineConfig, devices } from "@playwright/test";

// Dev and preview serve identical URLs (ARCHITECTURE.md §5), so the same specs
// run against either. Default to preview, because dev mode is not sufficient
// for final verification (GAME-TESTING.md §18).
const baseURL = process.env.PW_BASE_URL || "http://localhost:4173";
const isDev = baseURL.includes("5173");
const AUDIT = "**/party/audit/**";

export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  use: {
    // Every game URL is a real document, so always navigate with the trailing
    // slash the canonical uses.
    baseURL,
    trace: "on-first-retry",
    // A cached page must never make a spec pass. tests/pwa opts back in.
    serviceWorkers: "block",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] }, testIgnore: AUDIT },
    { name: "mobile", use: { ...devices["Pixel 5"] }, testIgnore: AUDIT },
    // The Tap Party audit (`npm run audit:party`): six phones per scenario.
    // 51 scenarios of six browsers each: its own command, so `npm test` stays
    // quick. It runs only when PARTY_AUDIT is set.
    // `npm run audit:party -- --safari` runs it on WebKit, Safari's engine,
    // as an iPhone.
    ...(process.env.PARTY_AUDIT ? [
      { name: "party-audit", use: { ...devices["Pixel 5"], actionTimeout: 20_000 }, testMatch: `${AUDIT}/*.spec.js` },
      { name: "party-audit-safari", use: { ...devices["iPhone 13"], actionTimeout: 20_000 }, testMatch: `${AUDIT}/*.spec.js` },
    ] : []),
  ],
  webServer: {
    // `preview` builds first, so this always tests fresh output.
    command: isDev ? "npm run dev" : "npm run preview",
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    // The end-card specs mock the RPC, but a build with no credentials hides
    // the global-best line before any request is made, so the mock would never
    // fire and those specs could only pass on a machine that happened to have
    // a .env.local. Placeholders make isLeaderboardAvailable() true and leave
    // the mock in charge of the outcome.
    //
    // .invalid can never resolve (RFC 2606), so a spec that forgets to mock
    // fails fast instead of reaching a real leaderboard. Vite prefers real
    // process env over .env files, so these win locally too.
    env: {
      SUPABASE_URL: "https://leaderboard.test.invalid",
      SUPABASE_ANON_KEY: "playwright-anon-key",
      // Tap Party runs at 20% of real time, so a four-round party fits
      // in a test and a 1.6 s results screen can still be read under load. The
      // preview server serves the room API from memory.
      PARTY_TIME_SCALE: "0.2",
    },
  },
});
