import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getDb } from "@porter-hub/db";
import { destinationHost } from "@porter-hub/porter/config";
import { STAGES } from "@porter-hub/porter/stages";
import Link from "next/link";
import { ActivityFeed } from "@/components/porter/activity-feed";
import { ProjectFrame } from "@/components/porter/app-frame";
import { Banner } from "@/components/porter/banner";
import { Chip } from "@/components/porter/chip";
import { PageTitle } from "@/components/porter/frame";
import { RunForm } from "@/components/run-form";
import { buttonVariants } from "@/components/ui/button";
import { fmtAgo, fmtDateTime } from "@/lib/format";
import { stageLabel } from "@/lib/issue-kinds";
import { recentActivity } from "@/lib/overview";
import { roleCan } from "@/lib/permissions";
import { runLook } from "@/lib/run-look";
import { listRuns } from "@/lib/runs";
import { neededSecrets } from "@/lib/secrets";
import { requireUser } from "@/lib/session";
import { listShares } from "@/lib/shares";
import { cn } from "@/lib/utils";
import {
  type NextStep,
  NoSnapshot,
  Overview,
  orStatus,
  Section,
  STACK_TABLE,
  versionLine,
} from "@/lib/view-parts";
import { loadProject } from "@/lib/views";

export const dynamic = "force-dynamic";

/** The overview's stage names to the run API's (porter calls schema "schema-check"). */
const runStage = (s: string) => (s === "schema" ? "schema-check" : s);

export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const user = await requireUser();
  const db = getDb();
  const { project, role, snap } = await orStatus(loadProject(db, user, slug, "view"));
  const runs = roleCan(role, "view_raw") ? await listRuns(db, user, slug, 20) : null;
  const client = !roleCan(role, "view_raw");
  let toml: string | null = null;
  try {
    if (snap) toml = readFileSync(join(snap.dir, "porter.toml"), "utf8");
  } catch {}
  let host: string | null = null;
  try {
    if (toml) host = destinationHost(toml);
  } catch {} // unreadable porter.toml: the API refuses apply anyway
  const canRun = roleCan(role, "run");
  const secrets = canRun ? await neededSecrets(db, project.id, toml) : [];
  const canShare = roleCan(role, "share");
  const liveShares = canShare
    ? (await listShares(db, user, slug)).filter((l) => !l.revokedAt && l.expiresAt >= new Date()).length
    : 0;
  const events = client ? [] : await recentActivity(db, user, 8, [slug]);
  const next = client
    ? null
    : nextStep({
        slug,
        hasVersion: !!snap,
        everRan: !!snap && existsSync(join(snap.dir, "project.db")),
        canRun,
        canSecrets: roleCan(role, "manage_secrets"),
        missing: secrets.filter((x) => !x.set && !x.optional).map((x) => x.name),
        runs: runs ?? [],
        canShare,
        liveShares,
      });
  // "Re-run them" under the pipeline links here with the stale stages; the form starts with them picked.
  const rerun =
    typeof sp.rerun === "string"
      ? sp.rerun
          .split(",")
          .filter((s): s is (typeof STAGES)[number] => (STAGES as readonly string[]).includes(s))
      : [];
  const activeRun = runs?.find((r) => r.state === "queued" || r.state === "running");
  const runsCard =
    runs && snap ? (
      <Section
        id="runs"
        title="Runs on the hub"
        aside="Each run starts from the latest version and saves a new one."
        flush
      >
        {canRun && (
          <div className="border-t px-4 py-4">
            {activeRun ? (
              // One run at a time per project; the form would only get a 409.
              <Banner
                tone="info"
                title={activeRun.state === "queued" ? "A run is queued" : "A run is in progress"}
                aside={
                  <Link
                    href={`/p/${slug}/runs/${activeRun.id}`}
                    className={cn(buttonVariants({ variant: "outline", size: "sm" }), "press")}
                  >
                    Watch it
                  </Link>
                }
              >
                You can start another once it finishes or is cancelled.
              </Banner>
            ) : (
              <RunForm
                key={rerun.join(",")}
                slug={slug}
                host={host}
                secrets={secrets}
                canSecrets={roleCan(role, "manage_secrets")}
                preset={rerun.length ? rerun : undefined}
              />
            )}
          </div>
        )}
        {runs.length ? (
          <table className={STACK_TABLE}>
            <colgroup>
              <col className="w-36" />
              <col />
              <col className="w-28" />
              <col className="w-56" />
            </colgroup>
            <thead>
              <tr>
                <th>Started</th>
                <th>Run</th>
                <th>Version</th>
                <th>State</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => {
                const look = runLook(r);
                return (
                  <tr key={r.id} className="transition-colors hover:bg-muted/40">
                    <td className="max-sm:order-last max-sm:ml-auto">
                      <Link
                        href={`/p/${slug}/runs/${r.id}`}
                        title={fmtDateTime(r.created_at)}
                        className="font-medium text-primary underline-offset-4 hover:underline"
                      >
                        {fmtAgo(r.created_at)}
                      </Link>
                    </td>
                    <td data-wide className="max-sm:order-first">
                      {runLabel(r)}
                    </td>
                    <td className="tabular-nums text-muted-foreground">
                      v{r.base_version}
                      {r.result_version != null ? ` → v${r.result_version}` : ""}
                    </td>
                    <td title={r.exit_code != null ? `exit ${r.exit_code}` : undefined}>
                      {look.state ? <Chip state={look.state} label={look.label} /> : look.label}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p className="m-0 border-t px-4 py-3 text-muted-foreground">No runs yet.</p>
        )}
      </Section>
    ) : null;
  return (
    <ProjectFrame project={project} role={role} user={user} active="Overview" version={snap?.version.number}>
      <PageTitle
        title={project.name}
        sub={
          <span className="flex flex-col gap-0.5">
            {project.summary && <span>{project.summary}</span>}
            <span className="tabular-nums">
              {snap ? versionLine(snap, client ? "client" : "staff") : "Nothing pushed yet"}
              {!client && host && (
                <>
                  {" · "}
                  <span className="font-mono text-xs">{host}</span>
                </>
              )}
              {!client && snap?.version.message && <> · “{snap.version.message}”</>}
            </span>
          </span>
        }
      />
      {snap ? (
        <Overview
          snap={snap}
          reportBase={`/p/${slug}/report`}
          audience={client ? "client" : "staff"}
          issuesHref={`/p/${slug}/issues`}
          urlsHref={`/p/${slug}/urls`}
          runs={runsCard}
          next={next}
          showVersion={false}
          rerunHref={
            canRun && !activeRun
              ? (stages) => `/p/${slug}?rerun=${stages.map(runStage).join(",")}#runs`
              : undefined
          }
          rail={events.length > 0 && <ActivityFeed events={events} title="Activity" compact />}
        />
      ) : (
        <NoSnapshot plain={client} setupHref={roleCan(role, "push") ? `/p/${slug}/setup` : undefined} />
      )}
    </ProjectFrame>
  );
}

type RunRow = Awaited<ReturnType<typeof listRuns>>[number];

/** "All stages · dry run", "Load · apply", "Extract and Normalise". */
function runLabel(r: RunRow) {
  const stages =
    r.stages === "all"
      ? "All stages"
      : r.stages.length > 2
        ? `${r.stages.slice(0, -1).map(stageLabel).join(", ")} and ${stageLabel(r.stages.at(-1) as string)}`
        : r.stages.map(stageLabel).join(" and ");
  const loads = r.stages === "all" || r.stages.includes("load");
  return (
    <span>
      {stages}
      {loads && (
        <span className={r.apply ? "font-medium text-err" : "text-muted-foreground"}>
          {r.apply ? " · apply" : " · dry run"}
        </span>
      )}
    </span>
  );
}

const stepLink = (href: string, label: string) => (
  <Link href={href} className={cn(buttonVariants(), "press")}>
    {label}
  </Link>
);

/**
 * The one thing to do next on a project, in workflow order: set up -> run secrets -> run -> look at the last run ->
 * share. Null when there's nothing to prompt. Shown as the status region's action line.
 */
function nextStep(x: {
  slug: string;
  hasVersion: boolean;
  everRan: boolean;
  canRun: boolean;
  canSecrets: boolean;
  missing: string[];
  runs: RunRow[];
  canShare: boolean;
  liveShares: number;
}): NextStep | null {
  const p = `/p/${x.slug}`;
  // No version yet: the empty state already offers set up and push.
  if (!x.hasVersion) return null;
  const last = x.runs[0];
  if (last && (last.state === "queued" || last.state === "running"))
    return {
      lead: "Now",
      title: last.state === "queued" ? "a run is queued." : "a run is in progress.",
      body: "It runs on the hub; you can leave this page.",
      action: stepLink(`${p}/runs/${last.id}`, "Watch the run"),
    };
  if (x.missing.length && x.canRun)
    return {
      title: `add ${x.missing.length === 1 ? "the run secret" : `${x.missing.length} run secrets`} porter.toml names.`,
      body: "A run fails at the stage that reads them.",
      action: x.canSecrets ? stepLink(`${p}/settings?tab=secrets`, "Add run secrets") : undefined,
    };
  if (last?.state === "failed")
    return {
      title: "see why the last run failed.",
      body: last.error ?? undefined,
      action: stepLink(`${p}/runs/${last.id}`, "Open the run"),
    };
  if (!x.everRan && x.canRun)
    return {
      title: "run it.",
      body: "Run every stage. Load runs as a dry run, so nothing is written to the destination.",
      action: stepLink(`${p}#runs`, "Start a run"),
    };
  if (x.everRan && x.canShare && x.liveShares === 0)
    return {
      title: "show the client.",
      body: "Review the issues and URLs, then send a read-only share link (or invite them under Settings).",
      action: stepLink(`${p}/settings?tab=shares`, "Create a share link"),
    };
  return null;
}
