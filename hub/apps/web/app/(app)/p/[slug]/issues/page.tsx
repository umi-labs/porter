import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getDb } from "@porter-hub/db";
import { skipEntries } from "@porter-hub/porter/config";
import Link from "next/link";
import { ProjectFrame } from "@/components/porter/app-frame";
import { PageTitle } from "@/components/porter/frame";
import { pendingResolutions } from "@/lib/issue-actions";
import { roleCan } from "@/lib/permissions";
import { requireUser } from "@/lib/session";
import { issueFilter, pageNum } from "@/lib/snapshot-reader";
import { IssuesView, NoSnapshot, orStatus } from "@/lib/view-parts";
import { loadProject } from "@/lib/views";
import { skip } from "./actions";
import { IssueActions } from "./issue-actions";

export const dynamic = "force-dynamic";

export default async function Issues({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const page = pageNum(sp.page);
  const user = await requireUser();
  const db = getDb();
  const { project, role, snap } = await orStatus(loadProject(db, user, slug, "view_raw"));
  const canEdit = roleCan(role, "push");
  const pending = await pendingResolutions(db, project.id);
  let skipped = new Set<string>();
  try {
    if (snap)
      skipped = new Set(skipEntries(readFileSync(join(snap.dir, "porter.toml"), "utf8")).map((s) => s.id));
  } catch {} // unreadable porter.toml: Setup says so
  return (
    <ProjectFrame project={project} role={role} user={user} active="Issues" version={snap?.version.number}>
      <PageTitle
        title="Issues"
        sub={
          <>
            What porter found while migrating, grouped by kind and message. Nothing is hidden, only filtered.
            {pending.size > 0 && (
              <>
                {" "}
                {pending.size === 1
                  ? "1 resolution made here applies"
                  : `${pending.size} resolutions made here apply`}{" "}
                on the next run.
              </>
            )}{" "}
            Items left out are listed under{" "}
            <Link href={`/p/${slug}/skipped`} className="underline underline-offset-4 hover:text-foreground">
              Skipped
            </Link>
            .
          </>
        }
      />
      {snap ? (
        <IssuesView
          snap={snap}
          page={page}
          filter={issueFilter(sp)}
          base={`/p/${slug}/issues`}
          full
          view={sp.view === "all" ? "all" : "groups"}
          pending={pending}
          skipped={skipped}
          bulkSkip={canEdit ? skip.bind(null, slug) : undefined}
          actions={
            canEdit
              ? (r) => (
                  <IssueActions
                    slug={slug}
                    issueId={r.id}
                    sourceId={r.sourceId}
                    itemTitle={r.itemTitle}
                    pending={pending.has(r.id)}
                    skipped={!!r.sourceId && skipped.has(r.sourceId)}
                  />
                )
              : undefined
          }
        />
      ) : (
        <NoSnapshot />
      )}
    </ProjectFrame>
  );
}
