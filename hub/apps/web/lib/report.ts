import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type HtmlReport, readHtmlReport, tablesOf } from "./report-html";
import { listReports } from "./snapshot-reader";

export const REPORT_HEADERS = {
  "Content-Security-Policy": "sandbox",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "private, no-store",
};
/** Extra headers on every response under /s/. */
export const SHARE_HEADERS = {
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex",
  "Cache-Control": "private, no-store",
};

/** Serves one report. `name` must equal a file listed in reports/; it is never joined to a path unchecked. */
export async function serveReport(dir: string, name: string, extra: Record<string, string> = {}) {
  const hit = listReports(dir).find((n) => n === name);
  if (!hit) return new Response("Not found", { status: 404, headers: extra });
  const type = hit.endsWith(".html") ? "text/html; charset=utf-8" : "application/json";
  return new Response(await readFile(join(dir, "reports", hit)), {
    headers: { ...extra, ...REPORT_HEADERS, "Content-Type": type },
  });
}

export type LoadedReport = { name: string; json?: unknown; html?: HtmlReport | null };

/** One report's contents for its page, or null when the version has no such report. Unreadable files load empty. */
export async function loadReport(dir: string, name: string): Promise<LoadedReport | null> {
  const names = listReports(dir);
  // Old links to skipped.json open the same list as skipped.html.
  const want = name === "skipped.json" && names.includes("skipped.html") ? "skipped.html" : name;
  const hit = names.find((n) => n === want);
  if (!hit) return null;
  const text = await readFile(join(dir, "reports", hit), "utf8");
  if (hit.endsWith(".html")) return { name: hit, html: readHtmlReport(text) };
  try {
    return { name: hit, json: JSON.parse(text) };
  } catch {
    return { name: hit, json: null };
  }
}

/** `?table=<n>`: one of an HTML report's tables as JSON, for a page that was sent only its first rows. */
export async function serveTable(dir: string, name: string, n: string, extra: Record<string, string> = {}) {
  const report = (await loadReport(dir, name))?.html;
  const table = report && /^\d{1,3}$/.test(n) ? tablesOf(report)[Number(n)] : undefined;
  if (!table) return new Response("Not found", { status: 404, headers: extra });
  return Response.json(table, { headers: { ...extra, ...REPORT_HEADERS } });
}

/** A browser opening a report file gets its page in the hub; `?raw` (downloads, scripts) gets the file. */
export const wantsPage = (req: Request) =>
  !new URL(req.url).searchParams.has("raw") && (req.headers.get("accept") ?? "").includes("text/html");
