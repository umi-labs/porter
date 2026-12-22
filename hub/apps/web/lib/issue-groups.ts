import { template } from "./run-log";
import { type IssueFilter, withDb } from "./snapshot-reader";

export type IssueInstance = {
  id: string;
  /** The item's id in the source (what `[[skip]]` names); null when the issue has no item. */
  sourceId: string | null;
  message: string;
  itemTitle: string | null;
  stage: string;
  resolution: string;
};
export type TriageGroup = {
  key: string;
  kind: string;
  severity: string;
  /** The message with what varies per item replaced by "…" (same rule as the run page's digest). */
  template: string;
  count: number;
  /** Stages it was opened in, pipeline order. */
  stages: string[];
  /** The first few rows, to show under the group. */
  instances: IssueInstance[];
};

const SHOWN = 8;

/**
 * The run page's template, coarser: also folds what names one document or field (the type before a quoted title,
 * a leading dotted field path, URL paths), so "hotelBreak "A" has unpublished changes" and "review "B" has …" are one row.
 */
export const triageTemplate = (message: string) =>
  template({
    message: message
      .replace(/\b[A-Za-z][\w-]*\s+(?="[^"]*")/g, "")
      .replace(/(?<![\w/])\/[^\s:;,]*/g, "…")
      .replace(/^[A-Za-z][\w-]*(?:\.[\w-]+)+(?=[\s:])/, "…"),
  });
const ORDER = ["analyse", "extract", "normalise", "schema", "load", "verify"];
const rank = (s: string) => (s === "error" ? 0 : s === "warning" ? 1 : 2);

/** Groups issue rows by (severity, kind, message template): errors first, then the biggest groups. */
export function groupIssues(rows: (IssueInstance & { kind: string; severity: string })[]): TriageGroup[] {
  const groups = new Map<string, TriageGroup & { stageSet: Set<string> }>();
  for (const r of rows) {
    const tpl = triageTemplate(r.message);
    const key = `${r.severity}\u0000${r.kind}\u0000${tpl}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        key,
        kind: r.kind,
        severity: r.severity,
        template: tpl,
        count: 0,
        stages: [],
        instances: [],
        stageSet: new Set(),
      };
      groups.set(key, g);
    }
    g.count++;
    g.stageSet.add(r.stage);
    if (g.instances.length < SHOWN)
      g.instances.push({
        id: r.id,
        sourceId: r.sourceId,
        message: r.message,
        itemTitle: r.itemTitle,
        stage: r.stage,
        resolution: r.resolution,
      });
  }
  return [...groups.values()]
    .map(({ stageSet, ...g }) => ({
      ...g,
      stages: [...stageSet].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)),
    }))
    .sort((a, b) => rank(a.severity) - rank(b.severity) || b.count - a.count || a.kind.localeCompare(b.kind));
}

/** Every issue under the filters (staff only: messages), grouped for triage. null for an older snapshot. */
export function issueGroups(dir: string, f: IssueFilter = {}) {
  return withDb(dir, (q) => {
    const w = ["i.deleted_at IS NULL"];
    const a: string[] = [];
    if (f.status !== "all") w.push("i.resolution = 'open'");
    for (const col of ["kind", "severity", "stage"] as const) {
      const vs = f[col];
      if (!vs?.length) continue;
      w.push(`i.${col} IN (${vs.map(() => "?").join(",")})`);
      a.push(...vs);
    }
    if (f.q) {
      w.push("i.message LIKE ? ESCAPE '\\'");
      a.push(`%${f.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    }
    const rows = q(
      `SELECT i.id, i.kind, i.severity, i.message, i.stage, i.resolution,
         (SELECT t.source_id FROM items t WHERE t.id = i.item_id) AS source_id,
         (SELECT coalesce(json_extract(t.data, '$.title'), json_extract(t.data, '$.filename'))
            FROM items t WHERE t.id = i.item_id) AS item_title
       FROM issues i WHERE ${w.join(" AND ")} ORDER BY i.id`,
      ...a,
    ).map((r) => ({
      id: String(r.id),
      sourceId: r.source_id == null ? null : String(r.source_id),
      kind: String(r.kind),
      severity: String(r.severity),
      message: String(r.message),
      stage: String(r.stage),
      resolution: String(r.resolution),
      itemTitle: r.item_title == null ? null : String(r.item_title),
    }));
    return { total: rows.length, groups: groupIssues(rows) };
  });
}
