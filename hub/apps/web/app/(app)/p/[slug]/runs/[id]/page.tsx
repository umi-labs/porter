import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { getDb, projectVersion, runEvent } from "@porter-hub/db";
import { parseSiteRepo } from "@porter-hub/porter/site-repo";
import { and, eq, sql } from "drizzle-orm";
import Link from "next/link";
import { ProjectFrame } from "@/components/porter/app-frame";
import { RunLive } from "@/components/run-live";
import { roleCan } from "@/lib/permissions";
import { access } from "@/lib/projects";
import { runTitle } from "@/lib/run-log";
import { getRun } from "@/lib/runs";
import { neededSecrets } from "@/lib/secrets";
import { requireUser } from "@/lib/session";
import { readSkipped } from "@/lib/skipped";
import { latestSnapshot, versionDir } from "@/lib/snapshot-reader";
import { orStatus } from "@/lib/view-parts";

export const dynamic = "force-dynamic";

/** Live log of one remote run (view_raw: clients never see run logs). */
export default async function RunPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const user = await requireUser();
  const db = getDb();
  const run = await orStatus(getRun(db, user, slug, id));
  const { project, role } = await access(db, user, slug, "view_raw");
  // Which run secrets the latest porter.toml names: a missing one is the usual reason a run fails early.
  const snap = await latestSnapshot(db, project.id);
  const toml = snap ? await readFile(join(snap.dir, "porter.toml"), "utf8").catch(() => null) : null;
  const canSecrets = roleCan(role, "manage_secrets");
  // What this run left out, from its result version's reports/skipped.json (null: no list, e.g. an older porter).
  const [result] =
    run.result_version != null
      ? await db
          .select()
          .from(projectVersion)
          .where(and(eq(projectVersion.projectId, project.id), eq(projectVersion.number, run.result_version)))
      : [];
  const skipped = result ? readSkipped(await versionDir(result)) : null;
  // Which commit of the Payload site the run read its schema from (the worker's site-repo note).
  const [note] = await db
    .select({ e: runEvent.event })
    .from(runEvent)
    .where(and(eq(runEvent.runId, run.id), sql`${runEvent.event}->>'kind' = 'site-repo'`))
    .limit(1);
  const n = note?.e as { repo?: unknown; branch?: unknown; sha?: unknown; dir?: unknown } | undefined;
  const site =
    typeof n?.repo === "string" && typeof n.sha === "string" && /^[0-9a-f]{7,64}$/.test(n.sha)
      ? (() => {
          const p = parseSiteRepo({
            repo: n.repo,
            branch: typeof n.branch === "string" ? n.branch : null,
            dir: typeof n.dir === "string" ? n.dir : null,
          });
          return p.ok ? { ...p.value, sha: n.sha } : null;
        })()
      : null;
  return (
    <ProjectFrame
      project={project}
      role={role}
      user={user}
      active="Overview"
      page={runTitle(run)}
      version={snap?.version.number}
    >
      {site && (
        <p className="m-0 text-muted-foreground">
          Payload schema from{" "}
          <a
            href={`https://github.com/${site.repo}/commit/${site.sha}`}
            target="_blank"
            rel="noreferrer noopener"
            className="underline underline-offset-4"
          >
            <code className="text-xs">
              {site.repo}
              {site.branch ? `@${site.branch}` : ""} {site.sha.slice(0, 7)}
            </code>
          </a>{" "}
          (<code className="text-xs">{site.dir}</code>).
        </p>
      )}
      {skipped && skipped.length > 0 && (
        <p className="m-0 text-muted-foreground">
          {skipped.length} item{skipped.length === 1 ? "" : "s"} skipped in v{run.result_version}
          {snap?.version.number === run.result_version ? (
            <>
              ,{" "}
              <Link href={`/p/${slug}/skipped`} className="underline underline-offset-4">
                see the list
              </Link>
            </>
          ) : (
            <>
              ; download{" "}
              <Link href={`/p/${slug}/reports/skipped.html`} className="underline underline-offset-4">
                the latest list
              </Link>
            </>
          )}
          .
        </p>
      )}
      <RunLive
        slug={slug}
        initial={run}
        renderedAt={Date.now()}
        canRun={roleCan(role, "run")}
        canSecrets={canSecrets}
        secrets={roleCan(role, "run") ? await neededSecrets(db, project.id, toml) : []}
      />
    </ProjectFrame>
  );
}
