/**
 * Custom analytics events (§19).
 *
 * Solo and party numbers are separated by GA4's content group, which
 * scripts/gtag.js sets once per page, so events here do not repeat it.
 */
export function track(name, params) {
  try { window.gtag("event", name, params || {}); } catch (e) { /* analytics never matters */ }
}
