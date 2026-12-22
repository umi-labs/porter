import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getDb } from "@porter-hub/db";
import { type SkipEntry, skipEntries } from "@porter-hub/porter/config";
import Link from "next/link";
import { ProjectFrame } from "@/components/porter/app-frame";
import { PageTitle } from "@/components/porter/frame";
import { buttonVariants } from "@/components/ui/button";
import { stageLabel } from "@/lib/issue-kinds";
import { roleCan } from "@/lib/permissions";
import { requireUser } from "@/lib/session";
import { readSkipped, type Skipped } from "@/lib/skipped";
import { cn } from "@/lib/utils";
import { NoSnapshot, orStatus, Section, STACK_TABLE } from "@/lib/view-parts";
import { loadProject } from "@/lib/views";
import { UnskipButton } from "./unskip-button";

export const dynamic = "force-dynamic";

const KIND: Record<Skipped["kind"], string> = {
  config: "Skip list",
  auto: "By porter",
  "wont-fix": "Won't fix",
};
// ponytail: renders at most this many rows; the CSV has them all. Page it if lists get that long.
const MAX_ROWS = 2000;

/** Items the migration leaves out (porter's reports/skipped.json in the latest version), and the skip list. */
export default async function SkippedPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await requireUser();
  const { project, role, snap } = await orStatus(loadProject(getDb(), user, slug, "view_raw"));
  const canEdit = roleCan(role, "push");
  const rows = snap ? readSkipped(snap.dir) : null;
  let entries: SkipEntry[] = [];
  try {
    if (snap) entries = skipEntries(readFileSync(join(snap.dir, "porter.toml"), "utf8"));
  } catch {} // unreadable porter.toml: Setup says so
  const listed = new Set(entries.map((e) => e.id));
  const reported = new Set((rows ?? []).filter((r) => r.kind === "config").map((r) => r.source_id));
  // In porter.toml but not yet in a run's list: added since the last run.
  const waiting = entries.filter((e) => !reported.has(e.id));
  const counts: Record<string, number> = {};
  for (const r of rows ?? []) counts[r.kind] = (counts[r.kind] ?? 0) + 1;
  return (
    <ProjectFrame project={project} role={role} user={user} active="Skipped" version={snap?.version.number}>
      <PageTitle
        title="Skipped"
        sub="Items the migration leaves out, and why: to move by hand or check with the client."
        actions={
          rows?.length ? (
            <a
              href={`/p/${slug}/skipped/csv`}
              className={cn(buttonVariants({ variant: "outline" }), "press")}
              download
            >
              Download CSV
            </a>
          ) : null
        }
      />
      {!snap ? (
        <NoSnapshot />
      ) : (
        <>
          {waiting.length > 0 && (
            <Section
              flush
              title="Skipped from the next run"
              aside="In porter.toml's skip list, but not yet left out by a run."
            >
              <table className={cn(STACK_TABLE, "border-t")}>
                <colgroup>
                  <col className="w-[40%]" />
                  <col />
                  <col className="w-32" />
                </colgroup>
                <thead>
                  <tr>
                    <th>Source id</th>
                    <th>Reason</th>
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {waiting.map((e) => (
                    <tr key={e.id}>
                      <td data-wide className="font-mono text-xs break-all">
                        {e.id}
                      </td>
                      <td data-wide className="[overflow-wrap:anywhere]">
                        {e.reason}
                      </td>
                      <td data-hide={!canEdit || undefined} className="max-sm:ml-auto sm:text-right">
                        {canEdit && <UnskipButton slug={slug} sourceId={e.id} />}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          )}
          <Section
            flush={!!rows?.length}
            title={`Left out of v${snap.version.number}`}
            aside={
              rows
                ? Object.entries(counts)
                    .map(([k, n]) => `${n} ${KIND[k as Skipped["kind"]].toLowerCase()}`)
                    .join(" · ") || "Nothing was left out."
                : undefined
            }
          >
            {!rows ? (
              <p className="m-0 text-muted-foreground">
                This version has no skipped list yet. porter writes one on every run; start a run from the{" "}
                <Link href={`/p/${slug}#runs`} className="underline underline-offset-4">
                  overview
                </Link>
                .
              </p>
            ) : rows.length === 0 ? null : (
              <>
                <table className={cn(STACK_TABLE, "border-t")}>
                  <colgroup>
                    <col className="w-[22%]" />
                    <col className="w-[12%]" />
                    <col className="w-[22%]" />
                    <col />
                    <col className="w-36" />
                    <col className="w-32" />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>Title</th>
                      <th>Type</th>
                      <th>Source id</th>
                      <th>Reason</th>
                      <th>Why</th>
                      <th>
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(0, MAX_ROWS).map((r, i) => {
                      const unskip = canEdit && r.kind === "config" && listed.has(r.source_id);
                      return (
                        // biome-ignore lint/suspicious/noArrayIndexKey: a static list; item ids can repeat across kinds
                        <tr key={i}>
                          <td data-wide className="font-medium [overflow-wrap:anywhere]">
                            {r.title || "(untitled)"}
                          </td>
                          <td className="font-mono text-xs [overflow-wrap:anywhere]">{r.type}</td>
                          <td className="font-mono text-xs break-all text-muted-foreground">
                            {r.source_url ? (
                              <a
                                href={r.source_url}
                                target="_blank"
                                rel="noreferrer noopener"
                                className="underline underline-offset-4 hover:text-foreground"
                              >
                                {r.source_id}
                              </a>
                            ) : (
                              r.source_id
                            )}
                          </td>
                          <td data-wide className="[overflow-wrap:anywhere]">
                            {r.reason}
                          </td>
                          <td className="text-muted-foreground">
                            {KIND[r.kind]}
                            {r.kind === "wont-fix" && r.stage ? (
                              <span className="ml-1 text-xs">({stageLabel(r.stage)})</span>
                            ) : null}
                          </td>
                          <td data-hide={!unskip || undefined} className="max-sm:ml-auto sm:text-right">
                            {unskip && <UnskipButton slug={slug} sourceId={r.source_id} />}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {rows.length > MAX_ROWS && (
                  <p className="m-0 border-t px-4 py-2.5 text-muted-foreground">
                    Showing the first {MAX_ROWS} of {rows.length}; the CSV has them all.
                  </p>
                )}
              </>
            )}
          </Section>
        </>
      )}
    </ProjectFrame>
  );
}
