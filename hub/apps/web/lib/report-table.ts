// No server imports: the report table and charts (client components) use these too.

/** A report table as plain text cells. */
export type Table = { cols: string[]; rows: string[][] };

/** Item statuses in the order they are stacked and listed; greys sit between green and amber so they stay apart. */
export const STATUS_COLS = [
  { key: "done", label: "Done" },
  { key: "unprocessed", label: "Not processed" },
  { key: "skipped", label: "Skipped" },
  { key: "partial", label: "Partial" },
  { key: "failed", label: "Failed" },
] as const;
export type Counts = Partial<Record<(typeof STATUS_COLS)[number]["key"], number>>;

/** "12 done, 1 failed" as numbers, or null when the cell is anything else. */
export function countsOf(cell: string | undefined): Counts | null {
  if (!cell) return null;
  const out: Counts = {};
  for (const part of cell.split(", ")) {
    const m = /^(\d+) (done|unprocessed|skipped|partial|failed)$/.exec(part);
    if (!m) return null;
    out[m[2] as keyof Counts] = Number(m[1]);
  }
  return out;
}

const NUM = /^\d+$/;
/** Columns holding only whole numbers (blanks allowed): right-aligned and sorted by value. */
export const numericCols = (t: Table) =>
  t.cols.map((_, i) => t.rows.some((r) => r[i] !== "") && t.rows.every((r) => r[i] === "" || NUM.test(r[i])));

/** Without the columns that are blank in every row. */
export function dropBlank(t: Table): Table {
  const keep = t.cols.map((_, i) => t.rows.some((r) => r[i] !== ""));
  const f = (r: string[]) => r.filter((_, i) => keep[i]);
  return t.rows.length === 0 ? t : { cols: f(t.cols), rows: t.rows.map(f) };
}

/** Rows per page of a report table. */
export const PAGE = 50;
/**
 * Bigger tables are sent with their first page only, and the browser fetches the rest: megabytes of rows inside
 * the page made React start on it before it had all arrived (hydration errors), as well as being slow.
 */
export const INLINE_ROWS = 1000;

/** Tables this short are read at a glance: no filters or paging. */
export const SMALL = 8;

/** Columns worth a filter: a few values that repeat. Values with their counts, most common first. */
export function facets(t: Table): { col: number; values: { value: string; n: number }[] }[] {
  if (t.rows.length <= SMALL) return [];
  const num = numericCols(t);
  return t.cols.flatMap((_, col) => {
    if (num[col]) return [];
    const by = new Map<string, number>();
    for (const r of t.rows) {
      if (r[col]) by.set(r[col], (by.get(r[col]) ?? 0) + 1);
      if (by.size > 24) return [];
    }
    if (by.size < 2 || by.size > t.rows.length / 2) return [];
    return [
      {
        col,
        values: [...by]
          .map(([value, n]) => ({ value, n }))
          .sort((a, b) => b.n - a.n || a.value.localeCompare(b.value)),
      },
    ];
  });
}

export type Sort = { col: number; desc: boolean } | null;

/** Rows containing `q` in any cell and matching every column filter, then sorted (stable; blanks always last). */
export function viewRows(t: Table, o: { q?: string; where?: Map<number, Set<string>>; sort?: Sort }) {
  const q = o.q?.trim().toLowerCase();
  let rows = t.rows.filter(
    (r) =>
      (!q || r.some((c) => c.toLowerCase().includes(q))) &&
      [...(o.where ?? [])].every(([col, set]) => set.size === 0 || set.has(r[col])),
  );
  const s = o.sort;
  if (s) {
    const num = numericCols(t)[s.col];
    const cmp = new Intl.Collator("en", { numeric: true }).compare;
    rows = [...rows].sort((a, b) => {
      const [x, y] = [a[s.col], b[s.col]];
      if (!x || !y) return Number(!x) - Number(!y);
      const d = num ? Number(x) - Number(y) : cmp(x, y);
      return s.desc ? -d : d;
    });
  }
  return rows;
}

export type Tone = "ok" | "muted" | "faint" | "warn" | "err" | "main";
export type ChartData = {
  kind: "bars" | "columns";
  title: string;
  series: { key: string; label: string; tone: Tone }[];
  /** `values` line up with `series`. */
  rows: { label: string; values: number[] }[];
  /** Rows left out of the chart (the table has them all). */
  more: number;
};

const STATUS_TONE: Record<string, Tone> = {
  Done: "ok",
  Moved: "ok",
  "Not processed": "faint",
  Skipped: "muted",
  Partial: "warn",
  Dropped: "warn",
  Failed: "err",
};
/** Bars per chart at most, biggest first. */
const MAX_BARS = 12;

/** A chart from labelled rows: series with no values are dropped, and fewer than two bars is no chart at all. */
export function chart(
  title: string,
  series: { label: string; tone?: Tone }[],
  rows: { label: string; values: number[] }[],
  kind: ChartData["kind"] = "bars",
): ChartData | null {
  const used = series.map((_, i) => rows.some((r) => r.values[i] > 0));
  const total = (r: { values: number[] }) => r.values.reduce((a, b) => a + b, 0);
  let kept = rows
    .map((r) => ({ label: r.label, values: r.values.filter((_, i) => used[i]) }))
    .filter((r) => total(r) > 0);
  if (kind === "bars") kept.sort((a, b) => total(b) - total(a));
  const all = kept.length;
  if (all < 2) return null;
  // One status across the board is just a count: the plain colour, unless it says something went wrong.
  const only = series.filter((_, i) => used[i]);
  const plain = only.length === 1 && !["warn", "err"].includes(STATUS_TONE[only[0].label] ?? "");
  kept = kind === "bars" ? kept.slice(0, MAX_BARS) : kept.slice(-MAX_BARS * 2);
  return {
    kind,
    title,
    series: series
      .filter((_, i) => used[i])
      .map((s, i) => ({
        key: `s${i}`,
        label: s.label,
        tone: s.tone ?? (plain ? "main" : (STATUS_TONE[s.label] ?? "main")),
      })),
    rows: kept,
    more: all - kept.length,
  };
}

/** The chart a report table deserves, from the columns porter writes; null when a table says it better. */
export function chartOf(t: Table): ChartData | null {
  const at = (name: string) => t.cols.indexOf(name);
  const pick = (r: string[], cols: number[]) => cols.map((c) => Number(r[c]) || 0);

  // Run history: one column per run, oldest first.
  if (at("Started") >= 0 && at("Done") >= 0) {
    const s = STATUS_COLS.filter((c) => at(c.label) >= 0);
    const cols = s.map((c) => at(c.label));
    return chart(
      "Items per run",
      s,
      t.rows.map((r) => ({ label: r[at("Started")], values: pick(r, cols) })).reverse(),
      "columns",
    );
  }
  // Issues: how many of each kind, by severity.
  if (at("Kind") >= 0 && at("Severity") >= 0)
    return severityChart(t.rows.map((r) => [r[at("Kind")], r[at("Severity")]]));
  // Verify's counts: loaded against what's in the destination.
  const [loaded, there] = [at("Loaded"), at("Migrated docs in destination")];
  if (loaded >= 0 && there >= 0) {
    const off = t.rows.filter((r) => r[loaded] !== r[there]);
    // Every pair equal: two identical bars say nothing the Result column doesn't.
    if (off.length === 0)
      return chart(
        "Documents loaded",
        [{ label: "Loaded" }],
        t.rows.map((r) => ({ label: r[0], values: pick(r, [loaded]) })),
      );
    return chart(
      "Missing from the destination",
      [{ label: "Missing", tone: "err" }],
      off.map((r) => ({ label: r[0], values: [Math.max(0, Number(r[loaded]) - Number(r[there]))] })),
    );
  }
  // Skipped, by reason.
  if (at("Reason") >= 0 && at("Items") >= 0)
    return chart(
      "Items by reason",
      [{ label: "Items" }],
      t.rows.map((r) => ({ label: r[at("Reason")], values: pick(r, [at("Items")]) })),
    );
  // Anything counted by status.
  const s = STATUS_COLS.filter((c) => at(c.label) >= 0);
  if (s.length === 0) return null;
  const cols = s.map((c) => at(c.label));
  return chart(
    `Items by ${t.cols[0].toLowerCase()}`,
    s,
    t.rows.map((r) => ({ label: r[0], values: pick(r, cols) })),
  );
}

/** Issue counts per kind, stacked by severity, from [kind, severity] pairs. */
export function severityChart(pairs: string[][]) {
  const sev = ["info", "warning", "error"];
  const by = new Map<string, number[]>();
  for (const [kind, s] of pairs) {
    const v = by.get(kind) ?? [0, 0, 0];
    v[Math.max(0, sev.indexOf(s))]++;
    by.set(kind, v);
  }
  return chart(
    "Issues by kind",
    [
      { label: "Info", tone: "muted" },
      { label: "Warnings", tone: "warn" },
      { label: "Errors", tone: "err" },
    ],
    [...by].map(([label, values]) => ({ label, values })),
  );
}
