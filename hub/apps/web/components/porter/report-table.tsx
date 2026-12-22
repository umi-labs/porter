"use client";
import { ArrowDownIcon, ArrowUpIcon, ChevronsUpDownIcon } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { FilterBar, type FilterField } from "@/components/porter/filter-bar";
import { Resolution, SeverityTag } from "@/components/porter/severity";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fmtNum, fmtShort } from "@/lib/format";
import { kindLabel, stageLabel } from "@/lib/issue-kinds";
import {
  facets,
  numericCols,
  PAGE,
  SMALL,
  type Sort,
  type Table as TableData,
  viewRows,
} from "@/lib/report-table";
import { STACK_TABLE } from "@/lib/stack-table";
import { cn } from "@/lib/utils";

const WHY: Record<string, string> = { config: "Skip list", auto: "By porter", "wont-fix": "Won’t fix" };
const CODES = new Set(["Kind", "Severity", "Stage", "Resolution"]);
const MONO = new Set([
  "Source id",
  "Path",
  "Field",
  "Old URL",
  "Requests",
  "From",
  "To",
  "Document",
  "Source URL",
]);

/** The hub's words for porter's codes, used in cells and filters alike. */
function word(col: string, v: string) {
  if (col === "Stage") return stageLabel(v);
  if (col === "Kind") return WHY[v] ?? kindLabel(v);
  return CODES.has(col) ? kindLabel(v) : v;
}

function cell(col: string, v: string, num: boolean): ReactNode {
  if (!v) return <span className="text-muted-foreground">–</span>;
  if (num) return fmtNum(Number(v));
  if (col === "Severity") return <SeverityTag severity={v} />;
  if (col === "Resolution") return v.includes(":") ? v : <Resolution value={v} />;
  if ((col === "Started" || col === "Ended") && !Number.isNaN(Date.parse(v)))
    return <span title={v}>{fmtShort(new Date(v))}</span>;
  if (col === "Result")
    return (
      <span className={v === "match" || v === "ok" ? "text-ok" : "font-medium text-err"}>{word(col, v)}</span>
    );
  return word(col, v);
}

/** A table too big for the page: shows the `first` rows, and becomes the whole table once `href` has loaded. */
export function LazyReportTable({
  id,
  first,
  total,
  href,
}: {
  id: string;
  first: TableData;
  total: number;
  href: string;
}) {
  const [table, setTable] = useState<TableData | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` is the retry
  useEffect(() => {
    const stop = new AbortController();
    setFailed(false);
    fetch(href, { signal: stop.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        setTable((await r.json()) as TableData);
      })
      .catch(() => {
        if (!stop.signal.aborted) setFailed(true);
      });
    return () => stop.abort();
  }, [href, attempt]);
  if (table) return <ReportTable id={id} table={table} />;
  return (
    <ReportTable
      id={id}
      table={first}
      note={
        <p
          className="m-0 flex min-h-8 flex-wrap items-center gap-3 text-xs text-muted-foreground"
          role="status"
        >
          <span>
            <b className="font-semibold text-foreground">{fmtNum(total)}</b> rows ·{" "}
            {failed
              ? `only the first ${first.rows.length} are shown: the rest couldn’t be loaded.`
              : "loading them all…"}
          </span>
          {failed && (
            <Button variant="outline" size="sm" className="press" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </Button>
          )}
        </p>
      }
    />
  );
}

/**
 * A report table that sorts by any column and filters like the URLs page (the same filter bar, kept in the page's
 * query under `id` so a filtered view can be linked). All rows are already here, so nothing goes back to the server.
 */
export function ReportTable({
  id,
  table,
  note,
}: {
  id: string;
  table: TableData;
  /** These are only some of the rows: said here, in place of filters that would miss the others. */
  note?: ReactNode;
}) {
  const sp = useSearchParams();
  const [sort, setSort] = useState<Sort>(null);
  const [page, setPage] = useState({ n: 1, of: "" });
  const num = useMemo(() => numericCols(table), [table]);
  const fs = useMemo(() => facets(table), [table]);
  const key = (k: string | number) => `${id}.${k}`;
  const big = table.rows.length > SMALL;

  // Filter values are comma lists in the query, so each is encoded: a reason can hold a comma.
  const fields: FilterField[] = [
    ...fs.map((f) => ({
      key: key(f.col),
      label: table.cols[f.col],
      type: "enum" as const,
      options: f.values.map((v) => ({
        value: encodeURIComponent(v.value),
        label: word(table.cols[f.col], v.value),
        count: v.n,
      })),
    })),
    { key: key("q"), label: "Text", type: "text", placeholder: "in any column…" },
  ];
  const active = fields.map((f) => sp.get(f.key) ?? "").join("&");
  const rows = useMemo(() => {
    if (note) return table.rows;
    const where = new Map(
      fs.map((f) => {
        const on = new Set((sp.get(`${id}.${f.col}`) ?? "").split(",").filter(Boolean));
        return [
          f.col,
          new Set(f.values.map((v) => v.value).filter((v) => on.has(encodeURIComponent(v)))),
        ] as const;
      }),
    );
    return viewRows(table, { q: sp.get(`${id}.q`) ?? "", where, sort });
  }, [table, fs, sp, id, sort, note]);

  // A changed filter starts again at page 1.
  const pages = big ? Math.max(1, Math.ceil(rows.length / PAGE)) : 1;
  const n = page.of === active ? Math.min(page.n, pages) : 1;
  const shown = big ? rows.slice((n - 1) * PAGE, n * PAGE) : rows;
  const go = (to: number) => setPage({ n: to, of: active });

  // Long text columns share the width; short ones keep to theirs.
  const longest = useMemo(
    () => table.cols.map((_, i) => table.rows.reduce((m, r) => Math.max(m, r[i].length), 0)),
    [table],
  );
  const wide = (i: number) => !num[i] && longest[i] > 24 && !["Started", "Ended"].includes(table.cols[i]);

  return (
    <div className="flex min-w-0 flex-col">
      {note && <div className="border-t px-4 py-3">{note}</div>}
      {big && !note && (
        <div className="flex flex-col gap-3 border-t px-4 py-3">
          <FilterBar fields={fields} shallow />
          <p className="m-0 text-xs text-muted-foreground tabular-nums" aria-live="polite">
            <b className="font-semibold text-foreground">{fmtNum(rows.length)}</b>
            {rows.length !== table.rows.length && ` of ${fmtNum(table.rows.length)}`}{" "}
            {table.rows.length === 1 ? "row" : "rows"}
            {pages > 1 && ` · ${fmtNum((n - 1) * PAGE + 1)}–${fmtNum(Math.min(n * PAGE, rows.length))} shown`}
          </p>
        </div>
      )}
      {rows.length === 0 ? (
        <p className="m-0 border-t p-4 text-muted-foreground">{big ? "No rows match." : "Nothing here."}</p>
      ) : (
        <Table className={cn(STACK_TABLE, "border-t")}>
          <colgroup>
            {table.cols.map((c, i) => (
              <col
                key={c}
                style={wide(i) ? undefined : { width: `${Math.max(7, longest[i] * 0.55 + 2.5)}rem` }}
              />
            ))}
          </colgroup>
          <TableHeader>
            <TableRow>
              {table.cols.map((c, i) => {
                const on = sort?.col === i ? sort : null;
                const Icon = on ? (on.desc ? ArrowDownIcon : ArrowUpIcon) : ChevronsUpDownIcon;
                return (
                  <TableHead key={c} aria-sort={on ? (on.desc ? "descending" : "ascending") : undefined}>
                    <button
                      type="button"
                      // Numbers start biggest first; a third click puts porter's own order back.
                      disabled={!!note}
                      onClick={() =>
                        setSort(
                          !on
                            ? { col: i, desc: num[i] }
                            : on.desc === num[i]
                              ? { col: i, desc: !num[i] }
                              : null,
                        )
                      }
                      className={cn(
                        "press flex w-full min-w-0 disabled:pointer-events-none items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                        num[i] && "justify-end",
                        on && "text-foreground",
                      )}
                    >
                      <span className="truncate" title={c}>
                        {c}
                      </span>
                      <Icon className={cn("size-3 flex-none", !on && "opacity-50")} aria-hidden="true" />
                    </button>
                  </TableHead>
                );
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((r, y) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: rows are static text and can repeat
              <TableRow key={y} className="border-b-0">
                {r.map((v, i) => (
                  <TableCell
                    key={table.cols[i]}
                    data-label={table.cols[i]}
                    data-wide={wide(i) || undefined}
                    data-hide={!v || undefined}
                    className={cn(
                      "whitespace-pre-line [overflow-wrap:anywhere]",
                      num[i] &&
                        "tabular-nums sm:text-right max-sm:before:mr-1 max-sm:before:text-xs max-sm:before:text-muted-foreground max-sm:before:content-[attr(data-label)]",
                      MONO.has(table.cols[i]) && "font-mono text-xs",
                    )}
                  >
                    {cell(table.cols[i], v, num[i])}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {pages > 1 && (
        <nav aria-label="Pages" className="flex items-center justify-between gap-3 border-t px-4 py-2.5">
          <span className="text-xs text-muted-foreground tabular-nums">
            Page {fmtNum(n)} of {fmtNum(pages)}
          </span>
          <span className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              className="press"
              disabled={n === 1}
              onClick={() => go(n - 1)}
            >
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="press"
              disabled={n === pages}
              onClick={() => go(n + 1)}
            >
              Next
            </Button>
          </span>
        </nav>
      )}
    </div>
  );
}
