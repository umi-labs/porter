import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { getDb } from "@porter-hub/db";
import { ProjectFrame } from "@/components/porter/app-frame";
import { RunLive } from "@/components/run-live";
import { roleCan } from "@/lib/permissions";
import { access } from "@/lib/projects";
import { runTitle } from "@/lib/run-log";
import { getRun } from "@/lib/runs";
import { neededSecrets } from "@/lib/secrets";
import { requireUser } from "@/lib/session";
import { latestSnapshot } from "@/lib/snapshot-reader";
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
  return (
    <ProjectFrame
      project={project}
      role={role}
      user={user}
      active="Overview"
      page={runTitle(run)}
      version={snap?.version.number}
    >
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
