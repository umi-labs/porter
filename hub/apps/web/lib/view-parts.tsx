import { existsSync } from "node:fs";
import { join } from "node:path";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Banner, type Tone } from "@/components/porter/banner";
import { Chip, Stale, type State } from "@/components/porter/chip";
import { FilterBar, type FilterField } from "@/components/porter/filter-bar";
import { Resolution, SeverityTag } from "@/components/porter/severity";
import { Badge } from "@/components/ui/badge";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty as EmptyBox, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { fmtDateTime, fmtNum } from "./format";
import { HttpError } from "./projects";
import type { IssueFilter, Page, Snapshot, UrlFilter } from "./snapshot-reader";
import { issuesPage, listReports, overview, urlsPage } from "./snapshot-reader";
import type { StageView } from "./stage-state";

/** Turns the service layer's 404/403 into Next's. */
export async function orStatus<T>(p: Promise<T>) {
  try {
    return await p;
  } catch (e) {
    if (e instanceof HttpError) {
      if (e.status === 403) forbidden();
      if (e.status === 404) notFound();
    }
    throw e;
  }
}

export const NA = <em className="text-muted-foreground not-italic">Not available in this version.</em>;
/** Set up on the hub and never run: the version is only porter.toml, with no project.db yet. */
const notRun = (snap: Snapshot) => !existsSync(join(snap.dir, "project.db"));
const NotRunYet = ({ plain }: { plain?: boolean }) => (
  <Empty title="Not run yet">
    {plain
      ? "Your Umi team hasn’t run this project yet."
      : "Run it from the overview. Results show here when the run finishes."}
  </Empty>
);
/** Why a page has no data: never run, or a snapshot from a porter too old to record it. */
const Missing = ({ snap }: { snap: Snapshot }) => (notRun(snap) ? <NotRunYet /> : <p>{NA}</p>);

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <EmptyBox className="animate-enter border bg-card">
      <EmptyHeader>
        <EmptyTitle className="text-base">{title}</EmptyTitle>
        {children && <EmptyDescription className="text-sm">{children}</EmptyDescription>}
      </EmptyHeader>
    </EmptyBox>
  );
}

/** The hub's card: a title, an optional muted line and an optional action, then the body. */
export function Section({
  title,
  aside,
  action,
  children,
  className,
  id,
}: {
  title: ReactNode;
  aside?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <Card id={id} className={cn("min-w-0 scroll-mt-6 text-sm", className)}>
      <CardHeader>
        <CardTitle className="text-base font-semibold">{title}</CardTitle>
        {aside && <CardDescription className="text-sm">{aside}</CardDescription>}
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3">{children}</CardContent>
    </Card>
  );
}

/** A table that scrolls sideways inside its card instead of overflowing the page. */
export function DataTable({ head, children }: { head: ReactNode[]; children: ReactNode }) {
  return (
    <div className="-mx-4 border-t">
      <Table className="text-sm [&_td]:px-4 [&_th]:px-4">
        <TableHeader className="bg-muted/50">
          <TableRow>
            {head.map((h, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: fixed column list
              <TableHead key={i} className="text-xs text-muted-foreground">
                {h}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>{children}</TableBody>
      </Table>
    </div>
  );
}

export function NoSnapshot({ plain, setupHref }: { plain?: boolean; setupHref?: string }) {
  return plain ? (
    <Empty title="Nothing to show yet">
      Your Umi team hasn’t shared results for this project yet. You can already send us your site files under
      Uploads.
    </Empty>
  ) : (
    <Empty title="Nothing has been set up or pushed yet">
      {setupHref ? (
        <>
          <Link href={setupHref}>Set up the source</Link> to run it here, or push it from porter (
          <code>porter hub push</code>).
        </>
      ) : (
        <>
          It appears here when someone pushes it from porter (<code>porter hub push</code>).
        </>
      )}
    </Empty>
  );
}

/** `base` plus the filters in `params` (empty ones dropped), as a link. */
function withQuery(base: string, params: Record<string, string | undefined>) {
  const q = new URLSearchParams(
    Object.entries(params).filter((e): e is [string, string] => !!e[1]),
  ).toString();
  return q ? `${base}?${q}` : base;
}

export function Pager({
  base,
  p,
  params = {},
}: {
  base: string;
  p: Page<unknown>;
  params?: Record<string, string | undefined>;
}) {
  const at = (n: number) => withQuery(base, { ...params, page: String(n) });
  return (
    <Pagination aria-label="Pages" className="mx-0 w-auto justify-end">
      <PaginationContent className="flex-wrap">
        <PaginationItem className="px-2 text-xs text-muted-foreground">
          Page {p.page} of {p.pages} ({fmtNum(p.total)} total)
        </PaginationItem>
        {p.page > 1 && (
          <PaginationItem>
            <PaginationPrevious href={at(p.page - 1)} />
          </PaginationItem>
        )}
        {p.page < p.pages && (
          <PaginationItem>
            <PaginationNext href={at(p.page + 1)} />
          </PaginationItem>
        )}
      </PaginationContent>
    </Pagination>
  );
}

const NAMES: Record<string, string> = {
  analyse: "Analyse",
  extract: "Extract",
  normalise: "Normalise",
  schema: "Schema",
  load: "Load",
  verify: "Verify",
};

/** Chip label and line under it. `plain` is client copy: no porter terms. */
function stageText(v: StageView, plain: boolean): { label?: string; sub: string } {
  const s = v.run?.summary;
  const done = fmtNum((s?.done ?? 0) + (s?.partial ?? 0));
  switch (v.state) {
    case null:
      if (v.unknown)
        return { sub: plain ? "Status not available here yet" : `unknown (newer porter): ${v.unknown}` };
      return { sub: "Finished. This version doesn’t record whether it was a dry run." };
    case "not-run":
      return { label: plain ? "Not started" : undefined, sub: plain ? "Not started yet" : "Never run" };
    case "skipped":
      return {
        label: plain ? "Not yet" : undefined,
        sub: plain ? "Waits for the real move" : "Waits for a real load",
      };
    case "dry-run":
      return {
        label: plain ? "Rehearsed" : "Dry run · not written",
        sub: plain ? "Rehearsed, nothing moved yet" : `Would write ${done}`,
      };
    case "interrupted":
      return {
        label: plain ? "Paused" : undefined,
        sub: plain ? "Stopped part-way" : `${done} done before it stopped`,
      };
    case "errors": {
      const n = (s?.errors ?? 0) + (s?.failed ?? 0);
      // A dry run's counts are what it would write: never "done".
      const did = v.run?.dryRun
        ? plain
          ? "Rehearsed, nothing moved yet"
          : `Would write ${done} · nothing written`
        : `${done} done`;
      return {
        label: plain ? `${fmtNum(n)} to fix` : `${fmtNum(n)} error${n === 1 ? "" : "s"}`,
        sub: plain ? did : `${did}${s?.failed ? ` · ${fmtNum(s.failed)} failed` : ""}`,
      };
    }
    case "warnings":
      return { label: plain ? "Done · to review" : "Done · warnings", sub: `${done} done` };
    case "clean":
      return { label: plain ? "Done" : "Clean · written", sub: `${done} done` };
    default:
      return { sub: "" };
  }
}

type Writes = { everWritten: boolean; lastReal: State | null } | null;

/**
 * The site-level claim. It comes from every load on record, not the last row: a dry run after an apply doesn't
 * unwrite the site, and an apply that stopped or failed part-way has not "moved" anything cleanly.
 */
function statusBanner(views: StageView[], writes: Writes, errors: number, n: number, plain: boolean) {
  const load = views.find((v) => v.stage === "load");
  const verify = views.find((v) => v.stage === "verify");
  const dry = load?.run?.dryRun === true;
  const real = writes?.lastReal ?? null; // the latest load that was not a dry run
  const unfinished = real === "interrupted" || real === "errors";
  const written = !!writes?.everWritten && (real === "clean" || real === "warnings");
  // Verify ran after the last real load (a real load since would make it stale) and finished without errors.
  const checked = (verify?.state === "clean" || verify?.state === "warnings") && !verify.stale;
  const things = `${fmtNum(errors)} ${plain ? "thing" : "open error"}${errors === 1 ? "" : "s"}`;
  let tone: Tone;
  let title: string;
  let body: string;
  if (plain) {
    if (unfinished) {
      tone = "err";
      title = "Moving your content to the new site didn’t finish.";
      body = `Some of it may already be there. Your Umi team is on it.${errors ? ` ${things} need fixing.` : ""}`;
    } else if (written && dry) {
      tone = errors ? "err" : "info";
      title = "Your content is on the new site. We’re rehearsing the next update.";
      body = errors ? `${things} need fixing before we move it for real.` : "";
    } else if (!written) {
      tone = errors ? "err" : "info";
      title = "In progress. Nothing has moved to your new site yet.";
      body = `${dry ? "We’ve copied and converted your content and rehearsed the move." : "We’re copying and converting your content."}${errors ? ` ${things} need fixing before we move it for real.` : ""}`;
    } else if (checked && !errors) {
      tone = "ok";
      title = "Your content is on the new site and has been checked.";
      body = "";
    } else {
      tone = errors ? "err" : "info";
      title = "Your content has moved to the new site.";
      body = errors ? `${things} still need fixing.` : "We’re checking it now.";
    }
  } else if (unfinished) {
    tone = "err";
    title = "An apply did not finish.";
    body = `The last load that wrote to the site ${real === "interrupted" ? "stopped part-way" : "ended with errors"}, so the new site may be partly written.${dry ? " A dry run has run since." : ""}${errors ? ` ${things} in v${n}.` : ""}`;
  } else if (written && dry) {
    tone = errors ? "err" : "dry";
    title = "Last load was a dry run; an earlier load wrote to the site.";
    body = errors ? `${things} in v${n}.` : `No open errors in v${n}.`;
  } else if (errors) {
    tone = "err";
    title = written
      ? "Loaded, with open errors."
      : "Not ready to apply. Nothing has been written to the new site.";
    body = `${things} in v${n}.${dry && verify?.state === "skipped" ? " Load has only been dry-run, so verify hasn’t run either." : ""}`;
  } else if (!written) {
    tone = dry ? "dry" : "info";
    title = "Nothing has been written to the new site.";
    body = dry ? `Load ran as a dry run with no open errors in v${n}.` : `Load hasn’t run in v${n}.`;
  } else if (checked) {
    tone = verify?.state === "clean" ? "ok" : "warn";
    title = verify?.state === "clean" ? "Loaded and verified." : "Loaded and verified, with warnings.";
    body = `No open errors in v${n}.`;
  } else {
    tone = "info";
    title = "Loaded, not yet verified.";
    body = verify?.stale ? `Verify is stale: ${verify.stale}.` : "Verify hasn’t run since the load.";
  }
  return (
    <Banner tone={tone} title={title}>
      {body || undefined}
    </Banner>
  );
}

const humanReport = (r: string) => {
  const base = r.replace(/\.(html|json)$/, "").replace(/[-_]+/g, " ");
  return base.charAt(0).toUpperCase() + base.slice(1);
};

/**
 * Pipeline state, latest version, issue counts, coverage and reports. `reportBase` is where report names link to.
 * `audience: "client"` gets plain-English copy and no per-kind breakdown; nobody gets issue messages here.
 */
export function Overview({
  snap,
  reportBase,
  audience,
  issuesHref,
  runs,
}: {
  snap: Snapshot;
  reportBase: string;
  audience: "staff" | "client" | "share";
  issuesHref?: string;
  /** Staff: the runs card, placed right under the pipeline (above coverage, issues and reports). */
  runs?: ReactNode;
}) {
  const plain = audience === "client";
  // Set up on the hub and never run: there is nothing but porter.toml yet.
  const fresh = notRun(snap);
  const o = overview(snap.dir, snap.version.summary);
  const reports = listReports(snap.dir);
  const n = snap.version.number;
  const sev = (s: string) =>
    (o.issueCounts ?? []).filter((c) => c.severity === s).reduce((a, c) => a + c.n, 0);
  const kinds = new Map<string, { error: number; warning: number; info: number }>();
  for (const c of o.issueCounts ?? []) {
    const k = kinds.get(c.kind) ?? { error: 0, warning: 0, info: 0 };
    if (c.severity in k) k[c.severity as keyof typeof k] += c.n;
    kinds.set(c.kind, k);
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 rounded-lg bg-card px-4 py-3 text-sm ring-1 ring-foreground/10">
        <Badge className="h-6 rounded-md bg-foreground px-2 text-xs font-semibold text-background">
          v{n}
        </Badge>
        <span>
          {fresh ? "Set up" : "Pushed"} {fmtDateTime(snap.version.createdAt)}
          {!plain && snap.version.porterVersion ? ` from porter ${snap.version.porterVersion}` : ""}
        </span>
        {/* Push messages are internal notes: staff only, never on a share link. */}
        {audience === "staff" && snap.version.message && (
          <span className="text-muted-foreground">“{snap.version.message}”</span>
        )}
        <span className="flex-1" />
        <span className="text-xs text-muted-foreground">
          {fresh
            ? `v${n} hasn’t run yet.`
            : `This page shows v${n} as pushed. It doesn’t update until someone pushes again.`}
        </span>
      </div>

      {fresh ? (
        (runs ?? (
          <Empty title="Not run yet">
            {plain
              ? "Your Umi team hasn’t run this project yet."
              : "Results show here once someone runs it on the hub."}
          </Empty>
        ))
      ) : (
        <>
          {o.views && statusBanner(o.views, o.writes, sev("error"), n, plain)}

          <Section
            title="Pipeline"
            aside="Six stages, left to right. Only a green stage has written its result."
          >
            {o.views === null ? (
              <p className="m-0">{NA}</p>
            ) : (
              <ol className="m-0 grid list-none grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-2.5 p-0">
                {o.views.map((v, i) => {
                  const t = stageText(v, plain);
                  return (
                    <li
                      key={v.stage}
                      className="flex min-w-0 flex-col gap-2.5 rounded-lg border bg-background p-3.5"
                      data-stage={v.stage}
                    >
                      <span className="text-xs text-muted-foreground">
                        {i + 1} · <b className="font-semibold text-foreground">{NAMES[v.stage]}</b>
                      </span>
                      <Stale reason={v.stale} plain={plain}>
                        {v.state && <Chip state={v.state as State} label={t.label} />}
                        <span className="text-xs text-muted-foreground">{t.sub}</span>
                      </Stale>
                    </li>
                  );
                })}
              </ol>
            )}
          </Section>

          {runs}

          <div className="flex flex-wrap gap-5">
            <Section title={plain ? "What’s been found" : "Coverage"} className="flex-[1_1_420px]">
              {o.coverage === null ? (
                <p className="m-0">{NA}</p>
              ) : (
                <div className="flex flex-col gap-1.5">
                  <div className="flex gap-2">
                    <span className="flex-1 font-medium">{plain ? "Old web addresses" : "URLs"}</span>
                    <span>{fmtNum(o.coverage.mapped)}</span>
                    <span className="text-muted-foreground">of {fmtNum(o.coverage.routes)} mapped</span>
                  </div>
                  <Progress
                    aria-label="URLs mapped"
                    value={o.coverage.routes ? (o.coverage.mapped / o.coverage.routes) * 100 : 0}
                    className="[&_[data-slot=progress-indicator]]:bg-foreground/80"
                  />
                  <span className="text-xs text-muted-foreground">
                    {o.coverage.routes - o.coverage.mapped === 0
                      ? plain
                        ? "Every old address leads somewhere."
                        : "Every URL maps to migrated content."
                      : plain
                        ? `${fmtNum(o.coverage.routes - o.coverage.mapped)} old links don’t lead anywhere yet.`
                        : `${fmtNum(o.coverage.routes - o.coverage.mapped)} URLs don’t map to migrated content.`}
                  </span>
                </div>
              )}
            </Section>

            <Section
              title="Issues"
              className="flex-[1_1_360px]"
              action={
                !plain && issuesHref ? (
                  <a href={issuesHref} className="text-xs font-medium text-primary hover:underline">
                    Open issues table
                  </a>
                ) : undefined
              }
            >
              {o.issueCounts === null ? (
                <p className="m-0">{NA}</p>
              ) : (
                <>
                  <div className="grid grid-cols-3 gap-2.5">
                    {(
                      [
                        ["error", plain ? "to fix" : "errors", "bg-err-soft text-err"],
                        ["warning", plain ? "to review" : "warnings", "bg-warn-soft text-warn"],
                        ["info", "info", "bg-muted text-muted-foreground"],
                      ] as const
                    ).map(([s, label, cls]) => (
                      <div key={s} className={`flex flex-col rounded-md p-3 ${cls}`}>
                        <span className="text-2xl font-semibold">{fmtNum(sev(s))}</span>
                        <span className="text-xs">{label}</span>
                      </div>
                    ))}
                  </div>
                  {plain ? (
                    <span className="text-foreground/80">
                      Your Umi team is working through these. Details stay with the team; you’ll see the
                      counts drop as they’re fixed. Anything that needs your help will show up under Uploads.
                    </span>
                  ) : kinds.size === 0 ? (
                    <span className="text-muted-foreground">No open issues.</span>
                  ) : (
                    <ul className="m-0 flex list-none flex-col p-0">
                      {[...kinds].map(([kind, k]) => (
                        <li key={kind} className="flex gap-2 border-t py-1.5">
                          <span className="min-w-0 flex-1 truncate font-mono text-xs">{kind}</span>
                          <span
                            className={`font-semibold ${k.error ? "text-err" : k.warning ? "text-warn" : "text-muted-foreground"}`}
                          >
                            {[
                              k.error && `${fmtNum(k.error)} error${k.error === 1 ? "" : "s"}`,
                              k.warning && `${fmtNum(k.warning)} warning${k.warning === 1 ? "" : "s"}`,
                              k.info && `${fmtNum(k.info)} info`,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </Section>
          </div>

          <Section title={`Reports from v${n}`}>
            {reports.length === 0 ? (
              <p className="m-0 text-muted-foreground">No reports in this version.</p>
            ) : (
              <>
                <div className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-2.5">
                  {reports.map((r) => (
                    <a
                      key={r}
                      href={`${reportBase}/${encodeURIComponent(r)}`}
                      className="press flex min-h-11 flex-col gap-0.5 rounded-lg border bg-background p-3.5 transition-colors hover:bg-muted"
                    >
                      <span className="font-semibold">{humanReport(r)}</span>
                      <span className="truncate text-xs text-muted-foreground">
                        {r} · v{n}
                      </span>
                    </a>
                  ))}
                </div>
                {reports
                  .filter((r) => r.endsWith(".html"))
                  .map((r) => (
                    <figure key={r} className="m-0 overflow-hidden rounded-lg border">
                      <figcaption className="flex flex-wrap items-center gap-3 border-b bg-muted/50 px-3.5 py-2 text-xs">
                        <span className="font-semibold">
                          {r} · v{n}
                        </span>
                        <span className="text-muted-foreground">Sandboxed: no scripts, no network</span>
                      </figcaption>
                      <iframe
                        title={r}
                        sandbox=""
                        src={`${reportBase}/${encodeURIComponent(r)}`}
                        className="block h-[480px] w-full border-0 bg-white"
                      />
                    </figure>
                  ))}
              </>
            )}
          </Section>
        </>
      )}
    </>
  );
}

/** A filter as a row of links; the current one is filled. Changing a filter goes back to page 1. */

/** Text search as a plain GET form, so it works without JS and the URL can be shared. */

/** A table card: toolbar on top, the table, pagination at the bottom. */
function TableCard({
  toolbar,
  children,
  footer,
}: {
  toolbar: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <Card className="min-w-0 gap-0 py-0 text-sm">
      <div className="p-3">{toolbar}</div>
      {/* DataTable bleeds out by -mx-4 to the card edges; this padding is what it bleeds from. */}
      <div className="min-w-0 px-4">{children}</div>
      {footer && <div className="flex justify-end border-t px-3 py-2">{footer}</div>}
    </Card>
  );
}

/** Table rows with a header row each time the group changes (rows arrive sorted by group). */
function grouped<T extends { group?: string }>(
  rows: T[],
  cols: number,
  label: (g: string) => ReactNode,
  row: (r: T, i: number) => ReactNode,
) {
  const out: ReactNode[] = [];
  let last: string | undefined;
  rows.forEach((r, i) => {
    if (r.group !== undefined && r.group !== last) {
      last = r.group;
      out.push(
        <TableRow key={`g:${r.group}`} className="bg-muted/50 hover:bg-muted/50">
          <TableCell colSpan={cols} className="py-1.5 text-xs font-semibold">
            {label(r.group)}
          </TableCell>
        </TableRow>,
      );
    }
    out.push(row(r, i));
  });
  return out;
}

const countOf = (xs: { key: string; n: number }[], k: string) => xs.find((x) => x.key === k)?.n;
const groupLabel = (name: ReactNode, n?: number) => (
  <span className="flex items-center gap-2">
    {name}
    {n != null && <span className="font-normal text-muted-foreground tabular-nums">{fmtNum(n)}</span>}
  </span>
);

export function IssuesView({
  snap,
  page,
  base,
  full,
  filter = {},
  pending,
  actions,
}: {
  snap: Snapshot;
  page: number;
  base: string;
  full: boolean;
  filter?: IssueFilter;
  /** Resolutions made on the hub that the next run applies, by issue id (shown in place of porter's). */
  pending?: Map<string, { resolution: string; note: string }>;
  /** Per-row actions (staff who can edit). */
  actions?: (row: { id: string; sourceId: string | null; itemTitle: string | null }) => ReactNode;
}) {
  const p = issuesPage(snap.dir, page, full, filter);
  if (!p) return <Missing snap={snap} />;
  const params = {
    status: full && filter.status === "all" ? "all" : undefined,
    kind: filter.kind?.join(","),
    severity: filter.severity?.join(","),
    stage: full ? filter.stage?.join(",") : undefined,
    q: full ? filter.q : undefined,
    group: filter.group,
  };
  const opts = (xs: { key: string; n: number }[]) =>
    xs.map((x) => ({ value: x.key, label: x.key, count: x.n }));
  const fields: FilterField[] = [
    ...(full
      ? [
          {
            key: "status",
            label: "Status",
            type: "enum" as const,
            single: true,
            fallback: "open",
            options: [
              { value: "open", label: "Open" },
              { value: "all", label: "Open and resolved" },
            ],
          },
        ]
      : []),
    { key: "severity", label: "Severity", type: "enum", options: opts(p.severities) },
    { key: "kind", label: "Kind", type: "enum", options: opts(p.kinds) },
    ...(full
      ? [
          { key: "stage", label: "Stage", type: "enum" as const, options: opts(p.stages) },
          { key: "q", label: "Message", type: "text" as const, placeholder: "words…" },
        ]
      : []),
  ];
  const head = [
    "Kind",
    "Severity",
    ...(full ? ["Message"] : []),
    "Item",
    ...(full ? ["Stage", "Resolution"] : []),
    ...(full && actions ? [""] : []),
  ];
  const groups = { kind: p.kinds, severity: p.severities, stage: p.stages };
  return (
    <TableCard
      toolbar={
        <FilterBar
          fields={fields}
          group={{
            options: [
              { value: "kind", label: "Kind" },
              { value: "severity", label: "Severity" },
              ...(full ? [{ value: "stage", label: "Stage" }] : []),
            ],
          }}
        />
      }
      footer={p.total > 0 && <Pager base={base} p={p} params={params} />}
    >
      {p.total === 0 ? (
        <p className="m-0 p-4 text-muted-foreground">No issues match.</p>
      ) : (
        <DataTable head={head}>
          {grouped(
            p.rows,
            head.length,
            (g) => groupLabel(g, filter.group ? countOf(groups[filter.group], g) : undefined),
            (r, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: rows are a static page
              <TableRow key={i}>
                <TableCell className="font-mono text-xs">{r.kind}</TableCell>
                <TableCell>
                  <SeverityTag severity={r.severity} />
                </TableCell>
                {full && (
                  <TableCell className="min-w-[240px] whitespace-normal break-words">
                    {"message" in r ? r.message : ""}
                  </TableCell>
                )}
                <TableCell className="whitespace-normal break-words">{r.itemTitle ?? ""}</TableCell>
                {full && <TableCell>{"stage" in r ? r.stage : ""}</TableCell>}
                {full && (
                  <TableCell>
                    {r.id && pending?.has(r.id) ? (
                      <span title={pending.get(r.id)?.note}>
                        <Resolution value={pending.get(r.id)?.resolution ?? ""} />
                        <span className="ml-1 text-xs text-muted-foreground">(next run)</span>
                      </span>
                    ) : "resolution" in r ? (
                      <Resolution value={r.resolution ?? ""} />
                    ) : (
                      ""
                    )}
                  </TableCell>
                )}
                {full && actions && r.id && (
                  <TableCell className="w-0 text-right">
                    {actions({ id: r.id, sourceId: r.sourceId ?? null, itemTitle: r.itemTitle })}
                  </TableCell>
                )}
              </TableRow>
            ),
          )}
        </DataTable>
      )}
    </TableCard>
  );
}

const STATUS_LABEL: Record<string, string> = {
  "2xx": "2xx OK",
  "3xx": "3xx Redirect",
  "4xx": "4xx Not found / gone",
  "5xx": "5xx Server error",
  none: "No status",
};

/** The URL fields and grouping, shared by the table and the structure views (same filters apply to both). */
export function urlFilterFields(counts: {
  counts: { mapped: number; unmapped: number };
  statuses: { key: string; n: number }[];
  targets: { key: string; n: number }[];
}): FilterField[] {
  return [
    {
      key: "mapping",
      label: "Mapping",
      type: "enum",
      options: [
        { value: "unmapped", label: "Not mapped", count: counts.counts.unmapped },
        { value: "mapped", label: "Mapped", count: counts.counts.mapped },
      ],
    },
    {
      key: "status",
      label: "Old status",
      type: "enum",
      options: counts.statuses.map((x) => ({
        value: x.key,
        label: STATUS_LABEL[x.key] ?? x.key,
        count: x.n,
      })),
    },
    {
      key: "target",
      label: "Maps to",
      type: "enum",
      options: counts.targets.map((x) => ({
        value: x.key,
        label: x.key === "none" ? "Nothing" : x.key,
        count: x.n,
      })),
    },
    { key: "q", label: "URL", type: "text", placeholder: "part of a URL…" },
  ];
}

export function UrlsView({
  snap,
  page,
  base,
  filter = {},
  end,
}: {
  snap: Snapshot;
  page: number;
  base: string;
  filter?: UrlFilter;
  /** Extra toolbar controls (the view switcher). */
  end?: ReactNode;
}) {
  const p = urlsPage(snap.dir, page, filter);
  if (!p) return <Missing snap={snap} />;
  const params = {
    mapping: filter.mapping?.join(","),
    status: filter.status?.join(","),
    target: filter.target?.join(","),
    q: filter.q,
    group: filter.group,
  };
  const groupCount = (g: string) =>
    filter.group === "status"
      ? countOf(p.statuses, g)
      : filter.group === "mapping"
        ? countOf(
            [
              { key: "mapped", n: p.counts.mapped },
              { key: "unmapped", n: p.counts.unmapped },
            ],
            g,
          )
        : undefined;
  const groupName = (g: string) =>
    filter.group === "status"
      ? (STATUS_LABEL[g] ?? g)
      : filter.group === "mapping"
        ? g === "mapped"
          ? "Mapped"
          : "Not mapped"
        : `/${g === "(home)" ? "" : g}`;
  return (
    <TableCard
      toolbar={
        <FilterBar
          fields={urlFilterFields(p)}
          group={{
            options: [
              { value: "section", label: "Section" },
              { value: "status", label: "Old status" },
              { value: "mapping", label: "Mapping" },
            ],
          }}
          end={end}
        />
      }
      footer={p.total > 0 && <Pager base={base} p={p} params={params} />}
    >
      {p.total === 0 ? (
        <p className="m-0 p-4 text-muted-foreground">No URLs match.</p>
      ) : (
        <DataTable head={["URL", "Old status", "Maps to"]}>
          {grouped(
            p.rows,
            3,
            (g) => groupLabel(groupName(g), groupCount(g)),
            (r, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: rows are a static page
              <TableRow key={i}>
                <TableCell className="font-mono text-xs whitespace-normal break-all">{r.url}</TableCell>
                <TableCell className="tabular-nums">{r.status ?? ""}</TableCell>
                <TableCell className="whitespace-normal break-words">
                  {r.target === "none" ? (
                    <span className="text-err">Not mapped</span>
                  ) : (
                    <>
                      <span className="text-muted-foreground">{r.target}</span>
                      {r.targetTitle ? <> · {r.targetTitle}</> : null}
                    </>
                  )}
                </TableCell>
              </TableRow>
            ),
          )}
        </DataTable>
      )}
    </TableCard>
  );
}
