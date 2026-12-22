import type { Db } from "./permissions";
import { type Actor, access } from "./projects";
import { resolveShare, type SharePage, shareAllows } from "./shares";
import { latestSnapshot } from "./snapshot-reader";

/** Staff/client view of a project: checks `action` (404 non-member, 403 lacking it), then loads the latest snapshot (null if none yet). */
export async function loadProject(db: Db, actor: Actor, slug: string, action: "view" | "view_raw") {
  const { project, role } = await access(db, actor, slug, action);
  return { project, role, snap: await latestSnapshot(db, project.id) };
}

/**
 * A share link's view of one page, or null (render 404) if the token is bad or its scope doesn't reach `page`.
 * `name` is the report asked for on the "report" page: a single-report link opens that one and no other.
 */
export async function loadShare(db: Db, token: string, page: SharePage, name?: string) {
  const link = await resolveShare(db, token);
  if (!link || !shareAllows(link.scope, page)) return null;
  if (link.scope === "single-report" && (!link.report || (page === "report" && name !== link.report)))
    return null;
  return {
    project: link.project,
    scope: link.scope,
    report: link.report,
    expiresAt: link.expiresAt,
    snap: await latestSnapshot(db, link.project.id),
  };
}
