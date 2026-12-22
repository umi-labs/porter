import { fmtDateTime } from "@/lib/format";
import type { LoadedReport } from "@/lib/report";
import { readFlow, readIssues } from "@/lib/report-data";
import type { Block, HtmlReport } from "@/lib/report-html";
import { chartOf, INLINE_ROWS, PAGE } from "@/lib/report-table";
import { type PageBlock, ReportBody } from "./report-body";

const when = (d: string | null) => (d ? fmtDateTime(new Date(d)) : null);

/**
 * One report rendered for people: porter's own reports are laid out here; anything else offers the raw file.
 * The layout is one client component given plain data. As server markup, Next sends a report this size in pieces,
 * and React fails to hydrate (error 418) when the page starts before the last piece is in.
 */
export function ReportView({ report, rawHref }: { report: LoadedReport; rawHref: string }) {
  const { name, json, html } = report;
  const flow = name === "flow.json" ? readFlow(json) : null;
  return (
    <ReportBody
      name={name}
      rawHref={rawHref}
      html={html ? forPage(html, rawHref) : null}
      flow={flow}
      issues={!flow && name.endsWith(".json") ? readIssues(json) : null}
      when={when(html?.ranAt ?? flow?.countedAt ?? null)}
    />
  );
}

/** The report with each table's chart worked out, and big tables cut to their first page. */
function forPage(r: HtmlReport, rawHref: string) {
  let n = -1;
  const block = (b: Block): PageBlock => {
    if (b.t !== "table") return b;
    n += 1;
    const total = b.table.rows.length;
    const big = total > INLINE_ROWS;
    return {
      t: "table",
      chart: chartOf(b.table),
      total,
      table: big ? { cols: b.table.cols, rows: b.table.rows.slice(0, PAGE) } : b.table,
      more: big ? `${rawHref}&table=${n}` : null,
    };
  };
  return { ...r, sections: r.sections.map((s) => ({ title: s.title, blocks: s.blocks.map(block) })) };
}
