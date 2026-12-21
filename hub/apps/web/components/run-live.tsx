"use client";
import { ChevronRightIcon, CopyIcon, DownloadIcon, RotateCwIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useReducer, useRef, useState } from "react";
import { Banner, type Tone } from "@/components/porter/banner";
import { Chip, type State } from "@/components/porter/chip";
import { PageTitle } from "@/components/porter/frame";
import { SeverityTag } from "@/components/porter/severity";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { type Ev, fmtDuration, type IssueGroup, RunDigest, type StageLive, summaryText } from "@/lib/run-log";
import { isDryRun, runLook } from "@/lib/run-look";
import type { RunJson } from "@/lib/runs";
import { PIPELINE, runState } from "@/lib/stage-state";
import { cn } from "@/lib/utils";

const TERMINAL = ["finished", "failed", "cancelled"];
/** After this long without output, the page says so and what it may mean. */
const QUIET_MS = 60_000;
const LVL_CLASS = {
  info: "text-neutral-300",
  warn: "text-amber-300",
  error: "bg-red-950/70 text-red-300",
} as const;

type Secret = { name: string; where: string; optional: boolean; set: boolean };
type Next = { tone: Tone; title: string; body?: ReactNode; actions?: ReactNode };

const ms = (d: Date | string | null | undefined) => (d ? new Date(d).getTime() : null);
const num = (n: number) => n.toLocaleString("en-GB");
const linkCls = cn(buttonVariants({ variant: "outline", size: "lg" }), "press h-9 px-3");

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
  const over = TERMINAL.includes(run.state);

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
      setRun(JSON.parse((m as MessageEvent).data) as RunJson);
      setLost(false);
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

  async function post(url: string, body?: object) {
    setBusy(true);
    setError(null);
    const res = await fetch(url, {
      method: "POST",
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    }).catch((x: Error) => ({ ok: false, status: 0, json: async () => ({ error: x.message }) }));
    const json = (await res.json().catch(() => ({}))) as RunJson & { error?: string };
    setBusy(false);
    if (!res.ok) setError(json.error ?? `failed (${res.status})`);
    return res.ok ? json : null;
  }
  const cancel = async () => {
    const r = await post(`/api/projects/${slug}/runs/${run.id}/cancel`);
    if (r) setRun(r);
  };
  const again = async () => {
    const r = await post(`/api/projects/${slug}/runs`, { stages: run.stages, apply: false });
    if (r) router.push(`/p/${slug}/runs/${r.id}`);
  };

  const stages = digest.stages;
  const summaries = Object.values(stages).flatMap((s) => (s.summary ? [s.summary] : []));
  const look = runLook(run, over ? summaries : undefined);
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
  const secretsHref = `/p/${slug}/settings#secrets`;

  const stageChip = (name: string): { state: State; label: string } => {
    const s = stages[name];
    if (!s) {
      if (over && name === "verify" && isDryRun(run)) return { state: "skipped", label: "Skipped" };
      return { state: "not-run", label: over ? "Didn’t run" : "Waiting" };
    }
    if (s.status === "running")
      return {
        state: "running",
        label: s.total ? `${Math.floor((s.done / s.total) * 100)}%` : over ? "Stopped" : "Running",
      };
    const state =
      runState({
        id: "",
        stage: name,
        startedAt: "",
        endedAt: "",
        summary: s.summary ?? null,
        dryRun: name === "load" && !run.apply,
      }) ?? "interrupted";
    const LABEL: Partial<Record<State, string>> = {
      clean: "Clean",
      warnings: "Warnings",
      errors: "Errors",
      "dry-run": "Dry run",
      interrupted: "Interrupted",
    };
    return { state, label: LABEL[state] ?? state };
  };

  const elapsed = (s: StageLive | undefined) => {
    if (!s?.startedAt) return null;
    const end = s.endedAt ?? (over ? (ms(run.finished_at) ?? s.startedAt) : now);
    return fmtDuration(end - s.startedAt);
  };

  // What happened, in a sentence, and what to do about it.
  const next = ((): Next | null => {
    if (!over) return null;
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
              : "The output below (stderr and the log) shows where it stopped. Fix the cause, then run again."}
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
        title: "Cancelled before it finished.",
        body: "Nothing after the stage it stopped in ran.",
      };
    if (look.state === "errors")
      return {
        tone: "err",
        title: errorGroups.length
          ? `Finished with ${num(errorGroups.reduce((a, g) => a + g.count, 0))} errors of ${errorGroups.length} kind${errorGroups.length === 1 ? "" : "s"}.`
          : "Finished with error issues.",
        body: `They’re grouped below, biggest first. Fix the cause (the source, the mapping or Setup), then run again.${resultV != null ? ` The result was saved as v${resultV}.` : ""}`,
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
      () => setError("Couldn’t copy the log"),
    );
  }

  const shown = digest.tail(onlyProblems);
  return (
    <>
      <PageTitle
        title={
          <span className="flex flex-wrap items-center gap-3">
            Run {run.id.slice(0, 8)}
            {look.state ? (
              <Chip state={look.state} label={look.label} />
            ) : (
              <span className="text-base">{look.label}</span>
            )}
          </span>
        }
        sub={
          <>
            {run.stages === "all" ? "All stages" : run.stages.join(", ")}
            {isDryRun(run) ? " (load as a dry run)" : run.apply ? " (apply)" : ""} · on v{run.base_version}
            {resultV != null && (
              <>
                {" → "}
                <Link href={`/p/${slug}`} className="text-primary hover:underline">
                  v{resultV}
                </Link>
              </>
            )}
            {startedAt != null &&
              ` · ${over ? "took" : "running for"} ${fmtDuration((over ? (ms(run.finished_at) ?? now) : now) - startedAt)}`}
            {run.exit_code != null && ` · exit code ${run.exit_code}`}
            {run.cancel_requested && !over && " · cancelling…"}
          </>
        }
        actions={
          <>
            {canRun && !over && !run.cancel_requested && (
              <Button
                variant="destructive"
                size="lg"
                className="press h-9 px-3"
                onClick={cancel}
                disabled={busy}
              >
                Cancel run
              </Button>
            )}
            {canAgain && (
              <Button variant="outline" size="lg" className="press h-9 px-3" onClick={again} disabled={busy}>
                <RotateCwIcon data-icon="inline-start" />
                Run again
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

      <Card className="min-w-0 text-sm">
        <CardHeader>
          <CardTitle className="text-base font-semibold">Stages</CardTitle>
          <CardDescription className="text-sm">
            {over ? (
              digest.events === 0 ? (
                "Loading the run’s events…"
              ) : (
                "Counts are per item; errors are issues porter opened."
              )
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
            )}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ol className="m-0 flex list-none flex-col p-0">
            {names.map((name) => {
              const c = stageChip(name);
              const s = stages[name];
              const t = elapsed(s);
              return (
                <li
                  key={name}
                  className="grid grid-cols-[minmax(6rem,8rem)_minmax(7rem,9rem)_1fr_auto] items-center gap-x-4 gap-y-1 border-t py-2.5 first:border-t-0 max-sm:grid-cols-[1fr_auto]"
                >
                  <span className="font-medium">{name}</span>
                  <span>
                    <Chip state={c.state} label={c.label} />
                  </span>
                  <span className="min-w-0 text-muted-foreground tabular-nums max-sm:col-span-2 max-sm:row-start-2">
                    {s?.summary ? (
                      summaryText(s.summary)
                    ) : s?.status === "running" ? (
                      s.total ? (
                        <Progress
                          value={(s.done / s.total) * 100}
                          aria-label={`${name} progress`}
                          className="max-w-md flex-nowrap items-center [&_[data-slot=progress-track]]:flex-1"
                        >
                          <span className="shrink-0 text-xs">
                            {num(s.done)}/{num(s.total)} {s.label}
                          </span>
                        </Progress>
                      ) : (
                        `${s.done ? `${num(s.done)} ` : ""}${s.label || "working…"}`
                      )
                    ) : (
                      ""
                    )}
                  </span>
                  <span className="text-right text-xs text-muted-foreground tabular-nums max-sm:col-start-2 max-sm:row-start-1">
                    {t ?? ""}
                  </span>
                </li>
              );
            })}
          </ol>
        </CardContent>
      </Card>

      {(groups.length > 0 || digest.stderr || digest.notes.length > 0) && (
        <Card className="min-w-0 text-sm">
          <CardHeader>
            <CardTitle className="text-base font-semibold">
              {groups.length
                ? `${num(issueTotal)} issue${issueTotal === 1 ? "" : "s"} in ${groups.length} group${groups.length === 1 ? "" : "s"}`
                : "Notes"}
            </CardTitle>
            <CardDescription className="text-sm">
              Issues with the same kind and message are grouped; what differs per item is shown as “…”.
            </CardDescription>
            {over && groups.length > 0 && (
              <CardAction>
                <Link href={`/p/${slug}/issues`} className="text-xs font-medium text-primary hover:underline">
                  All issues
                </Link>
              </CardAction>
            )}
          </CardHeader>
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
            {groups.length > 0 && (
              <ul className="m-0 flex list-none flex-col p-0">
                {groups.map((g) => (
                  <GroupRow key={g.key} g={g} slug={slug} linkable={over} />
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      <details className="accordion group overflow-hidden rounded-lg ring-1 ring-foreground/10">
        <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-3 bg-card px-4 py-1 text-xs [&::-webkit-details-marker]:hidden">
          <span className="flex items-center gap-1.5 font-semibold">
            <ChevronRightIcon
              aria-hidden="true"
              className="size-3.5 transition-transform group-open:rotate-90"
            />
            Raw log
          </span>
          <span className="text-muted-foreground">
            {num(digest.lines)} lines{digest.lines > shown.length ? `, last ${num(shown.length)} shown` : ""}
            {over ? "" : " · streaming"}
          </span>
          <span className="flex-1" />
          <a
            href={`/api/projects/${slug}/runs/${run.id}/log`}
            download
            className={cn(buttonVariants({ variant: "outline", size: "sm" }), "press")}
          >
            <DownloadIcon data-icon="inline-start" />
            Download full log
          </a>
        </summary>
        <div className="flex flex-wrap items-center gap-3 border-t bg-card px-4 py-1 text-xs">
          <Label className="flex min-h-11 items-center gap-2 font-normal">
            <Checkbox checked={onlyProblems} onCheckedChange={setOnlyProblems} />
            Warnings and errors only
          </Label>
          <span className="flex-1" />
          <Button variant="outline" size="sm" className="press" onClick={copyLog} disabled={!shown.length}>
            <CopyIcon data-icon="inline-start" />
            {copied ? "Copied" : "Copy log"}
          </Button>
        </div>
        {lost && !over && (
          <p role="status" className="m-0 bg-warn-soft px-4 py-2 text-xs text-warn">
            Lost the live log. Reconnecting… The run itself is still going on the server; this only affects
            what you see.
          </p>
        )}
        <pre className="m-0 max-h-[60vh] overflow-auto bg-neutral-950 p-0 py-2 font-mono text-xs leading-5">
          {shown.length === 0 ? (
            <span className="block px-4 text-neutral-500">
              {over ? "No events." : digest.lines ? "No warnings or errors yet." : "Connecting to log…"}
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
      </details>
    </>
  );
}

function GroupRow({ g, slug, linkable }: { g: IssueGroup; slug: string; linkable: boolean }) {
  return (
    <li className="border-t first:border-t-0">
      <details className="accordion group">
        <summary className="grid min-h-11 cursor-pointer list-none grid-cols-[5.5rem_minmax(0,12rem)_1fr_auto] items-center gap-x-3 py-2 max-sm:grid-cols-[5.5rem_1fr_auto] [&::-webkit-details-marker]:hidden">
          <SeverityTag severity={g.severity} />
          <code className="truncate text-xs max-sm:hidden">{g.kind}</code>
          <span className="min-w-0 break-words">{g.template}</span>
          <span className="flex items-center gap-1">
            <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-semibold tabular-nums">
              ×{g.count.toLocaleString("en-GB")}
            </span>
            <ChevronRightIcon
              aria-hidden="true"
              className="size-3.5 text-muted-foreground transition-transform group-open:rotate-90"
            />
          </span>
        </summary>
        <div className="flex flex-col gap-1.5 pb-3 pl-[6.25rem] text-xs text-muted-foreground max-sm:pl-0">
          <span>
            {g.stage && `In ${g.stage}. `}
            {g.count > g.examples.length
              ? `First ${g.examples.length} of ${g.count.toLocaleString("en-GB")}:`
              : "Items:"}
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
              className="self-start font-medium text-primary hover:underline"
            >
              See all {g.kind} {g.severity}s in Issues
            </Link>
          )}
        </div>
      </details>
    </li>
  );
}
