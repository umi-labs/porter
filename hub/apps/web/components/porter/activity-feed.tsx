import Link from "next/link";
import { fmtAgo, fmtDateTime } from "@/lib/format";
import type { recentActivity } from "@/lib/overview";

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

/** The latest things that happened on the viewer's projects. `compact` drops the project name (one project). */
export function ActivityFeed({
  events,
  title = "Recent activity",
  compact,
}: {
  events: Event[];
  title?: string;
  compact?: boolean;
}) {
  if (events.length === 0) return null;
  return (
    <section className="animate-enter overflow-hidden rounded-lg bg-card text-sm ring-1 ring-foreground/10">
      <h2 className="m-0 px-4 pt-4 pb-3 text-base font-semibold">{title}</h2>
      <ul className="m-0 list-none p-0">
        {events.map((e) => (
          <li key={e.id} className="flex items-baseline gap-3 border-t px-4 py-2.5">
            <span className="min-w-0 flex-1">
              <span className="font-medium">{e.actor ?? "Porter"}</span> {verb(e)}
              {!compact && (
                <>
                  {" "}
                  <span className="text-muted-foreground">on</span>{" "}
                  <Link href={`/p/${e.slug}`} className="font-medium underline-offset-4 hover:underline">
                    {e.project}
                  </Link>
                </>
              )}
            </span>
            <time
              dateTime={e.at.toISOString()}
              title={fmtDateTime(e.at)}
              className="flex-none text-xs text-muted-foreground tabular-nums"
            >
              {fmtAgo(e.at)}
            </time>
          </li>
        ))}
      </ul>
    </section>
  );
}
