import { getDb } from "@porter-hub/db";
import { FolderIcon } from "lucide-react";
import Link from "next/link";
import { ActivityFeed } from "@/components/porter/activity-feed";
import { AppFrame } from "@/components/porter/app-frame";
import { Chip } from "@/components/porter/chip";
import { PageTitle } from "@/components/porter/frame";
import { SevDot } from "@/components/porter/severity";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Kbd } from "@/components/ui/kbd";
import { fmtAgo, fmtDateTime, fmtNum } from "@/lib/format";
import { foundrySites } from "@/lib/foundry-sites";
import { homeRow, lastRuns } from "@/lib/home";
import { orgContext } from "@/lib/org-context";
import { recentActivity } from "@/lib/overview";
import { roleCan } from "@/lib/permissions";
import { isStaff, listAllProjects, listProjects } from "@/lib/projects";
import { runLook } from "@/lib/run-look";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { STACK_TABLE } from "@/lib/view-parts";
import { NewProjectForm } from "./new-project-form";

export const dynamic = "force-dynamic";

// Layout and copy: docs/design/canvas/Hub-States.dc.html, "PROJECTS · EMPTY" and "PROJECTS · LIST WITH LONG NAMES".
export default async function Home() {
  const user = await requireUser();
  const db = getDb();
  const [mine, staff] = await Promise.all([listProjects(db, user), isStaff(db, user)]);
  const { only } = await orgContext(staff ? await listAllProjects(db) : mine);
  const projects = only ? mine.filter((p) => only.includes(p.slug)) : mine;
  // Runs are raw data: only for roles that may see them.
  const raw = projects.filter((p) => roleCan(p.role, "view_raw"));
  const [runs, events] = await Promise.all([
    lastRuns(
      db,
      raw.map((p) => p.id),
    ),
    recentActivity(db, user, 15, only),
  ]);
  // One row per project; anything that needs a look sorts first, so there's no separate "needs attention" list.
  const rows = projects
    .map((p) => {
      const last = runs.get(p.id);
      const r = homeRow(p.slug, p.latest, last);
      return { p, last, ...r, next: roleCan(p.role, "view_raw") ? r.next : null };
    })
    .sort((a, b) => a.weight - b.weight || a.p.name.localeCompare(b.p.name));
  const showRuns = raw.length > 0;
  const table = (
    <section className="animate-enter min-w-0 overflow-hidden rounded-lg bg-card text-sm ring-1 ring-foreground/10">
      <h2 className="m-0 flex items-baseline gap-2 px-4 pt-4 pb-3 text-base font-semibold">
        Projects{" "}
        <span className="text-sm font-normal text-muted-foreground tabular-nums">{fmtNum(rows.length)}</span>
      </h2>
      <table className={cn(STACK_TABLE, "sm:[&_td]:align-middle")}>
        <colgroup>
          <col />
          <col className="w-52" />
          <col className="w-40" />
          {showRuns && <col className="w-64" />}
          <col className="w-28" />
          {showRuns && <col className="w-52" />}
        </colgroup>
        <thead>
          <tr>
            <th>Project</th>
            <th>Status</th>
            <th>Latest version</th>
            {showRuns && <th>Last run</th>}
            <th className="text-right!">Open errors</th>
            {showRuns && <th>Next</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ p, last, headline, errors, next }) => {
            const look = last
              ? runLook({
                  ...last,
                  exit_code: last.exitCode,
                  stages: last.stages[0] === "all" ? "all" : last.stages,
                })
              : null;
            return (
              <tr key={p.id} className="relative transition-colors hover:bg-muted/40">
                <td data-wide>
                  <Link
                    href={`/p/${p.slug}`}
                    className="font-semibold underline-offset-4 outline-none after:absolute after:inset-0 hover:underline focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
                  >
                    {p.name}
                  </Link>
                  {p.summary && <div className="truncate text-xs text-muted-foreground">{p.summary}</div>}
                </td>
                <td>
                  {headline ? (
                    <Chip state={headline.state} label={headline.label} />
                  ) : (
                    <span className="text-muted-foreground">{p.latest ? "–" : "Nothing pushed"}</span>
                  )}
                </td>
                <td data-hide={!p.latest || undefined} className="tabular-nums text-muted-foreground">
                  {p.latest ? (
                    <span title={fmtDateTime(p.latest.createdAt)}>
                      <span className="text-foreground">v{p.latest.number}</span> ·{" "}
                      {fmtAgo(p.latest.createdAt)}
                    </span>
                  ) : (
                    <span>–</span>
                  )}
                </td>
                {showRuns && (
                  <td data-hide={!last || undefined}>
                    {last && look ? (
                      <Link
                        href={`/p/${p.slug}/runs/${last.id}`}
                        title={fmtDateTime(last.createdAt)}
                        className="relative z-10 inline-flex items-center gap-2 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {look.state ? <Chip state={look.state} label={look.label} /> : look.label}
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {fmtAgo(last.createdAt)}
                        </span>
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">–</span>
                    )}
                  </td>
                )}
                <td data-hide className="text-right tabular-nums">
                  {errors > 0 ? (
                    <span className="inline-flex items-center gap-1.5 font-medium text-err">
                      <SevDot severity="error" className="size-2" />
                      {fmtNum(errors)}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">0</span>
                  )}
                </td>
                {showRuns && (
                  <td data-hide={!next || undefined}>
                    {next ? (
                      <Link
                        href={next.href}
                        className={cn(
                          "relative z-10 rounded-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring",
                          next.urgent ? "text-err" : "text-primary",
                        )}
                      >
                        {next.label}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">Nothing to do</span>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
  return (
    <AppFrame user={user}>
      <PageTitle title="All projects" />
      {projects.length === 0 ? (
        <Empty className="animate-enter min-h-[260px] border bg-card">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FolderIcon />
            </EmptyMedia>
            <EmptyTitle className="text-base">
              {staff ? "No projects yet" : "Nothing has been shared with you yet."}
            </EmptyTitle>
            <EmptyDescription className="text-sm">
              {staff
                ? "Create one with New project below, or push one from porter on your computer."
                : "Projects appear here when your Umi team invites you to one."}
            </EmptyDescription>
          </EmptyHeader>
          {staff && (
            <EmptyContent>
              <span className="flex flex-wrap items-center justify-center gap-1.5 text-xs text-muted-foreground">
                From the CLI: <Kbd>porter hub login</Kbd>, then <Kbd>porter hub push</Kbd> from the project
              </span>
            </EmptyContent>
          )}
        </Empty>
      ) : (
        <div className="@container/home">
          <div className="grid grid-cols-1 items-start gap-6 @min-[1500px]/home:grid-cols-[minmax(0,1fr)_minmax(340px,420px)]">
            {table}
            <ActivityFeed events={events} />
          </div>
        </div>
      )}
      {staff && (
        <NewProjectForm
          sites={await foundrySites()}
          taken={Object.fromEntries(
            (await listAllProjects(db))
              .filter((p) => p.foundryRef)
              .map((p) => [p.foundryRef as string, p.name]),
          )}
        />
      )}
    </AppFrame>
  );
}
