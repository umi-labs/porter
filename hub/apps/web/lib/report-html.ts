import { parseDocument } from "htmlparser2";
import { type Counts, countsOf, dropBlank, STATUS_COLS, type Table } from "./report-table";

/**
 * Reads porter's own HTML reports (crates/porter-engine/src/report: headings, stat boxes, tables, <details>) into
 * plain data for the hub to lay out. Only text is taken: no markup, attribute or link from the file reaches the
 * page, so an uploaded report can't inject anything. Returns null for HTML that isn't one of porter's reports.
 */
export type TreeNode = { label: string; count: string | null; children: TreeNode[] };
type Figure = { label: string; value: string };
export type Block =
  | { t: "stats"; items: Figure[] }
  | { t: "text"; text: string }
  | { t: "list"; items: string[] }
  | { t: "table"; table: Table }
  | { t: "tree"; nodes: TreeNode[] };
export type ReportSection = { title: string; blocks: Block[] };
export type HtmlReport = {
  title: string;
  /** Header line under the title, when it isn't porter's "Project … · run … · porter …". */
  intro: string | null;
  /** When the run it describes finished. */
  ranAt: string | null;
  stats: Figure[];
  sections: ReportSection[];
  /** Sections with nothing in them ("None."), named in one line instead of a card each. */
  empty: string[];
};

type Node = ReturnType<typeof parseDocument>["children"][number];
type El = Extract<Node, { attribs: unknown }>;
const isEl = (n: Node): n is El => "attribs" in n;
const els = (n: { children: Node[] }) => n.children.filter(isEl);
const has = (n: El, cls: string) => (n.attribs.class ?? "").split(/\s+/).includes(cls);
const SKIP = new Set(["script", "style", "template", "head"]);

/** Text of a node; <br> and list items become line breaks. */
function text(n: Node): string {
  if (n.type === "text") return n.data;
  if (!isEl(n) || SKIP.has(n.name)) return "";
  if (n.name === "br") return "\n";
  return n.children.map(text).join("") + (n.name === "li" ? "\n" : "");
}
const clean = (n: Node) => text(n).trim();

function find(n: { children: Node[] }, name: string): El[] {
  return els(n).flatMap((c) => (c.name === name ? [c] : find(c, name)));
}

function readTable(n: El): Table {
  const [head] = find(n, "thead");
  const cols = head ? find(head, "th").map(clean) : [];
  const rows = find(n, "tbody").flatMap((b) =>
    find(b, "tr").map((tr) => {
      const cells = els(tr).filter((c) => c.name === "td" || c.name === "th");
      const row = cells.map(clean);
      while (row.length < cols.length) row.push(""); // a colspan ("in progress")
      return row.slice(0, cols.length);
    }),
  );
  return dropBlank(splitCounts({ cols, rows }));
}

/** Porter writes status counts as one cell ("12 done, 1 failed"); a column each can be sorted and charted. */
function splitCounts(t: Table): Table {
  const at = t.cols.findIndex((_, i) => t.rows.length > 0 && t.rows.every((r) => countsOf(r[i])));
  if (at < 0) return t;
  const parsed = t.rows.map((r) => countsOf(r[at]) as Counts);
  const used = STATUS_COLS.filter((s) => parsed.some((c) => c[s.key]));
  return {
    cols: [...t.cols.slice(0, at), ...used.map((s) => s.label), ...t.cols.slice(at + 1)],
    rows: t.rows.map((r, i) => [
      ...r.slice(0, at),
      ...used.map((s) => String(parsed[i][s.key] ?? 0)),
      ...r.slice(at + 1),
    ]),
  };
}

const readStats = (n: El) =>
  els(n).flatMap((s) => {
    const [value, label] = els(s).map(clean);
    return value != null && label != null ? [{ value, label }] : [];
  });

/** <summary>: its text without the count badge, and the badge. */
function summary(d: El) {
  const s = els(d).find((c) => c.name === "summary");
  if (!s) return { label: "", count: null };
  const badge = els(s).find((c) => has(c, "badge"));
  return {
    label: s.children
      .filter((c) => c !== badge)
      .map(text)
      .join("")
      .trim(),
    count: badge ? clean(badge) : null,
  };
}

function readTree(n: { children: Node[] }): TreeNode[] {
  return els(n).flatMap((c) => {
    if (c.name === "details") return [{ ...summary(c), children: readTree(c) }];
    if (c.name === "ul") return find(c, "li").map((li) => ({ label: clean(li), count: null, children: [] }));
    return [];
  });
}

/** The Issues section's one-<details>-per-kind, as a single table with the kind as a column. */
function mergeKinds(kinds: El[]): Table | null {
  const parts = kinds.map((d) => ({ kind: summary(d).label, table: find(d, "table").map(readTable)[0] }));
  const cols = parts[0]?.table?.cols;
  if (!cols || parts.some((p) => p.table?.cols.join() !== cols.join())) return null;
  return {
    cols: ["Kind", ...cols],
    rows: parts.flatMap((p) => (p.table?.rows ?? []).map((r) => [p.kind, ...r])),
  };
}

function readBlock(n: El): Block[] {
  if (has(n, "stats")) return [{ t: "stats", items: readStats(n) }];
  if (has(n, "tree")) return [{ t: "tree", nodes: readTree(n) }];
  if (n.name === "table") return [{ t: "table", table: readTable(n) }];
  if (n.name === "ul") return [{ t: "list", items: find(n, "li").map(clean) }];
  if (n.name === "p") {
    const s = clean(n);
    return s ? [{ t: "text", text: s }] : [];
  }
  return els(n).flatMap(readBlock); // div.scroll, details
}

/** Every table in a report, in page order: how the page and `?table=` name one. */
export const tablesOf = (r: HtmlReport) =>
  r.sections.flatMap((s) => s.blocks.flatMap((b) => (b.t === "table" ? [b.table] : [])));

const NOTHING = /^(none|no [^.]*|not recorded|nothing [^.]*)\.$/i;

export function readHtmlReport(source: string): HtmlReport | null {
  const [main] = find(parseDocument(source), "main");
  if (!main) return null;
  const top = els(main);
  const header = top.find((n) => n.name === "header");
  const title = header && find(header, "h1").map(clean)[0];
  if (!header || !title) return null;
  const meta = find(header, "p").map(clean)[0] ?? "";
  const ran = /· run (\S+) · porter /.exec(meta);

  const out: HtmlReport = {
    title,
    intro: meta && !/^Project .* · porter \S+$/.test(meta) ? meta : null,
    ranAt: ran && !Number.isNaN(Date.parse(ran[1])) ? ran[1] : null,
    stats: [],
    sections: [],
    empty: [],
  };
  let nodes: El[] = [];
  let h2 = "";
  let name = "";
  const flush = () => {
    const kinds = nodes.filter((n) => n.name === "details");
    const merged = name === "Issues" && kinds.length > 0 ? mergeKinds(kinds) : null;
    const blocks: Block[] = merged ? [{ t: "table", table: merged }] : nodes.flatMap(readBlock);
    nodes = [];
    if (!name) {
      for (const b of blocks) if (b.t === "stats") out.stats.push(...b.items);
      const rest = blocks.filter((b) => b.t !== "stats");
      if (rest.length) out.sections.push({ title: "Summary", blocks: rest });
    } else if (blocks.every((b) => b.t === "text" && NOTHING.test(b.text))) out.empty.push(name);
    else out.sections.push({ title: name, blocks });
  };
  for (const n of top) {
    if (n === header) continue;
    if (n.name === "h2") {
      flush();
      h2 = name = clean(n);
    } else if (n.name === "h3") {
      if (nodes.length) flush(); // else a bare h2 that only introduces its h3s
      name = `${h2}: ${clean(n)}`;
    } else nodes.push(n);
  }
  flush();
  return out;
}
