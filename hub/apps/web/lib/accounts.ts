import { account, project, projectMember, session, user } from "@porter-hub/db";
import { and, count, eq, isNull } from "drizzle-orm";
import type { createAuth } from "./auth";
import type { Db } from "./permissions";
import { type Actor, audit, HttpError, staffActor } from "./projects";

/** Staff acting on someone else's account: never on their own. */
async function target(db: Db, actor: Actor, userId: string) {
  const staff = await staffActor(db, actor);
  if (userId === actor.id) throw new HttpError(409, "You can't do that to your own account");
  const [u] = await db.select({ id: user.id, email: user.email }).from(user).where(eq(user.id, userId));
  if (!u) throw new HttpError(404, "No such person");
  const [me] = await db.select({ email: user.email }).from(user).where(eq(user.id, actor.id));
  return { staff, u, by: me?.email ?? actor.id };
}

/** Blocks sign-in (enforced by Better Auth's admin plugin) and signs them out everywhere, CLI tokens included. */
export async function deactivateUser(db: Db, actor: Actor, userId: string) {
  const { staff, u, by } = await target(db, actor, userId);
  await db.transaction(async (tx) => {
    await tx
      .update(user)
      .set({ banned: true, banReason: `Deactivated by ${by}` })
      .where(eq(user.id, u.id));
    await tx.delete(session).where(eq(session.userId, u.id));
    await audit(tx, staff, null, "user.deactivate", u.id, { email: u.email });
  });
}

export async function reactivateUser(db: Db, actor: Actor, userId: string) {
  const { staff, u } = await target(db, actor, userId);
  await db.transaction(async (tx) => {
    await tx.update(user).set({ banned: false, banReason: null, banExpires: null }).where(eq(user.id, u.id));
    await audit(tx, staff, null, "user.reactivate", u.id, { email: u.email });
  });
}

/** Deletes the account (memberships, sessions and sign-in methods cascade). `confirmEmail` must match. */
export async function deleteUser(db: Db, actor: Actor, userId: string, confirmEmail: string) {
  const { staff, u } = await target(db, actor, userId);
  if (confirmEmail.trim().toLowerCase() !== u.email.toLowerCase())
    throw new HttpError(400, "Type their email address to confirm");
  await db.transaction(async (tx) => {
    await audit(tx, staff, null, "user.delete", u.id, { email: u.email });
    await tx.delete(user).where(eq(user.id, u.id));
  });
}

/** Names of live projects where this person is the only owner (left ownerless if they go). */
export async function orphanedProjects(db: Db, userId: string): Promise<string[]> {
  const owners = db
    .select({ projectId: projectMember.projectId, n: count().as("n") })
    .from(projectMember)
    .where(eq(projectMember.role, "owner"))
    .groupBy(projectMember.projectId)
    .as("owners");
  const rows = await db
    .select({ name: project.name })
    .from(projectMember)
    .innerJoin(project, eq(project.id, projectMember.projectId))
    .innerJoin(owners, eq(owners.projectId, projectMember.projectId))
    .where(
      and(
        eq(projectMember.userId, userId),
        eq(projectMember.role, "owner"),
        eq(owners.n, 1),
        isNull(project.archivedAt),
      ),
    )
    .orderBy(project.name);
  return rows.map((r) => r.name);
}

/** Whether the account has a password (a credential sign-in method). */
export async function hasPassword(db: Db, userId: string) {
  const [a] = await db
    .select({ id: account.id })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, "credential")));
  return !!a;
}

/** Staff send someone a password-reset link. Only for accounts that have a password. */
export async function sendPasswordReset(
  db: Db,
  auth: ReturnType<typeof createAuth>,
  actor: Actor,
  userId: string,
) {
  const { staff, u } = await target(db, actor, userId);
  if (!(await hasPassword(db, u.id))) throw new HttpError(409, "They don't sign in with a password");
  await auth.api.requestPasswordReset({ body: { email: u.email, redirectTo: "/reset-password" } });
  await audit(db, staff, null, "user.password_reset", u.id, { email: u.email });
}

export async function twoFactorEnabled(db: Db, userId: string) {
  const [u] = await db.select({ on: user.twoFactorEnabled }).from(user).where(eq(user.id, userId));
  return u?.on === true;
}

/** Password accounts without two-factor get the sidebar reminder (the only accounts it applies to). */
export async function shouldRemindTwoFactor(db: Db, userId: string) {
  return (await hasPassword(db, userId)) && !(await twoFactorEnabled(db, userId));
}
