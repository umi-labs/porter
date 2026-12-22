import { existsSync } from "node:fs";
import { join } from "node:path";
import { ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Banner, type Tone } from "@/components/porter/banner";
import { Chip, type State } from "@/components/porter/chip";
import { CopyCommand } from "@/components/porter/copy-command";
import { FilterBar, type FilterField } from "@/components/porter/filter-bar";
import { Resolution, SevDot, SeverityTag, sevLook } from "@/components/porter/severity";
import { buttonVariants } from "@/components/ui/button";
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
import { cn } from "@/lib/utils";
import { fmtDateTime, fmtNum } from "./format";
import { issueGroups } from "./issue-groups";
import { kindLabel, stageLabel } from "./issue-kinds";
import { HttpError } from "./projects";
import { REPORT_INFO } from "./report-data";
import type { IssueFilter, Page, Snapshot, UrlFilter } from "./snapshot-reader";
import { issuesPage, listReports, overview, urlsPage } from "./snapshot-reader";
import { PIPELINE, type StageView } from "./stage-state";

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

const plural = (n: number, w: string, ws = `${w}s`) => `${fmtNum(n)} ${n === 1 ? w : ws}`;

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

/**
 * The hub's card: a title, an optional muted line and an optional action, then the body. `flush` drops the body's
 * side and bottom padding so rows can run edge to edge with hairline dividers (no cards inside cards).
 */
export function Section({
  title,
  aside,
  action,
  children,
  className,
  id,
  flush,
}: {
  title: ReactNode;
  aside?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
  flush?: boolean;
}) {
  return (
    <Card id={id} className={cn("min-w-0 scroll-mt-6 text-sm", flush && "pb-0", className)}>
      <CardHeader>
        <CardTitle className="text-base font-semibold">{title}</CardTitle>
        {aside && <CardDescription className="text-sm">{aside}</CardDescription>}
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      <CardContent className={cn("flex min-w-0 flex-col", flush ? "gap-0 px-0" : "gap-3")}>
        {children}
      </CardContent>
    </Card>
  );
}

/**
 * Classes for a table that is a table from 640px up and a stack of rows below it (no sideways scrolling on a
 * phone). Cells marked `data-wide` take a whole line when stacked; `data-label` cells are hidden when stacked.
 */
export const STACK_TABLE = cn(
  "w-full table-fixed border-collapse text-sm",
  "[&_th]:h-9 [&_th]:px-4 [&_th]:text-left [&_th]:align-middle [&_th]:text-xs [&_th]:font-medium [&_th]:text-muted-foreground",
  "[&_td]:px-4 [&_td]:py-2 [&_td]:align-top [&_tbody_tr]:border-t [&_thead]:bg-muted/50",
  "max-sm:block max-sm:[&_thead]:hidden max-sm:[&_tbody]:block",
  "max-sm:[&_tbody_tr]:flex max-sm:[&_tbody_tr]:flex-wrap max-sm:[&_tbody_tr]:items-baseline max-sm:[&_tbody_tr]:gap-x-3 max-sm:[&_tbody_tr]:gap-y-1 max-sm:[&_tbody_tr]:px-4 max-sm:[&_tbody_tr]:py-2.5",
  "max-sm:[&_td]:block max-sm:[&_td]:p-0 max-sm:[&_td[data-wide]]:basis-full max-sm:[&_td[data-hide]]:hidden",
);

/** A stage as six hollow "not run" views, for a project with nothing run yet. */
const NOT_RUN: StageView[] = PIPELINE.map((stage) => ({ stage, state: "not-run", stale: null, run: null }));

/** Nothing pushed or set up yet: the six stages, hollow, and the two ways to start. */
export function NoSnapshot({ plain, setupHref }: { plain?: boolean; setupHref?: string }) {
  if (plain)
    return (
      <Empty title="Nothing to show yet">
        Your Umi team hasn’t shared results for this project yet. You can already send us your site files
        under Uploads.
      </Empty>
    );
  return (
    <div className="flex flex-col gap-6">
      <Section title="Start this project">
        <p className="m-0 max-w-prose text-muted-foreground">
          Nothing has been set up or pushed yet. Point the hub at the old site and run it here, or run porter
          on your machine and push the result.
        </p>
        <div className="flex flex-wrap items-start gap-3">
          {setupHref && (
            <Link href={setupHref} className={cn(buttonVariants({ size: "lg" }), "press")}>
              Set up on the hub
            </Link>
          )}
        </div>
        <details className="group max-w-2xl rounded-md border">
          <summary className="press flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 font-medium hover:bg-muted/60 [&::-webkit-details-marker]:hidden">
            <ChevronRightIcon
              className="size-4 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
              aria-hidden="true"
            />
            Push from your machine
          </summary>
          <div className="flex flex-col gap-2 border-t p-3">
            <span className="text-muted-foreground">In the project’s folder:</span>
            <CopyCommand command="porter hub login" />
            <CopyCommand command="porter hub push" />
          </div>
        </details>
      </Section>
      <Section title="Pipeline" flush>
        <Pipeline views={NOT_RUN} plain={false} />
      </Section>
    </div>
  );
}

/** `base` plus the filters in `params` (empty ones dropped), as a link. */
export function withQuery(base: string, params: Record<string, string | undefined>) {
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
        <PaginationItem className="px-2 text-xs text-muted-foreground tabular-nums">
          Page {fmtNum(p.page)} of {fmtNum(p.pages)}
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

type StageLook = { state: State | null; label?: string; sub: string; warn?: boolean };

/**
 * A stage's chip, label and the line under it. `plain` is client copy: no porter terms. Counts never add two
 * numbers that describe the same items: a failed item opens one error issue, so errors and failures are shown
 * side by side, not summed.
 */
export function stageLook(v: StageView, plain: boolean): StageLook {
  const s = v.run?.summary;
  const n = (s?.done ?? 0) + (s?.partial ?? 0);
  const done = fmtNum(n);
  switch (v.state) {
    case null:
      if (v.unknown)
        return {
          state: null,
          sub: plain ? "Status not available here yet" : `Unknown state (newer porter): ${v.unknown}`,
        };
      return { state: null, sub: "Finished. This version doesn’t record whether it was a dry run." };
    case "not-run":
      return {
        state: "not-run",
        label: plain ? "Not started" : undefined,
        sub: plain ? "Not started yet" : "Never run",
      };
    case "skipped":
      return {
        state: "skipped",
        label: plain ? "Not yet" : undefined,
        sub: plain ? "Waits for the real move" : "Waits for a real load",
      };
    case "dry-run":
      if (n === 0 && !plain)
        return {
          state: "dry-run",
          label: "Dry run · not written",
          sub: `Would write nothing${s?.skipped ? ` · ${fmtNum(s.skipped)} skipped` : ""}`,
          warn: true,
        };
      return {
        state: "dry-run",
        label: plain ? "Rehearsed" : "Dry run · not written",
        sub: plain ? "Rehearsed, nothing moved yet" : `Would write ${done}`,
      };
    case "interrupted":
      return {
        state: "interrupted",
        label: plain ? "Paused" : undefined,
        sub: plain ? "Stopped part-way" : `${done} done before it stopped`,
      };
    case "errors": {
      const errs = s?.errors ?? 0;
      const failed = s?.failed ?? 0;
      // A dry run's counts are what it would write: never "done".
      const did = v.run?.dryRun
        ? plain
          ? "Rehearsed, nothing moved yet"
          : `Would write ${done} · nothing written`
        : `${done} done`;
      if (plain) return { state: "errors", label: `${fmtNum(Math.max(errs, failed))} to fix`, sub: did };
      return {
        state: "errors",
        label: errs ? plural(errs, "error") : `${fmtNum(failed)} failed`,
        sub: `${did}${errs && failed ? ` · ${fmtNum(failed)} failed` : ""}`,
      };
    }
    case "warnings":
      return {
        state: "warnings",
        label: plain ? "Done · to review" : "Done · warnings",
        sub: n === 0 ? "Nothing written" : `${done} done`,
      };
    case "clean":
      // Green means written: a clean stage that wrote nothing is neutral.
      if (s && n === 0)
        return {
          state: "skipped",
          label: plain ? "Nothing needed" : "Nothing to do",
          sub: "Ran; nothing to write",
        };
      return { state: "clean", label: plain ? "Done" : "Clean · written", sub: `${done} done` };
    default:
      return { state: null, sub: "" };
  }
}

/** "Normalise → Verify" for a run of neighbouring stages, else "Extract, Load and Verify". */
function stageRange(stages: string[]) {
  const names = stages.map(stageLabel);
  const at = stages.map((s) => PIPELINE.indexOf(s as (typeof PIPELINE)[number]));
  const contiguous = at.every((x, i) => i === 0 || x === at[i - 1] + 1);
  if (names.length > 2 && contiguous) return `${names[0]} → ${names.at(-1)}`;
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
}

/** One line for every stale stage instead of one per card. null when nothing is stale. */
export function staleSummary(views: StageView[], plain: boolean): { text: string; stages: string[] } | null {
  const stale = views.filter((v) => v.stale && v.state && v.state !== "not-run" && v.state !== "skipped");
  if (!stale.length) return null;
  const stages = stale.map((v) => v.stage);
  const range = stageRange(stages);
  const are = stale.length === 1 ? "is" : "are";
  if (plain) return { text: `${range} need${stale.length === 1 ? "s" : ""} re-running.`, stages };
  const reasons = [...new Set(stale.map((v) => v.stale as string))];
  if (reasons.length === 1) {
    const up = /^([a-z-]+) re-ran since$/.exec(reasons[0]);
    return {
      text: up
        ? `${range} ${are} out of date because ${stageLabel(up[1])} re-ran.`
        : `${range} ${are} out of date: ${reasons[0]}.`,
      stages,
    };
  }
  return {
    text: reasons
      .map((r) => `${stageRange(stale.filter((v) => v.stale === r).map((v) => v.stage))}: ${r}`)
      .join(". "),
    stages,
  };
}

/** The six stages on one surface, hairlines between. Each is a link to its issues when `stageHref` is given. */
function Pipeline({
  views,
  plain,
  stageHref,
  footer,
}: {
  views: StageView[];
  plain: boolean;
  stageHref?: (stage: string) => string;
  footer?: ReactNode;
}) {
  return (
    <div className="@container/pipe border-t">
      <ol className="m-0 grid list-none grid-cols-1 gap-px bg-border p-0 @min-[560px]/pipe:grid-cols-3 @min-[1000px]/pipe:grid-cols-6">
        {views.map((v, i) => {
          const t = stageLook(v, plain);
          const body = (
            <>
              <span className="flex w-24 flex-none items-baseline gap-1.5 text-sm font-semibold @min-[560px]/pipe:w-auto">
                <span className="text-xs font-normal text-muted-foreground tabular-nums">{i + 1}</span>
                {stageLabel(v.stage)}
              </span>
              {t.state && <Chip state={t.state} label={t.label} stale={!!v.stale && t.state !== "not-run"} />}
              <span
                className={cn(
                  "min-w-0 text-xs tabular-nums @max-[559px]/pipe:basis-full @max-[559px]/pipe:pl-[6.75rem]",
                  t.warn ? "text-warn" : "text-muted-foreground",
                )}
              >
                {t.warn && <SevDot severity="warning" className="mr-1.5 size-2 align-[1px]" />}
                {t.sub}
              </span>
            </>
          );
          const cls =
            "flex h-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1 bg-card px-4 py-3 @min-[560px]/pipe:flex-col @min-[560px]/pipe:flex-nowrap @min-[560px]/pipe:items-start @min-[560px]/pipe:gap-2 @min-[560px]/pipe:py-4";
          return (
            <li key={v.stage} data-stage={v.stage} className="min-w-0">
              {stageHref && v.run ? (
                <Link
                  href={stageHref(v.stage)}
                  className={cn(
                    cls,
                    "group outline-none transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  )}
                  aria-label={`${stageLabel(v.stage)}: ${t.label ?? t.state ?? ""}, ${t.sub}. Show its issues`}
                >
                  {body}
                </Link>
              ) : (
                <div className={cls}>{body}</div>
              )}
            </li>
          );
        })}
      </ol>
      {footer && <div className="border-t px-4 py-3">{footer}</div>}
    </div>
  );
}

type Writes = { everWritten: boolean; lastReal: State | null } | null;

/**
 * The site-level claim. It comes from every load on record, not the last row: a dry run after an apply doesn't
 * unwrite the site, and an apply that stopped or failed part-way has not "moved" anything cleanly.
 */
function siteState(
  views: StageView[],
  writes: Writes,
  errors: number,
  plain: boolean,
): { tone: Tone; title: string; body: string } {
  const load = views.find((v) => v.stage === "load");
  const verify = views.find((v) => v.stage === "verify");
  const dry = load?.run?.dryRun === true;
  const real = writes?.lastReal ?? null; // the latest load that was not a dry run
  const unfinished = real === "interrupted" || real === "errors";
  const written = !!writes?.everWritten && (real === "clean" || real === "warnings");
  // Verify ran after the last real load (a real load since would make it stale) and finished without errors.
  const checked = (verify?.state === "clean" || verify?.state === "warnings") && !verify.stale;
  const things = `${fmtNum(errors)} ${plain ? "thing" : "open error"}${errors === 1 ? "" : "s"}`;
  if (plain) {
    if (unfinished)
      return {
        tone: "err",
        title: "Moving your content to the new site didn’t finish.",
        body: `Some of it may already be there. Your Umi team is on it.${errors ? ` ${things} need fixing.` : ""}`,
      };
    if (written && dry)
      return {
        tone: errors ? "err" : "info",
        title: "Your content is on the new site. We’re rehearsing the next update.",
        body: errors ? `${things} need fixing before we move it for real.` : "",
      };
    if (!written)
      return {
        tone: errors ? "err" : "info",
        title: "In progress. Nothing has moved to your new site yet.",
        body: `${dry ? "We’ve copied and converted your content and rehearsed the move." : "We’re copying and converting your content."}${errors ? ` ${things} need fixing before we move it for real.` : ""}`,
      };
    if (checked && !errors)
      return { tone: "ok", title: "Your content is on the new site and has been checked.", body: "" };
    return {
      tone: errors ? "err" : "info",
      title: "Your content has moved to the new site.",
      body: errors ? `${things} still need fixing.` : "We’re checking it now.",
    };
  }
  if (unfinished)
    return {
      tone: "err",
      title: "An apply did not finish.",
      body: `The last load that wrote to the site ${real === "interrupted" ? "stopped part-way" : "ended with errors"}, so the new site may be partly written.${dry ? " A dry run has run since." : ""}${errors ? ` ${things}.` : ""}`,
    };
  if (written && dry)
    return {
      tone: errors ? "err" : "dry",
      title: "Last load was a dry run; an earlier load wrote to the site.",
      body: errors ? `${things}.` : "No open errors.",
    };
  if (errors)
    return {
      tone: "err",
      title: written
        ? "Loaded, with open errors."
        : "Not ready to apply. Nothing has been written to the new site.",
      body: `${things}.${dry && verify?.state === "skipped" ? " Load has only been dry-run, so verify hasn’t run either." : ""}`,
    };
  if (!written)
    return {
      tone: dry ? "dry" : "info",
      title: "Nothing has been written to the new site.",
      body: dry ? "Load ran as a dry run with no open errors." : "Load hasn’t run yet.",
    };
  if (checked)
    return {
      tone: verify?.state === "clean" ? "ok" : "warn",
      title: verify?.state === "clean" ? "Loaded and verified." : "Loaded and verified, with warnings.",
      body: "No open errors.",
    };
  return {
    tone: "info",
    title: "Loaded, not yet verified.",
    body: verify?.stale ? `Verify is stale: ${verify.stale}.` : "Verify hasn’t run since the load.",
  };
}

/** The page's one next action: what to do, why, and a button. */
export type NextStep = { lead?: string; title: string; body?: ReactNode; action?: ReactNode };

/** The status region: the site's state as the headline, the next step as its action line. */
function StatusRegion({
  state,
  next,
}: {
  state: { tone: Tone; title: string; body: ReactNode };
  next?: NextStep | null;
}) {
  return (
    <Banner tone={state.tone} title={state.title} aside={next?.action}>
      {state.body || next ? (
        <span className="flex flex-col gap-1">
          {state.body && <span>{state.body}</span>}
          {next && (
            <span className="text-foreground">
              <b className="font-semibold">{next.lead ?? "Next"}:</b> {next.title}
              {next.body ? <span className="text-foreground/80"> {next.body}</span> : null}
            </span>
          )}
        </span>
      ) : undefined}
    </Banner>
  );
}

/** "v1 · pushed 22 Dec 2026, 00:16 UTC · porter 2.1.0 · doesn’t update live": said once per page. */
export function versionLine(snap: Snapshot, audience: "staff" | "client" | "share") {
  const fresh = notRun(snap);
  return [
    `v${snap.version.number}`,
    `${fresh ? "set up" : "pushed"} ${fmtDateTime(snap.version.createdAt)}`,
    audience !== "client" && snap.version.porterVersion ? `porter ${snap.version.porterVersion}` : null,
    fresh ? "not run yet" : "doesn’t update live",
  ]
    .filter(Boolean)
    .join(" · ");
}

const humanReport = (r: string) => {
  if (REPORT_INFO[r]) return REPORT_INFO[r].title;
  const base = r.replace(/\.(html|json)$/, "").replace(/[-_]+/g, " ");
  return base.charAt(0).toUpperCase() + base.slice(1);
};

const linkCls =
  "rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring";

/**
 * Pipeline state, issue counts, coverage and reports for the latest version. Two columns once the content is
 * ≥1500px wide: the work (status, pipeline, runs, issues) and a rail (URLs, reports, `rail`).
 * `audience: "client"` gets plain-English copy and no per-kind breakdown; nobody gets issue messages here.
 */
export function Overview({
  snap,
  reportBase,
  audience,
  issuesHref,
  urlsHref,
  runs,
  next,
  rail,
  showVersion = true,
  rerunHref,
}: {
  snap: Snapshot;
  reportBase: string;
  audience: "staff" | "client" | "share";
  issuesHref?: string;
  urlsHref?: string;
  /** Staff: the runs card, right under the pipeline. */
  runs?: ReactNode;
  /** Staff: the next step, shown as the status region's action line. */
  next?: NextStep | null;
  /** Extra panels for the side rail (e.g. activity). */
  rail?: ReactNode;
  /** false when the page title already says which version this is. */
  showVersion?: boolean;
  /** Staff: a link that pre-selects these stages in the run form. */
  rerunHref?: (stages: string[]) => string;
}) {
  const plain = audience === "client";
  // Set up on the hub and never run: there is nothing but porter.toml yet.
  const fresh = notRun(snap);
  const o = overview(snap.dir, snap.version.summary);
  const reports = listReports(snap.dir);
  const sev = (s: string) =>
    (o.issueCounts ?? []).filter((c) => c.severity === s).reduce((a, c) => a + c.n, 0);
  const kinds = new Map<string, { error: number; warning: number; info: number }>();
  for (const c of o.issueCounts ?? []) {
    const k = kinds.get(c.kind) ?? { error: 0, warning: 0, info: 0 };
    if (c.severity in k) k[c.severity as keyof typeof k] += c.n;
    kinds.set(c.kind, k);
  }
  const kindRows = [...kinds].sort(
    ([a, x], [b, y]) => y.error - x.error || y.warning - x.warning || y.info - x.info || a.localeCompare(b),
  );
  const links = !plain && !!issuesHref;
  const issueLink = (params: Record<string, string>) => withQuery(issuesHref ?? "", params);
  const views = o.views ?? (fresh ? NOT_RUN : null);
  const stale = views ? staleSummary(views, plain) : null;
  const state = fresh
    ? {
        tone: "info" as Tone,
        title: plain ? "Your Umi team hasn’t run this project yet." : "Set up, not run yet.",
        body: plain ? "" : "Results show here once it runs on the hub.",
      }
    : o.views
      ? siteState(o.views, o.writes, sev("error"), plain)
      : null;

  const status = state ? <StatusRegion state={state} next={next} /> : null;

  const pipeline = (
    <Section title="Pipeline" flush>
      {views === null ? (
        <p className="m-0 border-t px-4 py-3">{NA}</p>
      ) : (
        <Pipeline
          views={views}
          plain={plain}
          stageHref={links && audience === "staff" ? (st) => issueLink({ stage: st }) : undefined}
          footer={
            stale && (
              <p className="m-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <span>
                  <span aria-hidden="true" className="mr-1.5 text-muted-foreground">
                    ↻
                  </span>
                  {stale.text}
                </span>
                {rerunHref && (
                  <Link href={rerunHref(stale.stages)} className={cn(linkCls, "font-medium text-primary")}>
                    Re-run {stale.stages.length === 1 ? "it" : "them"}
                  </Link>
                )}
              </p>
            )
          }
        />
      )}
    </Section>
  );

  const total = sev("error") + sev("warning") + sev("info");
  const issues = fresh ? null : (
    <Section
      title={plain ? "What’s been found" : "Open issues"}
      action={
        links ? (
          <Link href={issuesHref ?? ""} className={cn(linkCls, "text-sm font-medium text-primary")}>
            All issues
          </Link>
        ) : undefined
      }
      flush
    >
      {o.issueCounts === null ? (
        <p className="m-0 px-4 pb-4">{NA}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 pb-3">
            {(
              [
                ["error", plain ? "to fix" : "errors"],
                ["warning", plain ? "to review" : "warnings"],
                ["info", "info"],
              ] as const
            ).map(([s, label]) => {
              const inner = (
                <>
                  <SevDot severity={s} className="size-3" />
                  <span className={cn("text-lg font-semibold tabular-nums", sevLook(s).text)}>
                    {fmtNum(sev(s))}
                  </span>
                  <span className="text-muted-foreground">{label}</span>
                </>
              );
              return links ? (
                <Link
                  key={s}
                  href={issueLink({ severity: s })}
                  className={cn(
                    linkCls,
                    "flex items-center gap-2 py-1 hover:no-underline [&:hover>span:last-child]:underline",
                  )}
                >
                  {inner}
                </Link>
              ) : (
                <span key={s} className="flex items-center gap-2 py-1">
                  {inner}
                </span>
              );
            })}
          </div>
          {total > 0 && (
            <div
              className="mx-4 mb-4 flex h-1.5 overflow-hidden rounded-full bg-muted"
              role="img"
              aria-label={`${fmtNum(sev("error"))} errors, ${fmtNum(sev("warning"))} warnings, ${fmtNum(sev("info"))} info`}
            >
              {(["error", "warning", "info"] as const).map((s) =>
                sev(s) ? (
                  <span
                    key={s}
                    className={cn(
                      "h-full min-w-1",
                      s === "error" ? "bg-err" : s === "warning" ? "bg-warn-fill" : "bg-muted-foreground/60",
                    )}
                    style={{ width: `${(100 * sev(s)) / total}%` }}
                  />
                ) : null,
              )}
            </div>
          )}
          {plain ? (
            <p className="m-0 border-t px-4 py-3 text-foreground/80">
              Your Umi team is working through these. Details stay with the team; you’ll see the counts drop
              as they’re fixed. Anything that needs your help will show up under Uploads.
            </p>
          ) : kindRows.length === 0 ? (
            <p className="m-0 border-t px-4 py-3 text-muted-foreground">No open issues.</p>
          ) : (
            <table className="w-full border-collapse text-sm tabular-nums">
              <thead>
                <tr className="border-t bg-muted/50 text-xs text-muted-foreground">
                  <th className="h-8 px-4 text-left font-medium">Kind</th>
                  <th className="w-24 px-4 text-right font-medium">Errors</th>
                  <th className="w-24 px-4 text-right font-medium">Warnings</th>
                  <th className="w-20 px-4 text-right font-medium max-sm:hidden">Info</th>
                </tr>
              </thead>
              <tbody>
                {kindRows.map(([kind, k]) => (
                  <tr key={kind} className="border-t transition-colors hover:bg-muted/40">
                    <td className="px-4 py-2">
                      {links ? (
                        <Link href={issueLink({ kind })} className={cn(linkCls, "font-medium")} title={kind}>
                          {kindLabel(kind)}
                        </Link>
                      ) : (
                        <span className="font-medium" title={kind}>
                          {kindLabel(kind)}
                        </span>
                      )}
                    </td>
                    {(["error", "warning", "info"] as const).map((s) => (
                      <td key={s} className={cn("px-4 py-2 text-right", s === "info" && "max-sm:hidden")}>
                        {k[s] === 0 ? (
                          <span className="text-muted-foreground/60">–</span>
                        ) : links ? (
                          <Link
                            href={issueLink({ kind, severity: s })}
                            className={cn(linkCls, "font-medium", sevLook(s).text)}
                          >
                            {fmtNum(k[s])}
                          </Link>
                        ) : (
                          <span className={cn("font-medium", sevLook(s).text)}>{fmtNum(k[s])}</span>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </Section>
  );

  const unmapped = o.coverage ? o.coverage.routes - o.coverage.mapped : 0;
  const coverage = fresh ? null : (
    <Section
      title={plain ? "Old web addresses" : "URLs"}
      action={
        !plain && urlsHref ? (
          <Link href={urlsHref} className={cn(linkCls, "text-sm font-medium text-primary")}>
            All URLs
          </Link>
        ) : undefined
      }
    >
      {o.coverage === null ? (
        <p className="m-0">{NA}</p>
      ) : (
        <div className="flex flex-col gap-2">
          <span className="tabular-nums">
            <b className="font-semibold">{fmtNum(o.coverage.mapped)}</b>
            <span className="text-muted-foreground"> of {fmtNum(o.coverage.routes)} mapped</span>
          </span>
          <Progress
            aria-label="URLs mapped"
            value={o.coverage.routes ? (o.coverage.mapped / o.coverage.routes) * 100 : 0}
            className="[&_[data-slot=progress-indicator]]:bg-foreground/70"
          />
          <span className="text-xs text-muted-foreground">
            {unmapped === 0 ? (
              plain ? (
                "Every old address leads somewhere."
              ) : (
                "Every URL maps to migrated content."
              )
            ) : plain ? (
              `${fmtNum(unmapped)} old links don’t lead anywhere yet.`
            ) : urlsHref ? (
              <Link
                href={withQuery(urlsHref, { mapping: "unmapped" })}
                className={cn(linkCls, "text-primary")}
              >
                {plural(unmapped, "URL")} {unmapped === 1 ? "doesn’t" : "don’t"} map to migrated content
              </Link>
            ) : (
              `${plural(unmapped, "URL")} ${unmapped === 1 ? "doesn’t" : "don’t"} map to migrated content.`
            )}
          </span>
        </div>
      )}
    </Section>
  );

  const reportList = (
    <Section title="Reports" flush>
      {reports.length === 0 ? (
        <p className="m-0 border-t px-4 py-3 text-muted-foreground">No reports in this version.</p>
      ) : (
        <ul className="m-0 list-none p-0">
          {reports.map((r) => (
            <li key={r} className="border-t">
              <a
                href={`${reportBase}/${encodeURIComponent(r)}`}
                className="flex min-h-11 items-center gap-3 px-4 py-2 outline-none transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium">{humanReport(r)}</span>
                  {REPORT_INFO[r] && (
                    <span className="text-xs text-pretty text-muted-foreground">{REPORT_INFO[r].about}</span>
                  )}
                </span>
                <ChevronRightIcon className="size-4 flex-none text-muted-foreground" aria-hidden="true" />
              </a>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );

  const previews = reports
    .filter((r) => r.endsWith(".html"))
    .map((r) => (
      <Section key={r} title={humanReport(r)} aside={`${r} · sandboxed: no scripts, no network`} flush>
        <iframe
          title={r}
          sandbox=""
          src={`${reportBase}/${encodeURIComponent(r)}`}
          className="block h-[480px] w-full border-0 border-t bg-white"
        />
      </Section>
    ));

  return (
    <div className="@container/ov flex flex-col gap-6">
      {showVersion && (
        <p className="m-0 text-sm text-muted-foreground tabular-nums">
          {versionLine(snap, audience)}
          {/* Push messages are internal notes: staff only, never on a share link. */}
          {audience === "staff" && snap.version.message && <> · “{snap.version.message}”</>}
        </p>
      )}
      <div className="grid grid-cols-1 items-start gap-6 @min-[1500px]/ov:grid-cols-[minmax(0,1fr)_minmax(360px,440px)]">
        <div className="flex min-w-0 flex-col gap-6">
          {status}
          {pipeline}
          {runs}
          {issues}
          {previews}
        </div>
        <div className="grid min-w-0 grid-cols-1 items-start gap-6 @min-[900px]/ov:grid-cols-2 @min-[1500px]/ov:grid-cols-1">
          {coverage}
          {!fresh && reportList}
          {rail}
        </div>
      </div>
    </div>
  );
}

/** A table card: toolbar on top, the table, pagination at the bottom. */
function TableCard({
  toolbar,
  head,
  children,
  footer,
}: {
  toolbar: ReactNode;
  /** A line above the table: the count. */
  head?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <Card className="min-w-0 gap-0 py-0 text-sm">
      <div className="p-3">{toolbar}</div>
      {head && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-4 py-2.5 text-sm text-muted-foreground tabular-nums">
          {head}
        </div>
      )}
      <div className="min-w-0 border-t">{children}</div>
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
        <tr key={`g:${r.group}`} className="bg-muted/50">
          <td colSpan={cols} data-wide className="py-1.5! text-xs font-semibold">
            {label(r.group)}
          </td>
        </tr>,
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

/** Two links that switch between the grouped triage list and every row. */
function ViewSwitch({ current, href }: { current: "groups" | "all"; href: (v: "groups" | "all") => string }) {
  const item = (v: "groups" | "all", label: string) => (
    <Link
      href={href(v)}
      aria-current={v === current ? "page" : undefined}
      className={cn(
        "press flex h-full items-center px-3 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        v === current
          ? "bg-muted font-medium text-foreground"
          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
      )}
    >
      {label}
    </Link>
  );
  return (
    <nav
      aria-label="Issues view"
      className="flex h-8 items-stretch overflow-hidden rounded-md border text-sm"
    >
      {item("groups", "Grouped")}
      <span className="w-px bg-border" />
      {item("all", "All rows")}
    </nav>
  );
}

/** An issue's resolution; one made on the hub that the next run will apply shows in place of porter's. */
function IssueResolution({
  value,
  pending,
}: {
  value: string;
  pending?: { resolution: string; note: string };
}) {
  if (!pending) return <Resolution value={value} />;
  return (
    <span title={pending.note}>
      <Resolution value={pending.resolution} />
      <span className="ml-1 text-xs text-muted-foreground">(next run)</span>
    </span>
  );
}

const sevOrder = (s: string) => (s === "error" ? 0 : s === "warning" ? 1 : 2);

export function IssuesView({
  snap,
  page,
  base,
  full,
  filter = {},
  view,
  pending,
  actions,
}: {
  snap: Snapshot;
  page: number;
  base: string;
  full: boolean;
  filter?: IssueFilter;
  /** Staff: "all" for the flat paged list; the default is grouped triage. */
  view?: "groups" | "all";
  /** Resolutions made on the hub that the next run applies, by issue id (shown in place of porter's). */
  pending?: Map<string, { resolution: string; note: string }>;
  /** Per-row actions (staff who can edit). */
  actions?: (row: { id: string; sourceId: string | null; itemTitle: string | null }) => ReactNode;
}) {
  const p = issuesPage(snap.dir, page, full, filter);
  if (!p) return <Missing snap={snap} />;
  const triage = full && view !== "all";
  const params = {
    view: full && !triage ? "all" : undefined,
    status: full && filter.status === "all" ? "all" : undefined,
    kind: filter.kind?.join(","),
    severity: filter.severity?.join(","),
    stage: full ? filter.stage?.join(",") : undefined,
    q: full ? filter.q : undefined,
    group: triage ? undefined : filter.group,
  };
  const opts = (xs: { key: string; n: number }[], label: (k: string) => string) =>
    xs.map((x) => ({ value: x.key, label: label(x.key), count: x.n }));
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
    {
      key: "severity",
      label: "Severity",
      type: "enum",
      options: [...p.severities]
        .sort((a, b) => sevOrder(a.key) - sevOrder(b.key))
        .map((x) => ({ value: x.key, label: sevLook(x.key).word, count: x.n })),
    },
    { key: "kind", label: "Kind", type: "enum", options: opts(p.kinds, kindLabel) },
    ...(full
      ? [
          { key: "stage", label: "Stage", type: "enum" as const, options: opts(p.stages, stageLabel) },
          { key: "q", label: "Message", type: "text" as const, placeholder: "words…" },
        ]
      : []),
  ];
  const what = filter.status === "all" && full ? "issue" : "open issue";
  const switcher = full ? (
    <ViewSwitch
      current={triage ? "groups" : "all"}
      href={(v) =>
        withQuery(base, {
          ...params,
          view: v === "all" ? "all" : undefined,
          group: undefined,
          page: undefined,
        })
      }
    />
  ) : undefined;

  if (triage) {
    const g = issueGroups(snap.dir, filter);
    if (!g) return <Missing snap={snap} />;
    return (
      <TableCard
        toolbar={<FilterBar fields={fields} end={switcher} />}
        head={
          <>
            <span>
              <b className="font-semibold text-foreground">{fmtNum(g.total)}</b> {what}
              {g.total === 1 ? "" : "s"} in{" "}
              <b className="font-semibold text-foreground">{fmtNum(g.groups.length)}</b>{" "}
              {g.groups.length === 1 ? "group" : "groups"}
            </span>
            <span className="text-xs">Same kind and message; what differs per item reads “…”.</span>
          </>
        }
      >
        {g.total === 0 ? (
          <p className="m-0 p-4 text-muted-foreground">No issues match.</p>
        ) : (
          <ul className="m-0 list-none p-0">
            {g.groups.map((x) => (
              <li key={x.key} className="border-t first:border-t-0">
                <details className="accordion group/row" open={g.groups.length === 1}>
                  <summary
                    className={cn(
                      "grid min-h-11 cursor-pointer list-none items-baseline gap-x-4 gap-y-1 px-4 py-2.5 outline-none transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&::-webkit-details-marker]:hidden",
                      "grid-cols-[auto_1fr_auto] sm:grid-cols-[1rem_6.5rem_5rem_11rem_minmax(0,1fr)_9rem]",
                    )}
                  >
                    <ChevronRightIcon
                      className="size-4 self-center text-muted-foreground transition-transform group-open/row:rotate-90 motion-reduce:transition-none max-sm:hidden"
                      aria-hidden="true"
                    />
                    <SeverityTag severity={x.severity} />
                    <span className="text-right font-semibold tabular-nums sm:order-none">
                      <span className="text-muted-foreground">×</span>
                      {fmtNum(x.count)}
                    </span>
                    <span className="truncate font-medium max-sm:col-span-3" title={x.kind}>
                      {kindLabel(x.kind)}
                    </span>
                    <span className="min-w-0 [overflow-wrap:anywhere] text-foreground/90 max-sm:col-span-3">
                      {x.template}
                    </span>
                    <span className="truncate text-xs text-muted-foreground max-sm:col-span-3">
                      {x.stages.map(stageLabel).join(", ")}
                    </span>
                  </summary>
                  <div className="border-t bg-muted/20">
                    <table className={cn(STACK_TABLE, "[&_tbody_tr:first-child]:border-t-0")}>
                      <colgroup>
                        <col />
                        <col className="w-[26%]" />
                        <col className="w-28" />
                        <col className="w-40" />
                        {actions && <col className="w-16" />}
                      </colgroup>
                      <thead>
                        <tr>
                          <th>Message</th>
                          <th>Item</th>
                          <th>Stage</th>
                          <th>Resolution</th>
                          {actions && (
                            <th>
                              <span className="sr-only">Actions</span>
                            </th>
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {x.instances.map((r, i) => (
                          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed sample
                          <tr key={i}>
                            <td data-wide className="[overflow-wrap:anywhere]">
                              {r.message}
                            </td>
                            <td
                              data-hide={!r.itemTitle || undefined}
                              className="[overflow-wrap:anywhere] text-muted-foreground"
                            >
                              {r.itemTitle ?? "–"}
                            </td>
                            <td>{stageLabel(r.stage)}</td>
                            <td>
                              <IssueResolution pending={pending?.get(r.id)} value={r.resolution} />
                            </td>
                            {actions && (
                              <td className="max-sm:ml-auto sm:py-1 sm:text-right">{actions(r)}</td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="flex flex-wrap items-center gap-3 border-t px-4 py-2 text-xs text-muted-foreground">
                      <span>
                        {x.count > x.instances.length
                          ? `First ${fmtNum(x.instances.length)} of ${fmtNum(x.count)}.`
                          : `All ${fmtNum(x.count)}.`}
                      </span>
                      <Link
                        href={withQuery(base, {
                          ...params,
                          view: "all",
                          group: undefined,
                          kind: x.kind,
                          severity: x.severity,
                          stage: x.stages.length === 1 ? x.stages[0] : params.stage,
                        })}
                        className={cn(linkCls, "font-medium text-primary")}
                      >
                        See every {kindLabel(x.kind).toLowerCase()} {x.severity} row
                      </Link>
                    </div>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </TableCard>
    );
  }

  const byKind = filter.group === "kind";
  const cols = [
    { key: "severity", label: "Severity", w: "w-28" },
    ...(byKind ? [] : [{ key: "kind", label: "Kind", w: "w-44" }]),
    ...(full ? [{ key: "message", label: "Message", w: "" }] : []),
    { key: "item", label: "Item", w: full ? "w-[24%]" : "" },
    ...(full
      ? [
          { key: "stage", label: "Stage", w: "w-28" },
          { key: "resolution", label: "Resolution", w: "w-40" },
        ]
      : []),
    ...(full && actions
      ? [{ key: "actions", label: <span className="sr-only">Actions</span>, w: "w-16" }]
      : []),
  ];
  const groups = { kind: p.kinds, severity: p.severities, stage: p.stages };
  const groupName = (g: string) =>
    filter.group === "kind" ? kindLabel(g) : filter.group === "stage" ? stageLabel(g) : sevLook(g).word;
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
          end={switcher}
        />
      }
      head={
        <span>
          <b className="font-semibold text-foreground">{fmtNum(p.total)}</b> {what}
          {p.total === 1 ? "" : "s"}
          {p.pages > 1 &&
            ` · ${fmtNum((p.page - 1) * 100 + 1)}–${fmtNum(Math.min(p.page * 100, p.total))} shown`}
        </span>
      }
      footer={p.pages > 1 && <Pager base={base} p={p} params={params} />}
    >
      {p.total === 0 ? (
        <p className="m-0 p-4 text-muted-foreground">No issues match.</p>
      ) : (
        <table className={STACK_TABLE}>
          <colgroup>
            {cols.map((c) => (
              <col key={c.key} className={c.w} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {cols.map((c) => (
                <th key={c.key}>{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grouped(
              p.rows,
              cols.length,
              (g) => groupLabel(groupName(g), filter.group ? countOf(groups[filter.group], g) : undefined),
              (r, i) => (
                <tr key={i}>
                  <td>
                    <SeverityTag severity={r.severity} />
                  </td>
                  {!byKind && (
                    <td className="truncate font-medium" title={r.kind}>
                      {kindLabel(r.kind)}
                    </td>
                  )}
                  {full && (
                    <td data-wide className="[overflow-wrap:anywhere]">
                      {"message" in r ? r.message : ""}
                    </td>
                  )}
                  <td
                    data-wide={!full || undefined}
                    data-hide={!r.itemTitle || undefined}
                    className="[overflow-wrap:anywhere] text-muted-foreground"
                  >
                    {r.itemTitle ?? "–"}
                  </td>
                  {full && <td>{"stage" in r ? stageLabel(r.stage as string) : ""}</td>}
                  {full && (
                    <td>
                      <IssueResolution
                        pending={r.id ? pending?.get(r.id) : undefined}
                        value={r.resolution ?? ""}
                      />
                    </td>
                  )}
                  {full && actions && (
                    <td className="max-sm:ml-auto sm:py-1 sm:text-right">
                      {r.id && actions({ id: r.id, sourceId: r.sourceId ?? null, itemTitle: r.itemTitle })}
                    </td>
                  )}
                </tr>
              ),
            )}
          </tbody>
        </table>
      )}
    </TableCard>
  );
}

const STATUS_LABEL: Record<string, string> = {
  "2xx": "2xx OK",
  "3xx": "3xx Redirect",
  "4xx": "4xx Not found / gone",
  "5xx": "5xx Server error",
  none: "Not checked",
};

/** The URL fields and grouping, shared by the table and the structure views (same filters apply to both). */
export function urlFilterFields(counts: {
  counts: { mapped: number; unmapped: number };
  statuses: { key: string; n: number }[];
  targets: { key: string; n: number }[];
}): FilterField[] {
  const checked = counts.statuses.some((x) => x.key !== "none");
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
    ...(checked
      ? [
          {
            key: "status",
            label: "Old site status",
            type: "enum" as const,
            options: counts.statuses.map((x) => ({
              value: x.key,
              label: STATUS_LABEL[x.key] ?? x.key,
              count: x.n,
            })),
          },
        ]
      : []),
    {
      key: "target",
      label: "Maps to",
      type: "enum",
      options: counts.targets.map((x) => ({
        value: x.key,
        label: x.key === "none" ? "Nothing" : kindLabel(x.key),
        count: x.n,
      })),
    },
    { key: "q", label: "URL", type: "text", placeholder: "part of a URL…" },
  ];
}

/** Path (with query) of a URL on `origin`, else the URL as is. */
const pathOn = (url: string, origin: string | null) => {
  if (!origin || !url.startsWith(origin)) return url;
  return url.slice(origin.length) || "/";
};
const originOf = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};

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
  const checked = p.statuses.some((x) => x.key !== "none");
  // One old site: show its origin once and paths in the rows.
  const origins = new Set(p.rows.map((r) => originOf(r.url)));
  const origin = origins.size === 1 ? ([...origins][0] ?? null) : null;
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
    filter.group === "status" ? (
      (STATUS_LABEL[g] ?? g)
    ) : filter.group === "mapping" ? (
      g === "mapped" ? (
        "Mapped"
      ) : (
        "Not mapped"
      )
    ) : (
      <span className="font-mono">/{g === "(home)" ? "" : g}</span>
    );
  const cols = 3 + (checked ? 1 : 0);
  return (
    <TableCard
      toolbar={
        <FilterBar
          fields={urlFilterFields(p)}
          group={{
            options: [
              { value: "section", label: "Section" },
              ...(checked ? [{ value: "status", label: "Old site status" }] : []),
              { value: "mapping", label: "Mapping" },
            ],
          }}
          end={end}
        />
      }
      head={
        <>
          <span>
            <b className="font-semibold text-foreground">{fmtNum(p.total)}</b>{" "}
            {p.total === 1 ? "URL" : "URLs"}
            {p.counts.unmapped > 0 && !filter.mapping?.length && (
              <>
                {" · "}
                <Link
                  href={withQuery(base, { ...params, mapping: "unmapped" })}
                  className={cn(linkCls, "text-err")}
                >
                  {fmtNum(p.counts.unmapped)} not mapped
                </Link>
              </>
            )}
          </span>
          {origin && (
            <span>
              Old site <span className="font-mono text-xs text-foreground">{origin}</span>
            </span>
          )}
        </>
      }
      footer={p.pages > 1 && <Pager base={base} p={p} params={params} />}
    >
      {p.total === 0 ? (
        <p className="m-0 p-4 text-muted-foreground">No URLs match.</p>
      ) : (
        <table className={STACK_TABLE}>
          <colgroup>
            <col className="w-[38%]" />
            <col />
            <col className="w-36" />
            {checked && <col className="w-28" />}
          </colgroup>
          <thead>
            <tr>
              <th>Old path</th>
              <th>New path</th>
              <th>Redirect</th>
              {checked && <th>Old site status</th>}
            </tr>
          </thead>
          <tbody>
            {grouped(
              p.rows,
              cols,
              (g) => groupLabel(groupName(g), groupCount(g)),
              (r, i) => {
                const old = pathOn(r.url, origin);
                const next = r.targetPath;
                const same = !!next && (next === old || `${next}/` === old || next === `${old}/`);
                return (
                  <tr key={i}>
                    <td data-wide className="font-mono text-xs break-all" title={r.url}>
                      {old}
                      {r.errors > 0 && (
                        <span className="ml-2 inline-flex items-center gap-1 font-sans text-xs font-medium whitespace-nowrap text-err">
                          <SevDot severity="error" className="size-2" />
                          {plural(r.errors, "open error")}
                        </span>
                      )}
                    </td>
                    <td data-wide className="[overflow-wrap:anywhere]">
                      {r.target === "none" ? (
                        <span className="text-muted-foreground">–</span>
                      ) : (
                        <span className="flex flex-col gap-0.5">
                          {next ? (
                            <span
                              className={cn("font-mono text-xs break-all", same && "text-muted-foreground")}
                            >
                              {next}
                            </span>
                          ) : (
                            <span className="text-warn">No new path</span>
                          )}
                          <span className="text-xs text-muted-foreground">
                            {kindLabel(r.target)}
                            {r.targetTitle ? <> · {r.targetTitle}</> : null}
                          </span>
                        </span>
                      )}
                    </td>
                    <td>
                      {r.target === "none" ? (
                        <span className="inline-flex items-center gap-1.5 font-medium text-err">
                          <SevDot severity="error" className="size-2" />
                          Not mapped
                        </span>
                      ) : !next ? (
                        <span className="text-muted-foreground">–</span>
                      ) : same ? (
                        <span className="text-muted-foreground">Same path</span>
                      ) : (
                        <span>Redirects</span>
                      )}
                    </td>
                    {checked && (
                      <td className="tabular-nums">
                        {r.status ?? <span className="text-muted-foreground">–</span>}
                      </td>
                    )}
                  </tr>
                );
              },
            )}
          </tbody>
        </table>
      )}
    </TableCard>
  );
}
