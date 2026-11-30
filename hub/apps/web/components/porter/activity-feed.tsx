import { ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import { Chip, type State } from "@/components/porter/chip";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item";
import { fmtAgo } from "@/lib/format";
import type { attention, recentActivity } from "@/lib/overview";

const group = "animate-enter overflow-hidden rounded-lg bg-card ring-1 ring-foreground/10";
const rowCls = "rounded-none border-0 border-t px-4 py-3 first:border-t-0 hover:bg-muted/60";

const RUN: Record<string, { state: State; label: string }> = {
  queued: { state: "not-run", label: "Queued" },
  running: { state: "running", label: "Running" },
  failed: { state: "failed", label: "Failed" },
};

/** Runs going now or failed this week, and projects with problems. Nothing when all is well. */
export function Attention({ data }: { data: Awaited<ReturnType<typeof attention>> }) {
  if (data.runs.length === 0 && data.projects.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <h2 className="m-0 text-base font-semibold">Needs attention</h2>
      <ItemGroup className={group}>
        {data.projects.map((p) => (
          <Item key={`p:${p.slug}`} size="sm" className={rowCls} render={<Link href={`/p/${p.slug}`} />}>
            <ItemContent className="min-w-0">
              <ItemTitle className="w-full truncate text-sm font-semibold">{p.project}</ItemTitle>
              <ItemDescription>Latest version has problems</ItemDescription>
            </ItemContent>
            <ItemActions>
              <Chip state={p.state} label={p.label} />
              <ChevronRightIcon className="size-4 text-muted-foreground" aria-hidden="true" />
            </ItemActions>
          </Item>
        ))}
        {data.runs.map((r) => (
          <Item key={r.id} size="sm" className={rowCls} render={<Link href={`/p/${r.slug}/runs/${r.id}`} />}>
            <ItemContent className="min-w-0">
              <ItemTitle className="w-full truncate text-sm font-semibold">{r.project}</ItemTitle>
              <ItemDescription>Run started {fmtAgo(r.at)}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <Chip state={RUN[r.state].state} label={RUN[r.state].label} />
              <ChevronRightIcon className="size-4 text-muted-foreground" aria-hidden="true" />
            </ItemActions>
          </Item>
        ))}
      </ItemGroup>
    </section>
  );
}

type Event = Awaited<ReturnType<typeof recentActivity>>[number];
function verb(e: Event) {
  const d = (e.detail ?? {}) as { number?: number };
  switch (e.action) {
    case "version.commit":
      return d.number ? `pushed v${d.number}` : "pushed a version";
    case "run.create":
      return "started a run";
    case "upload.complete":
      return e.filename ? `uploaded ${e.filename}` : "uploaded a file";
    case "member.add":
      return "added a member";
    case "invitation.accept":
      return "joined";
    default:
      return e.action;
  }
}

/** The latest things that happened on the viewer's projects. */
export function ActivityFeed({ events }: { events: Event[] }) {
  if (events.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <h2 className="m-0 text-base font-semibold">Recent activity</h2>
      <ul className={`${group} m-0 list-none p-0`}>
        {events.map((e) => (
          <li
            key={e.id}
            className="flex flex-wrap items-baseline gap-x-1.5 border-t px-4 py-2.5 text-sm first:border-t-0"
          >
            <span className="font-medium">{e.actor ?? "Porter"}</span>
            <span>{verb(e)}</span>
            <span className="text-muted-foreground">
              ·{" "}
              <Link href={`/p/${e.slug}`} className="hover:underline">
                {e.project}
              </Link>{" "}
              · {fmtAgo(e.at)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
