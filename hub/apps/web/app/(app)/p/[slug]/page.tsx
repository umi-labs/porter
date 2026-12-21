import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getDb } from "@porter-hub/db";
import { destinationHost } from "@porter-hub/porter/config";
import Link from "next/link";
import type { ReactNode } from "react";
import { ProjectFrame } from "@/components/porter/app-frame";
import { Banner } from "@/components/porter/banner";
import { Chip } from "@/components/porter/chip";
import { PageTitle } from "@/components/porter/frame";
import { RunForm } from "@/components/run-form";
import { buttonVariants } from "@/components/ui/button";
import { TableCell, TableRow } from "@/components/ui/table";
import { roleCan } from "@/lib/permissions";
import { runLook } from "@/lib/run-look";
import { listRuns } from "@/lib/runs";
import { neededSecrets } from "@/lib/secrets";
import { requireUser } from "@/lib/session";
import { listShares } from "@/lib/shares";
import { cn } from "@/lib/utils";
import { DataTable, NoSnapshot, Overview, orStatus, Section } from "@/lib/view-parts";
import { loadProject } from "@/lib/views";

export const dynamic = "force-dynamic";

export default async function ProjectPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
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
  const activeRun = runs?.find((r) => r.state === "queued" || r.state === "running");
  const runsCard =
    runs && snap ? (
      <Section
        id="runs"
        title="Runs on the hub"
        aside="Each run uses the latest version and saves its result as a new one."
      >
        {canRun &&
          (activeRun ? (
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
            <RunForm slug={slug} host={host} secrets={secrets} canSecrets={roleCan(role, "manage_secrets")} />
          ))}
        {runs.length ? (
          <DataTable head={["Started", "Stages", "Version", "State"]}>
            {runs.map((r) => {
              const look = runLook(r);
              return (
                <TableRow key={r.id}>
                  <TableCell>
                    <Link
                      href={`/p/${slug}/runs/${r.id}`}
                      className="inline-flex min-h-11 items-center font-medium text-primary hover:underline"
                    >
                      {r.created_at.toISOString().slice(0, 16).replace("T", " ")}
                    </Link>
                  </TableCell>
                  <TableCell>
                    {r.stages === "all" ? "all" : r.stages.join(", ")}
                    {r.apply ? " (apply)" : ""}
                  </TableCell>
                  <TableCell>
                    v{r.base_version}
                    {r.result_version != null ? ` → v${r.result_version}` : ""}
                  </TableCell>
                  <TableCell>
                    {look.state ? <Chip state={look.state} label={look.label} /> : look.label}
                    {r.exit_code != null && (
                      <span className="ml-2 text-xs text-muted-foreground">exit {r.exit_code}</span>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </DataTable>
        ) : (
          <p className="m-0 text-muted-foreground">
            {snap ? "No runs yet. Start one above." : "Runs start once the project has a version."}
          </p>
        )}
      </Section>
    ) : null;
  return (
    <ProjectFrame project={project} role={role} user={user} active="Overview" version={snap?.version.number}>
      <PageTitle
        title={project.name}
        sub={
          <>
            {project.summary}
            {!client && host && (
              <>
                {project.summary ? " · " : ""}
                <span className="font-mono text-xs">{host}</span>
              </>
            )}
          </>
        }
      />
      {next && (
        <Banner tone={next.tone ?? "info"} title={next.title} aside={next.action}>
          {next.body}
        </Banner>
      )}
      {snap ? (
        <Overview
          snap={snap}
          reportBase={`/p/${slug}/reports`}
          audience={client ? "client" : "staff"}
          issuesHref={`/p/${slug}/issues`}
          runs={runsCard}
        />
      ) : (
        <NoSnapshot plain={client} setupHref={roleCan(role, "push") ? `/p/${slug}/setup` : undefined} />
      )}
    </ProjectFrame>
  );
}

type RunRow = Awaited<ReturnType<typeof listRuns>>[number];
type Step = { tone?: "info" | "warn" | "err"; title: string; body?: ReactNode; action?: ReactNode };
const stepLink = (href: string, label: string) => (
  <Link href={href} className={cn(buttonVariants({ size: "lg" }), "press h-9 px-3")}>
    {label}
  </Link>
);

/**
 * The one thing to do next on a project, in workflow order: set up -> run secrets -> run -> look at the last run ->
 * share. Null when there's nothing to prompt.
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
}): Step | null {
  const p = `/p/${x.slug}`;
  // No version yet: the empty state below already says to set up or push.
  if (!x.hasVersion) return null;
  if (x.missing.length && x.canRun)
    return {
      tone: "warn",
      title: `Next: add run secret${x.missing.length === 1 ? "" : "s"} ${x.missing.join(", ")}`,
      body: "porter.toml names them; a run fails at the stage that reads them without.",
      action: x.canSecrets ? stepLink(`${p}/settings#secrets`, "Add run secrets") : undefined,
    };
  const last = x.runs[0];
  if (last && (last.state === "queued" || last.state === "running"))
    return {
      title: last.state === "queued" ? "A run is queued" : "A run is in progress",
      body: "It runs on the hub; you can leave this page.",
      action: stepLink(`${p}/runs/${last.id}`, "Watch the run"),
    };
  if (last?.state === "failed")
    return {
      tone: "err",
      title: "The last run failed",
      body: last.error ?? undefined,
      action: stepLink(`${p}/runs/${last.id}`, "See what happened"),
    };
  if (!x.everRan && x.canRun)
    return {
      title: "Next: run it",
      body: "Run all stages. Load runs as a dry run, so nothing is written to the destination.",
      action: stepLink(`${p}#runs`, "Start a run"),
    };
  if (x.everRan && x.canShare && x.liveShares === 0)
    return {
      title: "Ready to show the client?",
      body: "Review the issues and URLs, then send a read-only share link (or invite them under Settings).",
      action: stepLink(`${p}/settings#shares`, "Create a share link"),
    };
  return null;
}
