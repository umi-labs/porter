/**
 * Readers for the JSON reports porter writes into reports/ (flow.json, schema-check.json, tidy.json), shaped
 * for the hub's report pages. Unknown or malformed files return null and the page offers the raw file instead.
 */

export type ReportIssue = { kind: string; severity: "error" | "warning" | "info"; message: string };

export type FlowCounts = { in: number; ok: number; skipped: number; failed: number; dropped: number };
export type FlowRow = {
  id: string;
  title: string;
  summary: string;
  kind: string;
  enabled: boolean;
  counts: FlowCounts | null;
  /** Where it ends up: destination titles, via tidy-ups when they're on. */
  to: { title: string; count: number | null }[];
};
export type Flow = {
  countedAt: string | null;
  groups: { label: string; rows: FlowRow[] }[];
  tidy: FlowRow[];
  totals: FlowCounts;
};

const SEVERITIES = new Set(["error", "warning", "info"]);

/** schema-check.json and tidy.json: a list of issues. */
export function readIssues(raw: unknown): ReportIssue[] | null {
  if (!Array.isArray(raw)) return null;
  const out: ReportIssue[] = [];
  for (const x of raw) {
    if (!x || typeof x !== "object") return null;
    const o = x as Record<string, unknown>;
    if (typeof o.message !== "string") return null;
    out.push({
      kind: typeof o.kind === "string" ? o.kind : "issue",
      severity: SEVERITIES.has(String(o.severity)) ? (o.severity as ReportIssue["severity"]) : "info",
      message: o.message,
    });
  }
  const rank = { error: 0, warning: 1, info: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

const GROUPS: [string, string][] = [
  ["doc-type", "Content types"],
  ["block-type", "Blocks"],
  ["submissions", "Form submissions"],
];

/** flow.json: sources, tidy-ups and destinations joined by edges, flattened into "this → that" rows. */
export function readFlow(raw: unknown): Flow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (!Array.isArray(o.nodes) || !Array.isArray(o.edges)) return null;
  type Node = {
    id: string;
    column: string;
    kind: string;
    title: string;
    summary: string;
    enabled: boolean;
    counts: unknown;
  };
  const nodes = new Map<string, Node>();
  for (const n of o.nodes as Record<string, unknown>[]) {
    if (!n || typeof n.id !== "string") continue;
    nodes.set(n.id, {
      id: n.id,
      column: String(n.column ?? ""),
      kind: String(n.kind ?? ""),
      title: String(n.title ?? n.id),
      summary: String(n.summary ?? ""),
      enabled: n.enabled !== false,
      counts: n.counts,
    });
  }
  const out = new Map<string, { to: string; count: number | null }[]>();
  for (const e of o.edges as Record<string, unknown>[]) {
    if (!e || typeof e.from !== "string" || typeof e.to !== "string") continue;
    const list = out.get(e.from) ?? [];
    list.push({ to: e.to, count: typeof e.count === "number" ? e.count : null });
    out.set(e.from, list);
  }
  const counts = (c: unknown): FlowCounts | null => {
    if (!c || typeof c !== "object") return null;
    const k = c as Record<string, unknown>;
    return {
      in: num(k.items_in),
      ok: num(k.ok),
      skipped: num(k.skipped),
      failed: num(k.failed),
      dropped: num(k.dropped),
    };
  };
  // Follow edges to destinations; a tidy-up in between is named on the way ("via …") only through its own row.
  const destinations = (id: string, seen = new Set<string>()): { title: string; count: number | null }[] => {
    const res: { title: string; count: number | null }[] = [];
    for (const e of out.get(id) ?? []) {
      if (seen.has(e.to)) continue;
      seen.add(e.to);
      const n = nodes.get(e.to);
      if (!n) continue;
      if (n.column === "destination") res.push({ title: n.title, count: e.count });
      else res.push(...destinations(n.id, seen));
    }
    return res;
  };
  const row = (n: Node): FlowRow => ({
    id: n.id,
    title: n.title,
    summary: n.summary,
    kind: n.kind,
    enabled: n.enabled,
    counts: counts(n.counts),
    to: destinations(n.id),
  });
  const sources = [...nodes.values()].filter((n) => n.column === "source").map(row);
  const known = new Set(GROUPS.map(([k]) => k));
  const groups = [
    ...GROUPS.map(([kind, label]) => ({ label, rows: sources.filter((r) => r.kind === kind) })),
    { label: "Other", rows: sources.filter((r) => !known.has(r.kind)) },
  ]
    .filter((g) => g.rows.length > 0)
    .map((g) => ({ ...g, rows: g.rows.sort((a, b) => (b.counts?.in ?? 0) - (a.counts?.in ?? 0)) }));
  const totals = sources.reduce<FlowCounts>(
    (t, r) => {
      const c = r.counts;
      return c
        ? {
            in: t.in + c.in,
            ok: t.ok + c.ok,
            skipped: t.skipped + c.skipped,
            failed: t.failed + c.failed,
            dropped: t.dropped + c.dropped,
          }
        : t;
    },
    { in: 0, ok: 0, skipped: 0, failed: 0, dropped: 0 },
  );
  return {
    countedAt: typeof o.counted_at === "string" ? o.counted_at : null,
    groups,
    tidy: [...nodes.values()].filter((n) => n.column === "tidy").map(row),
    totals,
  };
}

/** What each known report is, for its page header and the overview's report list. */
export const REPORT_INFO: Record<string, { title: string; about: string }> = {
  "flow.json": {
    title: "Content flow",
    about: "Every source type and block, where it lands on the new site, and how many items made it.",
  },
  "schema-check.json": {
    title: "Schema check",
    about: "Where the new site’s Payload schema doesn’t match what the migration will write.",
  },
  "tidy.json": {
    title: "Tidy-ups",
    about: "Look-alike types and blocks Porter suggests merging, and which ones are on.",
  },
  "analysis.html": {
    title: "Analysis",
    about: "What’s on the old site: content types, URLs, media, menus and forms.",
  },
  "extract.html": {
    title: "Extract",
    about: "What was fetched from the old site, and anything that couldn’t be.",
  },
  "verify.html": {
    title: "Verify",
    about: "Whether everything loaded is on the new site, and whether old URLs still work.",
  },
  "content.html": {
    title: "Content to fix",
    about: "Drafts, empty images, empty links and pages with no web address to sort out in the old CMS.",
  },
  "skipped.html": {
    title: "Skipped and won’t fix",
    about: "Everything the migration leaves out, and why.",
  },
  "schema-spec.html": {
    title: "Payload schema spec",
    about: "The collections, blocks and fields the new site needs before content can load.",
  },
};

export function reportTitle(name: string) {
  if (REPORT_INFO[name]) return REPORT_INFO[name].title;
  const base = name.replace(/\.(json|html)$/, "").replace(/[-_]+/g, " ");
  return base.charAt(0).toUpperCase() + base.slice(1);
}

/** The reports to list: porter writes the skipped list twice, and skipped.json is the machine's copy. */
export const reportNames = (names: string[]) =>
  names.filter((n) => n !== "skipped.json" || !names.includes("skipped.html"));
