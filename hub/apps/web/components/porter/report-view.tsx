import { ArrowRightIcon, DownloadIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fmtDateTime, fmtNum } from "@/lib/format";
import { type Flow, type FlowRow, type ReportIssue, readFlow, readIssues } from "@/lib/report-data";
import { SeverityTag } from "./severity";

/** One report rendered for people: a known report gets its own layout; anything else offers the raw file. */
export function ReportView({ name, data, rawHref }: { name: string; data: unknown; rawHref: string }) {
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
  if (name === "flow.json") {
    const flow = readFlow(data);
    if (flow) return <FlowReport flow={flow} download={download} />;
  } else if (name.endsWith(".json")) {
    const issues = readIssues(data);
    if (issues) return <IssueReport issues={issues} download={download} empty={emptyText(name)} />;
  }
  return (
    <div className="flex flex-col items-start gap-3 rounded-xl border bg-card p-6">
      <p className="m-0 text-sm text-muted-foreground">
        The hub can’t lay this report out yet. Download it to read it.
      </p>
      {download}
    </div>
  );
}

const emptyText = (name: string) =>
  name === "tidy.json"
    ? "No tidy-ups to suggest: no look-alike types or blocks were found."
    : "Nothing to report: the schema matches what the migration will write.";

function Stat({ label, value, tone }: { label: string; value: number; tone?: "err" | "warn" | "muted" }) {
  const color =
    tone === "err" && value > 0
      ? "text-err"
      : tone === "warn" && value > 0
        ? "text-warn"
        : value === 0 && tone
          ? "text-muted-foreground"
          : "text-foreground";
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={`m-0 text-lg font-semibold tabular-nums ${color}`}>{fmtNum(value)}</dd>
    </div>
  );
}

function FlowReport({ flow, download }: { flow: Flow; download: React.ReactNode }) {
  const t = flow.totals;
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b pb-6">
        <dl className="m-0 flex flex-wrap gap-x-10 gap-y-4">
          <Stat label="Items in" value={t.in} />
          <Stat label="Moved" value={t.ok} />
          <Stat label="Skipped" value={t.skipped} tone="muted" />
          <Stat label="Dropped" value={t.dropped} tone="warn" />
          <Stat label="Failed" value={t.failed} tone="err" />
        </dl>
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          {flow.countedAt && <span>Counted {fmtDateTime(new Date(flow.countedAt))}</span>}
          {download}
        </div>
      </div>
      {flow.groups.map((g) => (
        <section key={g.label} className="flex flex-col gap-3" aria-labelledby={`flow-${g.label}`}>
          <h2 id={`flow-${g.label}`} className="m-0 text-base font-semibold">
            {g.label} <span className="font-normal text-muted-foreground tabular-nums">{g.rows.length}</span>
          </h2>
          <FlowTable rows={g.rows} />
        </section>
      ))}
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

function FlowTable({ rows }: { rows: FlowRow[] }) {
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b text-left text-xs text-muted-foreground">
            <th className="w-[34%] px-3 sm:px-4 py-2.5 font-medium">From</th>
            <th className="w-[34%] px-3 sm:px-4 py-2.5 font-medium">To</th>
            <th className="hidden px-4 py-2.5 text-right font-medium sm:table-cell">In</th>
            <th className="px-4 py-2.5 text-right font-medium">Moved</th>
            <th className="hidden px-4 py-2.5 text-right font-medium sm:table-cell">Skipped</th>
            <th className="px-4 py-2.5 text-right font-medium">Failed</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const c = r.counts;
            return (
              <tr key={r.id} className="border-b align-top last:border-0 hover:bg-muted/40">
                <td className="px-4 py-2.5">
                  <span className="font-medium">{r.title}</span>
                  {!r.enabled && <span className="ml-2 text-xs text-muted-foreground">off</span>}
                </td>
                <td className="px-4 py-2.5">
                  {r.to.length === 0 ? (
                    <span className="text-warn">Nowhere: not mapped</span>
                  ) : (
                    <span className="flex flex-col gap-0.5">
                      {r.to.map((d) => (
                        <span key={d.title} className="inline-flex items-center gap-1.5">
                          <ArrowRightIcon
                            className="size-3.5 flex-none text-muted-foreground"
                            aria-hidden="true"
                          />
                          {d.title}
                        </span>
                      ))}
                    </span>
                  )}
                </td>
                <td className="hidden px-4 py-2.5 text-right tabular-nums sm:table-cell">
                  {c ? fmtNum(c.in) : "–"}
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums">{c ? fmtNum(c.ok) : "–"}</td>
                <td className="hidden px-4 py-2.5 text-right text-muted-foreground tabular-nums sm:table-cell">
                  {c ? fmtNum(c.skipped) : "–"}
                </td>
                <td
                  className={`px-4 py-2.5 text-right tabular-nums ${c?.failed ? "font-medium text-err" : "text-muted-foreground"}`}
                >
                  {c ? fmtNum(c.failed) : "–"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function IssueReport({
  issues,
  download,
  empty,
}: {
  issues: ReportIssue[];
  download: React.ReactNode;
  empty: string;
}) {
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
        <ul className="m-0 flex list-none flex-col divide-y rounded-xl border bg-card p-0">
          {issues.map((i, n) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a static list read once from a file
            <li key={n} className="grid gap-x-6 gap-y-1 px-4 py-3 sm:grid-cols-[7rem_1fr]">
              <SeverityTag severity={i.severity} />
              <span className="min-w-0 text-pretty break-words">{i.message}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
