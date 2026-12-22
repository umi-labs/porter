"use client";
import { DownloadIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { fmtNum } from "@/lib/format";
import type { Flow, FlowRow, ReportIssue } from "@/lib/report-data";
import type { Block, HtmlReport } from "@/lib/report-html";
import { type ChartData, chart, dropBlank, severityChart, type Table } from "@/lib/report-table";
import { ReportChart } from "./report-chart";
import { LazyReportTable, ReportTable } from "./report-table";
import { ReportTree } from "./report-tree";
import { Section } from "./section";

export type PageBlock =
  | Exclude<Block, { t: "table" }>
  /** `more`: where the rest of a big table's rows come from; `total` counts them all. */
  | { t: "table"; table: Table; chart: ChartData | null; total: number; more: string | null };
type PageReport = Omit<HtmlReport, "sections"> & { sections: { title: string; blocks: PageBlock[] }[] };

export function ReportBody({
  name,
  rawHref,
  html,
  flow,
  issues,
  when,
}: {
  name: string;
  rawHref: string;
  html: PageReport | null;
  flow: Flow | null;
  issues: ReportIssue[] | null;
  /** When it ran or was counted, already formatted: a browser and the server can write dates differently. */
  when: string | null;
}) {
  const download = (
    <Button
      variant="outline"
      size="sm"
      className="press"
      nativeButton={false}
      render={<a href={rawHref} download={name} />}
    >
      <DownloadIcon data-icon="inline-start" />
      Download {name}
    </Button>
  );
  if (html) return <HtmlReportView report={html} when={when} download={download} />;
  if (flow) return <FlowReport flow={flow} when={when} download={download} />;
  if (issues) return <IssueReport issues={issues} download={download} empty={emptyText(name)} />;
  return (
    <div className="flex flex-col items-start gap-3 rounded-xl border bg-card p-6">
      <p className="m-0 text-sm text-muted-foreground">
        The hub can’t lay this report out yet. Download it to read it.
      </p>
      {download}
    </div>
  );
}

const BAD = /failed|failures|open issues/i;

/** A report porter wrote as HTML: its figures, then a card per section with a chart where one helps. */
function HtmlReportView({
  report: r,
  when,
  download,
}: {
  report: PageReport;
  when: string | null;
  download: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-6">
      {r.intro && <p className="m-0 max-w-prose text-muted-foreground">{r.intro}</p>}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b pb-6">
        {r.stats.length > 0 && (
          <dl className="m-0 flex flex-wrap gap-x-10 gap-y-4">
            {r.stats.map((s) => {
              const n = /^\d+$/.test(s.value) ? Number(s.value) : s.value;
              return (
                <Stat key={s.label} label={s.label} value={n} tone={BAD.test(s.label) ? "err" : undefined} />
              );
            })}
          </dl>
        )}
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          {when && <span>Ran {when}</span>}
          {download}
        </div>
      </div>
      {r.sections.map((s, i) => {
        const id = `t${i}`;
        const data = s.blocks.some((b) => b.t === "table");
        const count = s.blocks.length === 1 && s.blocks[0].t === "table" ? s.blocks[0].total : null;
        return (
          <Section
            key={s.title}
            flush={data}
            title={
              <>
                {s.title}
                {count != null && (
                  <span className="ml-2 font-normal text-muted-foreground tabular-nums">{fmtNum(count)}</span>
                )}
              </>
            }
          >
            {s.blocks.map((b, j) => (
              <BlockView
                // biome-ignore lint/suspicious/noArrayIndexKey: a static list read once from a file
                key={j}
                id={j ? `${id}-${j}` : id}
                block={b}
                inset={data}
              />
            ))}
          </Section>
        );
      })}
      {r.empty.length > 0 && (
        <p className="m-0 text-muted-foreground">Nothing to show for {r.empty.join(", ")}.</p>
      )}
    </div>
  );
}

function BlockView({ id, block: b, inset }: { id: string; block: PageBlock; inset: boolean }) {
  const pad = inset ? "px-4 pb-3" : "";
  if (b.t === "table") {
    return (
      <>
        {b.chart && <ReportChart data={b.chart} />}
        {b.more ? (
          <LazyReportTable id={id} first={b.table} total={b.total} href={b.more} />
        ) : (
          <ReportTable id={id} table={b.table} />
        )}
      </>
    );
  }
  if (b.t === "tree") return <ReportTree nodes={b.nodes} />;
  if (b.t === "list")
    return (
      <ul className={`m-0 list-disc pl-5 ${pad}`}>
        {b.items.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
    );
  if (b.t === "text")
    return <p className={`m-0 max-w-prose text-pretty text-muted-foreground ${pad}`}>{b.text}</p>;
  return (
    <dl className={`m-0 flex flex-wrap gap-x-10 gap-y-4 ${pad}`}>
      {b.items.map((x) => (
        <Stat key={x.label} label={x.label} value={x.value} />
      ))}
    </dl>
  );
}

const emptyText = (name: string) =>
  name === "tidy.json"
    ? "No tidy-ups to suggest: no look-alike types or blocks were found."
    : "Nothing to report: the schema matches what the migration will write.";

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number | string;
  tone?: "err" | "warn" | "muted";
}) {
  const color =
    tone === "err" && Number(value) > 0
      ? "text-err"
      : tone === "warn" && Number(value) > 0
        ? "text-warn"
        : value === 0 && tone
          ? "text-muted-foreground"
          : "text-foreground";
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={`m-0 text-lg font-semibold tabular-nums ${color}`}>
        {typeof value === "number" ? fmtNum(value) : value}
      </dd>
    </div>
  );
}

function FlowReport({ flow, when, download }: { flow: Flow; when: string | null; download: ReactNode }) {
  const t = flow.totals;
  const counted = flow.groups.some((g) => g.rows.some((r) => r.counts));
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b pb-6">
        {counted ? (
          <dl className="m-0 flex flex-wrap gap-x-10 gap-y-4">
            <Stat label="Items in" value={t.in} />
            <Stat label="Moved" value={t.ok} />
            <Stat label="Skipped" value={t.skipped} tone="muted" />
            <Stat label="Dropped" value={t.dropped} tone="warn" />
            <Stat label="Failed" value={t.failed} tone="err" />
          </dl>
        ) : (
          <p className="m-0 text-muted-foreground">
            Nothing counted yet: the numbers appear after the first load.
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          {when && <span>Counted {when}</span>}
          {download}
        </div>
      </div>
      {flow.groups.map((g, i) => {
        const c = chart(
          "Items by source",
          ["Moved", "Skipped", "Dropped", "Failed"].map((label) => ({ label })),
          g.rows.map((r) => ({
            label: r.title,
            values: r.counts
              ? [r.counts.ok, r.counts.skipped, r.counts.dropped, r.counts.failed]
              : [0, 0, 0, 0],
          })),
        );
        return (
          <Section
            key={g.label}
            flush
            title={
              <>
                {g.label}
                <span className="ml-2 font-normal text-muted-foreground tabular-nums">
                  {fmtNum(g.rows.length)}
                </span>
              </>
            }
          >
            {c && <ReportChart data={c} />}
            <ReportTable id={`t${i}`} table={flowTable(g.rows)} />
          </Section>
        );
      })}
      {flow.tidy.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="flow-tidy">
          <h2 id="flow-tidy" className="m-0 text-base font-semibold">
            Tidy-ups{" "}
            <span className="font-normal text-muted-foreground tabular-nums">{flow.tidy.length}</span>
          </h2>
          <ul className="m-0 flex list-none flex-col divide-y rounded-xl border bg-card p-0">
            {flow.tidy.map((r) => (
              <li
                key={r.id}
                className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 px-4 py-3"
              >
                <span className="min-w-0 flex-[1_1_28rem]">
                  <span className="font-medium">{r.title}</span>
                  <span className="block text-xs text-muted-foreground">{r.summary}</span>
                </span>
                <span className={r.enabled ? "font-medium text-foreground" : "text-muted-foreground"}>
                  {r.enabled ? "On" : "Off"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function flowTable(rows: FlowRow[]) {
  const n = (v: number | undefined) => (v == null ? "" : String(v));
  return dropBlank({
    cols: ["Source", "Goes to", "In", "Moved", "Skipped", "Dropped", "Failed"],
    rows: rows.map((r) => [
      r.enabled ? r.title : `${r.title} (off)`,
      r.to.map((d) => d.title).join("\n") || "Nowhere: not mapped",
      ...[r.counts?.in, r.counts?.ok, r.counts?.skipped, r.counts?.dropped, r.counts?.failed].map(n),
    ]),
  });
}

function IssueReport({
  issues,
  download,
  empty,
}: {
  issues: ReportIssue[];
  download: ReactNode;
  empty: string;
}) {
  const c = severityChart(issues.map((i) => [i.kind, i.severity]));
  const by = (s: ReportIssue["severity"]) => issues.filter((i) => i.severity === s).length;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b pb-6">
        <dl className="m-0 flex flex-wrap gap-x-10 gap-y-4">
          <Stat label="Errors" value={by("error")} tone="err" />
          <Stat label="Warnings" value={by("warning")} tone="warn" />
          <Stat label="Info" value={by("info")} tone="muted" />
        </dl>
        {download}
      </div>
      {issues.length === 0 ? (
        <p className="m-0 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <Section flush title="Issues">
          {c && <ReportChart data={c} />}
          <ReportTable
            id="t0"
            table={{
              cols: ["Severity", "Kind", "Message"],
              rows: issues.map((i) => [i.severity, i.kind, i.message]),
            }}
          />
        </Section>
      )}
    </div>
  );
}
