import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

const KINDS = ["config", "auto", "wont-fix"] as const;
const str = z.preprocess((v) => (v == null ? "" : String(v)), z.string());

/** One row of porter's reports/skipped.json: an item left out of the migration, and why. */
const row = z.object({
  item: str,
  source_id: str,
  type: str,
  title: str,
  /** config: `[[skip]]` in porter.toml; auto: porter itself (e.g. gone from the source); wont-fix: an issue resolved so. */
  kind: z.preprocess((v) => ((KINDS as readonly unknown[]).includes(v) ? v : "auto"), z.enum(KINDS)),
  reason: str,
  stage: str,
  /** Only http(s) links are kept: this is rendered as a link. */
  source_url: z.preprocess((v) => {
    if (typeof v !== "string") return null;
    try {
      return /^https?:$/.test(new URL(v).protocol) ? v : null;
    } catch {
      return null;
    }
  }, z.string().nullable()),
});
export type Skipped = z.infer<typeof row>;

/** skipped.json's rows; malformed rows are dropped rather than failing the page. Throws if it isn't a JSON array. */
export function parseSkipped(text: string): Skipped[] {
  const all = JSON.parse(text);
  if (!Array.isArray(all)) throw new Error("skipped.json is not an array");
  return all.flatMap((x) => {
    const r = row.safeParse(x);
    return r.success ? [r.data] : [];
  });
}

/** The snapshot's reports/skipped.json, or null when there is none (porter older than the skip list, or no run yet). */
export function readSkipped(dir: string): Skipped[] | null {
  let text: string;
  try {
    text = readFileSync(join(dir, "reports", "skipped.json"), "utf8");
  } catch {
    return null;
  }
  try {
    return parseSkipped(text);
  } catch {
    return null;
  }
}

/** RFC 4180 field; a leading = + - @ is prefixed with ' so a spreadsheet doesn't run it as a formula. */
const cell = (v: string | null) => {
  let s = v ?? "";
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const COLS = ["title", "type", "source_id", "source_url", "kind", "reason", "stage", "item"] as const;

/** The skipped list as CSV, for following up by hand. */
export function skippedCsv(rows: Skipped[]) {
  return `${[COLS.join(","), ...rows.map((r) => COLS.map((c) => cell(r[c])).join(","))].join("\r\n")}\r\n`;
}
