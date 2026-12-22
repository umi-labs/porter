export const fmtDate = (d: Date) =>
  d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const fmtDateTime = (d: Date) =>
  `${fmtDate(d)}, ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" })} UTC`;
export const fmtNum = (n: number) => n.toLocaleString("en-GB");
/** "just now", "5m ago", "2h ago", "yesterday", "3 days ago", then the date: the projects list's push times. */
export function fmtAgo(d: Date, now: Date = new Date()) {
  const s = Math.max(0, (now.getTime() - d.getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  const days = Math.floor(s / 86400);
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

/**
 * The house style for times (all UTC, like the rest of the hub):
 * - lists and tables: `fmtAgo` as the text, `fmtDateTime` in the element's `title`;
 * - page headers and details: `fmtDateTime`;
 * - compact cells that must show the clock: `fmtShort` ("22 Dec 00:18", year added when it isn't this year).
 * Never `toISOString()` or `toLocaleString()` in UI.
 */
export function fmtShort(d: Date, now: Date = new Date()) {
  const sameYear = d.getUTCFullYear() === now.getUTCFullYear();
  const day = d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
    timeZone: "UTC",
  });
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
  return `${day} ${time}`;
}
