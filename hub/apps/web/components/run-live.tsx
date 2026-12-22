"use client";
import { ChevronRightIcon, CopyIcon, DownloadIcon, RotateCwIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import { Banner, type Tone } from "@/components/porter/banner";
import { Chip } from "@/components/porter/chip";
import { PageTitle } from "@/components/porter/frame";
import { SeverityTag } from "@/components/porter/severity";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { fmtDateTime } from "@/lib/format";
import { kindLabel } from "@/lib/issue-kinds";
import {
  type Ev,
  fmtDuration,
  type IssueGroup,
  RunDigest,
  runTitle,
  type StageLive,
  stageChip,
  stageLabel,
  summaryText,
} from "@/lib/run-log";
import { isDryRun, runLook } from "@/lib/run-look";
import type { RunJson } from "@/lib/runs";
import { PIPELINE } from "@/lib/stage-state";
import { cn } from "@/lib/utils";

const TERMINAL = ["finished", "failed", "cancelled"];
/** After this long without output, the page says so and what it may mean. */
const QUIET_MS = 60_000;
/** Groups shown before "Show all": errors sort first, so the biggest problems are always in view. */
const GROUP_CAP = 12;
const LVL_CLASS = {
  info: "text-neutral-300",
  warn: "text-amber-300",
  error: "text-red-400 font-medium",
} as const;

type Secret = { name: string; where: string; optional: boolean; set: boolean };
type Next = { tone: Tone; title: string; body?: ReactNode; actions?: ReactNode };

const ms = (d: Date | string | null | undefined) => (d ? new Date(d).getTime() : null);
const num = (n: number) => n.toLocaleString("en-GB");
const plural = (n: number, w: string) => `${num(n)} ${w}${n === 1 ? "" : "s"}`;
const linkCls = cn(buttonVariants({ variant: "outline" }));
const textLink = "font-medium text-primary underline-offset-4 hover:underline";

/** A failed request as a sentence with what to do next. */
function failure(what: string, status: number, msg?: string) {
  if (status === 0) return `Couldn’t ${what}: the hub didn’t answer. Check your connection, then try again.`;
  if (status === 403) return `You can’t ${what}: your role doesn’t allow it. Ask a project owner.`;
  if (status === 409)
    return `Couldn’t ${what}: ${msg ?? "another run is in progress"}. Reload the page to see where it is.`;
  const why = msg ? `: ${msg.replace(/\.$/, "")}` : "";
  return `Couldn’t ${what}${why}. Reload the page and try again.`;
}

export function RunLive({
  slug,
  initial,
  canRun,
  canSecrets,
  secrets,
  renderedAt,
}: {
  slug: string;
  initial: RunJson;
  /** The server's clock when it rendered the page, so the first client render shows the same elapsed time. */
  renderedAt: number;
  canRun: boolean;
  canSecrets: boolean;
  /** Run secrets the latest porter.toml names, with whether each is set. */
  secrets: Secret[];
}) {
  const router = useRouter();
  const [run, setRun] = useState(initial);
  const digest = useRef(new RunDigest()).current;
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [now, setNow] = useState(renderedAt);
  const [error, setError] = useState<string | null>(null);
  const [lost, setLost] = useState(false);
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [allGroups, setAllGroups] = useState(false);
  const over = TERMINAL.includes(run.state);
  // A finished run replays every stored event before the server's end: until then the page is catching up.
  const ended = digest.ended;
  const replaying = over && !ended;

  useEffect(() => {
    // A replay can be tens of thousands of events: fold them all, draw at most once a frame.
    let frame = 0;
    const schedule = () => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          redraw();
        });
    };
    const es = new EventSource(`/api/projects/${slug}/runs/${initial.id}/events?at=1`);
    es.onopen = () => setLost(false);
    es.onerror = () => setLost(true); // EventSource reconnects by itself, resuming after Last-Event-ID
    es.onmessage = (m) => {
      digest.add(JSON.parse(m.data) as Ev);
      schedule();
    };
    es.addEventListener("end", (m) => {
      digest.end();
      setRun(JSON.parse((m as MessageEvent).data) as RunJson);
      setLost(false);
      redraw();
      es.close(); // otherwise EventSource reconnects
    });
    return () => {
      es.close();
      cancelAnimationFrame(frame);
    };
  }, [slug, initial.id, digest]);

  // Elapsed times and "last output" tick while the run is going.
  useEffect(() => {
    if (over) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [over]);

  async function post(what: string, url: string, body?: object) {
    setBusy(true);
    setError(null);
    const res = await fetch(url, {
      method: "POST",
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    }).catch(() => ({ ok: false, status: 0, json: async () => ({}) }));
    const json = (await res.json().catch(() => ({}))) as RunJson & { error?: string };
    setBusy(false);
    if (!res.ok) setError(failure(what, res.status, json.error));
    return res.ok ? json : null;
  }
  const cancel = async () => {
    const r = await post("cancel the run", `/api/projects/${slug}/runs/${run.id}/cancel`);
    setConfirmCancel(false);
    if (r) setRun(r);
  };
  const again = async () => {
    const r = await post("start a new run", `/api/projects/${slug}/runs`, {
      stages: run.stages,
      apply: false,
    });
    if (r) router.push(`/p/${slug}/runs/${r.id}`);
  };

  const stages = digest.stages;
  const summaries = Object.values(stages).flatMap((s) => (s.summary ? [s.summary] : []));
  const look = runLook(run, ended ? summaries : undefined);
  const planned =
    run.stages === "all" ? [...PIPELINE] : run.stages.map((s) => (s === "schema-check" ? "schema" : s));
  const names = [...new Set([...planned, ...Object.keys(stages)])];
  const groups = digest.sortedGroups();
  const issueTotal = groups.reduce((a, g) => a + g.count, 0);
  const errorGroups = groups.filter((g) => g.severity === "error");
  const missing = secrets.filter((s) => !s.set && !s.optional);
  const resultV = run.result_version ?? digest.resultVersion;
  const startedAt = ms(run.started_at);
  const quietFor = now - (digest.lastAt ?? startedAt ?? now);
  const canAgain = canRun && !run.apply && over;
  const secretsHref = `/p/${slug}/settings?tab=secrets`;
  const chipCtx = { ended, dryRun: isDryRun(run), apply: run.apply };

  const elapsed = (s: StageLive | undefined) => {
    if (!s?.startedAt) return null;
    const end = s.endedAt ?? (over ? (ms(run.finished_at) ?? s.startedAt) : now);
    return fmtDuration(end - s.startedAt);
  };

  // What happened, in a sentence, and what to do about it. Only once the replay has caught up.
  const next = ((): Next | null => {
    if (!ended) return null;
    const issuesLink = (q: string, label: string) => (
      <Link href={`/p/${slug}/issues${q}`} className={linkCls}>
        {label}
      </Link>
    );
    if (run.state === "failed")
      return {
        tone: "err",
        title: "The run couldn’t finish.",
        body: (
          <>
            {run.error && <span className="block font-mono text-xs break-words">{run.error}</span>}
            {missing.length > 0
              ? `porter.toml needs ${missing.map((s) => s.name).join(", ")}, which ${missing.length === 1 ? "isn’t" : "aren’t"} set as run secrets. That’s the likely cause: add ${missing.length === 1 ? "it" : "them"}, then run again.`
              : "The output (stderr and the log) shows where it stopped. Fix the cause, then run again."}
          </>
        ),
        actions:
          missing.length > 0 && canSecrets ? (
            <Link href={secretsHref} className={linkCls}>
              Add run secrets
            </Link>
          ) : (
            <Link href={`/p/${slug}/setup`} className={linkCls}>
              Check setup
            </Link>
          ),
      };
    if (run.state === "cancelled")
      return {
        tone: "int",
        title: run.started_at ? "Cancelled before it finished." : "Cancelled before it started.",
        body: run.started_at
          ? "Stages that finished keep their results; nothing after the one it stopped in ran."
          : "Nothing ran, so nothing changed.",
      };
    if (look.state === "errors")
      return {
        tone: "err",
        title: errorGroups.length
          ? `Finished with ${plural(
              errorGroups.reduce((a, g) => a + g.count, 0),
              "error",
            )} of ${plural(errorGroups.length, "kind")}.`
          : "Finished with error issues.",
        body: `They’re grouped under Issues, biggest first. Fix the cause (the source, the mapping or Setup), then run again.${resultV != null ? ` The result was saved as v${resultV}.` : ""}`,
        actions: issuesLink("?severity=error", "Open errors in Issues"),
      };
    if (look.state === "interrupted")
      return { tone: "int", title: "Interrupted.", body: "Run again to carry on." };
    if (look.state === "dry-run")
      return {
        tone: "dry",
        title: "Finished. Nothing was written: load ran as a dry run.",
        body: "If the counts and issues look right, apply load from the project overview.",
        actions: (
          <Link href={`/p/${slug}#runs`} className={linkCls}>
            Apply from the overview
          </Link>
        ),
      };
    const review = (
      <>
        {issuesLink("", "Review issues")}
        <Link href={`/p/${slug}/urls`} className={linkCls}>
          Check URLs
        </Link>
      </>
    );
    if (look.state === "warnings")
      return {
        tone: "warn",
        title: "Finished, with warnings.",
        body: "Review the warnings and URLs, then share the result.",
        actions: review,
      };
    if (look.state === "clean")
      return {
        tone: "ok",
        title: "Finished clean.",
        body: "Review the URLs, then share the result.",
        actions: review,
      };
    return { tone: "info", title: "Finished.", actions: review };
  })();

  function copyLog() {
    const shown = digest.tail(onlyProblems);
    const head = [
      `Porter run ${run.id} (${slug}) · ${run.state}${run.exit_code != null ? ` · exit ${run.exit_code}` : ""}`,
      `${run.stages === "all" ? "porter run" : run.stages.join(", ")}${isDryRun(run) ? " (dry run)" : run.apply ? " (apply)" : ""} · on v${run.base_version}${resultV != null ? ` · result v${resultV}` : ""}`,
      run.error ? `error: ${run.error}` : null,
      ...groups.slice(0, 10).map((g) => `${num(g.count)}× [${g.severity}] ${g.kind}: ${g.template}`),
      onlyProblems ? "(warnings and errors only)" : null,
    ].filter(Boolean);
    navigator.clipboard?.writeText([...head, "", ...shown.map((l) => l.text)].join("\n")).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      },
      () => setError("Couldn’t copy the log: the browser blocked the clipboard. Use Download instead."),
    );
  }

  const shown = digest.tail(onlyProblems);
  const status = replaying ? (
    `Reading the run’s events… ${num(digest.events)} so far.`
  ) : over ? (
    "Counts are per item; errors are issues porter opened."
  ) : (
    <span className={cn(quietFor > QUIET_MS && "text-warn")}>
      {digest.events === 0
        ? run.state === "queued"
          ? "Queued: waiting for the worker to pick it up."
          : "Connecting to the log…"
        : `Last output ${fmtDuration(quietFor)} ago.`}
      {quietFor > QUIET_MS &&
        digest.events > 0 &&
        " Some steps go quiet for a while (analyse on a big site, large downloads). The hub still has the run as running; if it stays quiet much longer, cancel it and check the log."}
    </span>
  );

  return (
    <div className="@container flex flex-col gap-6">
      <PageTitle
        title={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {runTitle(run)}
            {replaying ? (
              <Skeleton className="h-6 w-32" />
            ) : look.state ? (
              <Chip state={look.state} label={look.label} />
            ) : (
              <span className="text-base font-normal text-muted-foreground">{look.label}</span>
            )}
          </span>
        }
        sub={
          <span className="tabular-nums">
            {run.stages === "all" ? "All stages" : run.stages.map(stageLabel).join(", ")}
            {isDryRun(run) ? ", load as a dry run" : run.apply ? ", applied" : ""} · on v{run.base_version}
            {resultV != null && (
              <>
                {" → "}
                <Link href={`/p/${slug}`} className={textLink}>
                  v{resultV}
                </Link>
              </>
            )}
            {startedAt != null &&
              ` · ${over ? "took" : "running for"} ${fmtDuration((over ? (ms(run.finished_at) ?? now) : now) - startedAt)}`}
            {run.exit_code != null && ` · exit code ${run.exit_code}`}
            {run.cancel_requested && !over && " · stopping…"}
            {" · "}
            <span
              className="font-mono text-xs"
              title={`Run ${run.id}, queued ${fmtDateTime(new Date(run.created_at))}`}
            >
              {run.id.slice(0, 8)}
            </span>
          </span>
        }
        actions={
          <>
            {canRun &&
              !over &&
              !run.cancel_requested &&
              (confirmCancel ? (
                <span className="flex animate-enter flex-wrap items-center gap-2">
                  <span className="text-sm text-muted-foreground">Stop this run?</span>
                  <Button variant="destructive" onClick={cancel} disabled={busy}>
                    {busy ? "Stopping…" : "Stop run"}
                  </Button>
                  <Button variant="outline" onClick={() => setConfirmCancel(false)} disabled={busy} autoFocus>
                    Keep running
                  </Button>
                </span>
              ) : (
                <Button variant="outline" onClick={() => setConfirmCancel(true)}>
                  Cancel run
                </Button>
              ))}
            {canAgain && (
              <Button variant="outline" onClick={again} disabled={busy}>
                <RotateCwIcon data-icon="inline-start" />
                {busy ? "Starting…" : "Run again"}
              </Button>
            )}
          </>
        }
      />
      {error && <Banner tone="err" role="alert" title={error} />}
      {next && (
        <Banner
          tone={next.tone}
          title={next.title}
          aside={next.actions && <span className="flex flex-wrap gap-2">{next.actions}</span>}
        >
          {next.body}
        </Banner>
      )}
      {!over && missing.length > 0 && (
        <Banner
          tone="warn"
          title={`Missing run secret${missing.length === 1 ? "" : "s"}: ${missing.map((s) => s.name).join(", ")}`}
          aside={
            canSecrets && (
              <Link href={secretsHref} className={linkCls}>
                Add run secrets
              </Link>
            )
          }
        >
          porter.toml names {missing.length === 1 ? "it" : "them"}, so the stage that reads{" "}
          {missing.length === 1 ? "it" : "them"} will fail.
        </Banner>
      )}

      {/*
        Wide (≥1500px of content): stage rail | grouped issues | live output, side by side.
        Medium (≥1000px): rail | issues, output below. Narrow: one column.
      */}
      <div className="grid items-start gap-6 @min-[1000px]:grid-cols-[minmax(300px,360px)_minmax(0,1fr)] @min-[1500px]:grid-cols-[minmax(320px,380px)_minmax(0,1fr)_minmax(0,1fr)]">
        <Card className="@container/stages min-w-0 gap-3 text-sm @min-[1000px]:sticky @min-[1000px]:top-[4.5rem]">
          <CardHeader>
            <CardTitle className="text-base font-semibold">Stages</CardTitle>
            <CardDescription className="text-sm" aria-live="polite">
              {status}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="m-0 flex list-none flex-col p-0">
              {names.map((name) => (
                <StageRow
                  key={name}
                  name={name}
                  s={replaying ? undefined : stages[name]}
                  chip={replaying ? null : stageChip(stages[name], name, chipCtx)}
                  time={replaying ? null : elapsed(stages[name])}
                />
              ))}
            </ol>
          </CardContent>
        </Card>

        <Card className="@container/issues min-w-0 gap-3 text-sm">
          <CardHeader>
            <CardTitle className="text-base font-semibold">
              {replaying
                ? "Issues"
                : groups.length
                  ? `${plural(issueTotal, "issue")} in ${plural(groups.length, "group")}`
                  : "Issues"}
            </CardTitle>
            <CardDescription className="text-sm">
              {replaying
                ? "Grouping issues…"
                : groups.length
                  ? "Issues with the same kind and message are grouped; what differs per item is shown as “…”."
                  : over
                    ? "This run opened no issues."
                    : "None so far. Issues appear here, grouped, as porter opens them."}
            </CardDescription>
            {ended && groups.length > 0 && (
              <CardAction>
                <Link href={`/p/${slug}/issues`} className={cn(textLink, "text-sm")}>
                  All issues
                </Link>
              </CardAction>
            )}
          </CardHeader>
          {(replaying || groups.length > 0 || digest.stderr || digest.notes.length > 0) && (
            <CardContent className="flex flex-col gap-3">
              {digest.notes.map((n) => (
                <p key={n} className="m-0 text-warn">
                  {n}
                </p>
              ))}
              {digest.stderr && (
                <pre className="m-0 max-h-60 overflow-auto rounded-md bg-neutral-950 p-3 font-mono text-xs whitespace-pre-wrap text-amber-300">
                  {digest.stderr}
                </pre>
              )}
              {replaying ? (
                <div className="flex flex-col gap-3" aria-hidden="true">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="flex items-center gap-3">
                      <Skeleton className="h-6 w-20" />
                      <Skeleton className="h-4 flex-1" />
                      <Skeleton className="h-6 w-14" />
                    </div>
                  ))}
                </div>
              ) : (
                groups.length > 0 && (
                  <>
                    <ul className="m-0 flex list-none flex-col p-0">
                      {(allGroups ? groups : groups.slice(0, GROUP_CAP)).map((g) => (
                        <GroupRow key={g.key} g={g} slug={slug} linkable={ended} />
                      ))}
                    </ul>
                    {groups.length > GROUP_CAP && (
                      <Button
                        variant="outline"
                        className="self-start"
                        onClick={() => setAllGroups((v) => !v)}
                      >
                        {allGroups ? "Show fewer" : `Show all ${num(groups.length)} groups`}
                      </Button>
                    )}
                  </>
                )
              )}
            </CardContent>
          )}
        </Card>

        <Output
          className="@min-[1000px]:col-span-2 @min-[1500px]:sticky @min-[1500px]:top-[4.5rem] @min-[1500px]:col-span-1 @min-[1500px]:h-[calc(100dvh-6rem)]"
          lines={digest.lines}
          shown={shown}
          over={over}
          replaying={replaying}
          lost={lost && !over}
          onlyProblems={onlyProblems}
          setOnlyProblems={setOnlyProblems}
          copied={copied}
          onCopy={copyLog}
          download={`/api/projects/${slug}/runs/${run.id}/log`}
        />
      </div>
    </div>
  );
}

function StageRow({
  name,
  s,
  chip,
  time,
}: {
  name: string;
  s: StageLive | undefined;
  /** null while a finished run's events are still being read: a skeleton, not a guess. */
  chip: ReturnType<typeof stageChip> | null;
  time: string | null;
}) {
  return (
    // Two lines in the rail and on phones (name · chip · time, then counts); one line when the card is wide.
    <li className="grid min-h-11 grid-cols-[5.5rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-t py-2.5 first:border-t-0 @min-[640px]/stages:grid-cols-[7rem_10rem_minmax(0,1fr)_auto]">
      <span className="font-medium">{stageLabel(name)}</span>
      <span className="min-w-0">
        {chip ? <Chip state={chip.state} label={chip.label} /> : <Skeleton className="h-6 w-20" />}
      </span>
      <span className="col-span-3 min-w-0 text-muted-foreground tabular-nums empty:hidden @min-[640px]/stages:col-span-1 @min-[640px]/stages:col-start-3 @min-[640px]/stages:row-start-1">
        {chip === null ? (
          <Skeleton className="h-4 w-2/3" />
        ) : s?.summary ? (
          summaryText(s.summary)
        ) : s?.status === "running" && s.total ? (
          <Progress
            value={(s.done / s.total) * 100}
            aria-label={`${stageLabel(name)} progress`}
            className="flex-nowrap items-center [&_[data-slot=progress-track]]:flex-1"
          >
            <span className="shrink-0 text-xs">
              {num(s.done)}/{num(s.total)} {s.label}
            </span>
          </Progress>
        ) : s?.status === "running" ? (
          `${s.done ? `${num(s.done)} ` : ""}${s.label || "working…"}`
        ) : null}
      </span>
      <span className="col-start-3 row-start-1 text-right text-xs text-muted-foreground tabular-nums @min-[640px]/stages:col-start-4">
        {time}
      </span>
    </li>
  );
}

function Output({
  className,
  lines,
  shown,
  over,
  replaying,
  lost,
  onlyProblems,
  setOnlyProblems,
  copied,
  onCopy,
  download,
}: {
  className?: string;
  lines: number;
  shown: { text: string; lvl: keyof typeof LVL_CLASS }[];
  over: boolean;
  replaying: boolean;
  lost: boolean;
  onlyProblems: boolean;
  setOnlyProblems: (v: boolean) => void;
  copied: boolean;
  onCopy: () => void;
  download: string;
}) {
  const box = useRef<HTMLPreElement>(null);
  // Follow the tail like a terminal, unless the reader has scrolled up.
  const follow = useRef(true);
  useLayoutEffect(() => {
    const el = box.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  });
  return (
    <section
      aria-labelledby="run-output"
      className={cn(
        "flex h-[calc(100dvh-6rem)] min-h-80 min-w-0 flex-col overflow-hidden rounded-lg bg-card text-sm ring-1 ring-foreground/10",
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pt-3 pb-2">
        <h2 id="run-output" className="m-0 text-base font-semibold">
          Output
        </h2>
        <span className="text-xs text-muted-foreground tabular-nums">
          {num(lines)} lines{lines > shown.length && !onlyProblems ? `, last ${num(shown.length)} shown` : ""}
          {over ? "" : " · streaming"}
        </span>
        <span className="flex-1" />
        <Label className="flex min-h-9 items-center gap-2 text-xs font-normal">
          <Checkbox checked={onlyProblems} onCheckedChange={setOnlyProblems} />
          Warnings and errors only
        </Label>
        <Button variant="outline" size="sm" onClick={onCopy} disabled={!shown.length}>
          <CopyIcon data-icon="inline-start" />
          {copied ? "Copied" : "Copy"}
        </Button>
        <a href={download} download className={buttonVariants({ variant: "outline", size: "sm" })}>
          <DownloadIcon data-icon="inline-start" />
          Full log
        </a>
      </div>
      {lost && (
        <p role="status" className="m-0 bg-warn-soft px-4 py-2 text-xs text-warn">
          Lost the live log. Reconnecting… The run itself is still going on the server; this only affects what
          you see.
        </p>
      )}
      <pre
        ref={box}
        onScroll={(e) => {
          const el = e.currentTarget;
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region must be reachable by keyboard
        tabIndex={0}
        className="m-0 min-h-0 flex-1 overflow-auto bg-neutral-950 py-2 font-mono text-xs leading-5"
      >
        {shown.length === 0 ? (
          <span className="block px-4 text-neutral-400">
            {replaying
              ? "Reading the log…"
              : over
                ? onlyProblems
                  ? "No warnings or errors."
                  : "No output."
                : lines
                  ? "No warnings or errors yet."
                  : "Waiting for output…"}
          </span>
        ) : (
          shown.map((l, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a window on an append-only log
            <span key={i} className={`block px-4 whitespace-pre-wrap break-words ${LVL_CLASS[l.lvl]}`}>
              {l.text}
            </span>
          ))
        )}
      </pre>
    </section>
  );
}

function GroupRow({ g, slug, linkable }: { g: IssueGroup; slug: string; linkable: boolean }) {
  return (
    <li className="border-t first:border-t-0">
      <details className="accordion group">
        {/* Narrow: severity · kind · count, then the message. Wide: one row of four columns. */}
        <summary className="grid min-h-11 cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-sm py-2 [&::-webkit-details-marker]:hidden @min-[560px]/issues:grid-cols-[5.5rem_minmax(0,11rem)_minmax(0,1fr)_auto]">
          <span className="flex min-w-0 items-center gap-3 @min-[560px]/issues:contents">
            <SeverityTag severity={g.severity} />
            <span className="truncate text-sm" title={g.kind}>
              {kindLabel(g.kind)}
            </span>
          </span>
          <span className="col-span-2 row-start-2 min-w-0 break-words @min-[560px]/issues:col-span-1 @min-[560px]/issues:row-start-auto">
            {g.template}
          </span>
          <span className="col-start-2 row-start-1 flex items-center gap-1 @min-[560px]/issues:col-start-auto @min-[560px]/issues:row-start-auto">
            <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-semibold tabular-nums">
              ×{num(g.count)}
            </span>
            <ChevronRightIcon
              aria-hidden="true"
              className="size-3.5 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
            />
          </span>
        </summary>
        <div className="flex flex-col gap-1.5 pb-3 text-xs text-muted-foreground @min-[560px]/issues:pl-[6.25rem]">
          <span>
            {g.stage && `In ${stageLabel(g.stage)}. `}
            {g.count > g.examples.length ? `First ${g.examples.length} of ${num(g.count)}:` : "Items:"}
          </span>
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0 font-mono">
            {g.examples.map((x, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: examples can repeat
              <li key={i} className="break-all">
                {x}
              </li>
            ))}
          </ul>
          {linkable && (
            <Link
              href={`/p/${slug}/issues?kind=${encodeURIComponent(g.kind)}&severity=${encodeURIComponent(g.severity)}`}
              className={cn(textLink, "self-start")}
            >
              See all {kindLabel(g.kind).toLowerCase()} {g.severity}s in Issues
            </Link>
          )}
        </div>
      </details>
    </li>
  );
}
