import { auditLog, project, projectMember, run, upload, user } from "@porter-hub/db";
import { and, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { projectHeadline } from "./headline";
import { type Db, type Role, roleCan } from "./permissions";
import { type Actor, listProjects } from "./projects";

const ROLES: Role[] = ["owner", "developer", "viewer", "client"];
/** Roles that see runs (raw data); clients never do. */
const RAW = ROLES.filter((r) => roleCan(r, "view_raw"));
const WEEK = 7 * 86_400_000;

/** Events each kind of member sees in the feed. Secrets, shares and downloads never appear. */
const FEED_RAW = ["version.commit", "run.create", "upload.complete", "member.add", "invitation.accept"];
const FEED_CLIENT = ["version.commit", "upload.complete"];

/** What needs a look across the viewer's projects: live or recently failed runs, and projects with problems. */
/** `only`: limit to these project slugs (one organisation); omitted means all the viewer's projects. */
export async function attention(db: Db, actor: Actor, only?: string[]) {
  const runs = await db
    .select({ id: run.id, slug: project.slug, project: project.name, state: run.state, at: run.createdAt })
    .from(run)
    .innerJoin(project, eq(project.id, run.projectId))
    .innerJoin(
      projectMember,
      and(eq(projectMember.projectId, run.projectId), eq(projectMember.userId, actor.id)),
    )
    .where(
      and(
        isNull(project.archivedAt),
        only ? inArray(project.slug, only.length ? only : [""]) : undefined,
        inArray(projectMember.role, RAW),
        or(
          inArray(run.state, ["queued", "running"]),
          and(eq(run.state, "failed"), gt(run.finishedAt, new Date(Date.now() - WEEK))),
        ),
      ),
    )
    .orderBy(desc(run.createdAt));
  const projects = (await listProjects(db, actor)).flatMap((p) => {
    if (only && !only.includes(p.slug)) return [];
    const h = projectHeadline(p.latest?.status ?? null);
    return h && (h.state === "errors" || h.state === "interrupted")
      ? [{ slug: p.slug, project: p.name, state: h.state, label: h.label }]
      : [];
  });
  return {
    runs: runs as {
      id: string;
      slug: string;
      project: string;
      state: "queued" | "running" | "failed";
      at: Date;
    }[],
    projects,
  };
}

/** The latest events on the viewer's projects, filtered by what their role may see. */
export async function recentActivity(db: Db, actor: Actor, limit = 15, only?: string[]) {
  return db
    .select({
      id: auditLog.id,
      at: auditLog.createdAt,
      slug: project.slug,
      project: project.name,
      actor: user.name,
      action: auditLog.action,
      detail: auditLog.detail,
      filename: upload.filename,
    })
    .from(auditLog)
    .innerJoin(project, eq(project.id, auditLog.projectId))
    .innerJoin(
      projectMember,
      and(eq(projectMember.projectId, auditLog.projectId), eq(projectMember.userId, actor.id)),
    )
    .leftJoin(user, eq(user.id, auditLog.actorId))
    .leftJoin(
      upload,
      sql`${upload.id}::text = ${auditLog.targetId} and ${auditLog.action} = 'upload.complete'`,
    )
    .where(
      and(
        isNull(project.archivedAt),
        only ? inArray(project.slug, only.length ? only : [""]) : undefined,
        or(
          and(inArray(projectMember.role, RAW), inArray(auditLog.action, FEED_RAW)),
          and(eq(projectMember.role, "client"), inArray(auditLog.action, FEED_CLIENT)),
        ),
      ),
    )
    .orderBy(desc(auditLog.createdAt))
    .limit(limit);
}
