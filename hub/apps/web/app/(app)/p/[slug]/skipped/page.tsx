import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getDb } from "@porter-hub/db";
import { type SkipEntry, skipEntries } from "@porter-hub/porter/config";
import Link from "next/link";
import { ProjectFrame } from "@/components/porter/app-frame";
import { PageTitle } from "@/components/porter/frame";
import { buttonVariants } from "@/components/ui/button";
import { TableCell, TableRow } from "@/components/ui/table";
import { roleCan } from "@/lib/permissions";
import { requireUser } from "@/lib/session";
import { readSkipped, type Skipped } from "@/lib/skipped";
import { cn } from "@/lib/utils";
import { DataTable, NoSnapshot, orStatus, Section } from "@/lib/view-parts";
import { loadProject } from "@/lib/views";
import { UnskipButton } from "./unskip-button";

export const dynamic = "force-dynamic";

const KIND: Record<Skipped["kind"], string> = {
  config: "Skip list",
  auto: "By Porter",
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
    <ProjectFrame
      project={project}
      role={role}
      user={user}
      active="Skipped"
      wide
      version={snap?.version.number}
    >
      <PageTitle
        title="Skipped"
        sub="Items the migration leaves out, and why: to move by hand or check with the client."
        actions={
          rows?.length ? (
            <a
              href={`/p/${slug}/skipped/csv`}
              className={cn(buttonVariants({ variant: "outline", size: "sm" }), "press")}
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
              title="Skipped from the next run"
              aside="In porter.toml's skip list, but not yet left out by a run."
            >
              <DataTable head={["Source id", "Reason", ""]}>
                {waiting.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell className="font-mono text-xs break-all whitespace-normal">{e.id}</TableCell>
                    <TableCell className="whitespace-normal break-words">{e.reason}</TableCell>
                    <TableCell className="w-0 text-right">
                      {canEdit && <UnskipButton slug={slug} sourceId={e.id} />}
                    </TableCell>
                  </TableRow>
                ))}
              </DataTable>
            </Section>
          )}
          <Section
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
                This version has no skipped list yet. Porter writes one on every run; start a run from the{" "}
                <Link href={`/p/${slug}#runs`}>overview</Link>.
              </p>
            ) : rows.length === 0 ? null : (
              <>
                <DataTable head={["Title", "Type", "Source id", "Reason", "Why", ""]}>
                  {rows.slice(0, MAX_ROWS).map((r, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: a static list; item ids can repeat across kinds
                    <TableRow key={i}>
                      <TableCell className="whitespace-normal break-words">
                        {r.title || "(untitled)"}
                      </TableCell>
                      <TableCell className="font-mono text-xs">{r.type}</TableCell>
                      <TableCell className="font-mono text-xs break-all whitespace-normal">
                        {r.source_url ? (
                          <a href={r.source_url} target="_blank" rel="noreferrer noopener">
                            {r.source_id}
                          </a>
                        ) : (
                          r.source_id
                        )}
                      </TableCell>
                      <TableCell className="min-w-[200px] whitespace-normal break-words">
                        {r.reason}
                      </TableCell>
                      <TableCell>
                        {KIND[r.kind]}
                        {r.kind === "wont-fix" && r.stage ? (
                          <span className="ml-1 text-xs text-muted-foreground">({r.stage})</span>
                        ) : null}
                      </TableCell>
                      <TableCell className="w-0 text-right">
                        {canEdit && r.kind === "config" && listed.has(r.source_id) && (
                          <UnskipButton slug={slug} sourceId={r.source_id} />
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </DataTable>
                {rows.length > MAX_ROWS && (
                  <p className="mt-3 mb-0 text-muted-foreground">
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
