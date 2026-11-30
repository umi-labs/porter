import {
  account,
  member,
  organization,
  project,
  projectInvitation,
  projectMember,
  staffOrgSlug,
  user,
} from "@porter-hub/db";
import { and, desc, eq, inArray, isNull, notLike } from "drizzle-orm";
import { envMailer, type SendMail } from "./mail";
import type { Db, Role } from "./permissions";
import {
  type Actor,
  addMember,
  createInvitation,
  HttpError,
  inviteEmail,
  mailInvite,
  parse,
  removeMember,
  schemas,
  setRole,
  staffActor,
} from "./projects";

export type Membership = { slug: string; project: string; role: Role };
export type Person =
  | {
      kind: "user";
      id: string;
      name: string;
      email: string;
      staff: boolean;
      banned: boolean;
      twoFactor: boolean;
      hasPassword: boolean;
      memberships: Membership[];
    }
  | {
      kind: "invite";
      email: string;
      invites: { id: string; slug: string; project: string; role: Role; expiresAt: Date }[];
    };

/** Everyone with an account (bots aside), then emails that only have open invitations. Staff only. */
export async function listPeople(db: Db, actor: Actor): Promise<Person[]> {
  await staffActor(db, actor);
  const users = await db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      banned: user.banned,
      twoFactorEnabled: user.twoFactorEnabled,
    })
    .from(user)
    .where(notLike(user.email, "%porter.invalid"))
    .orderBy(user.name);
  const ids = users.map((u) => u.id);
  if (ids.length === 0) return [];
  const [staff, rows, passwords, invites] = await Promise.all([
    db
      .select({ userId: member.userId })
      .from(member)
      .innerJoin(organization, eq(organization.id, member.organizationId))
      .where(eq(organization.slug, staffOrgSlug())),
    db
      .select({
        userId: projectMember.userId,
        slug: project.slug,
        project: project.name,
        role: projectMember.role,
      })
      .from(projectMember)
      .innerJoin(project, eq(project.id, projectMember.projectId))
      .where(and(inArray(projectMember.userId, ids), isNull(project.archivedAt)))
      .orderBy(project.name),
    db
      .select({ userId: account.userId })
      .from(account)
      .where(and(inArray(account.userId, ids), eq(account.providerId, "credential"))),
    db
      .select({
        id: projectInvitation.id,
        email: projectInvitation.email,
        slug: project.slug,
        project: project.name,
        projectId: project.id,
        role: projectInvitation.role,
        expiresAt: projectInvitation.expiresAt,
      })
      .from(projectInvitation)
      .innerJoin(project, eq(project.id, projectInvitation.projectId))
      .where(and(isNull(projectInvitation.acceptedAt), isNull(project.archivedAt)))
      .orderBy(desc(projectInvitation.createdAt)),
  ]);
  const staffIds = new Set(staff.map((s) => s.userId));
  const withPassword = new Set(passwords.map((p) => p.userId));
  const byUser = new Map<string, Membership[]>();
  for (const { userId, ...m } of rows) byUser.set(userId, [...(byUser.get(userId) ?? []), m]);
  const accounts = new Set(users.map((u) => u.email.toLowerCase()));
  const byEmail = new Map<string, Extract<Person, { kind: "invite" }>>();
  for (const i of invites) {
    if (accounts.has(i.email)) continue;
    const p = byEmail.get(i.email) ?? { kind: "invite" as const, email: i.email, invites: [] };
    // Newest first, so the first row per project is the one a resend would refresh.
    if (!p.invites.some((x) => x.slug === i.slug))
      p.invites.push({ id: i.id, slug: i.slug, project: i.project, role: i.role, expiresAt: i.expiresAt });
    byEmail.set(i.email, p);
  }
  return [
    ...[...byEmail.values()].sort((a, b) => a.email.localeCompare(b.email)),
    ...users.map((u) => ({
      kind: "user" as const,
      id: u.id,
      name: u.name,
      email: u.email,
      staff: staffIds.has(u.id),
      banned: u.banned === true,
      twoFactor: u.twoFactorEnabled === true,
      hasPassword: withPassword.has(u.id),
      memberships: byUser.get(u.id) ?? [],
    })),
  ];
}

/**
 * Gives one email access to several projects at once. An existing account is added directly; otherwise one
 * invitation per project and a single email listing them all. Projects where they're already a member or
 * already invited are skipped. Staff only.
 */
export async function invitePerson(
  db: Db,
  actor: Actor,
  rawEmail: string,
  items: { slug: string; role: Role }[],
  send: SendMail | null = envMailer(),
) {
  const staff = await staffActor(db, actor);
  const email = parse(schemas.invite, { email: rawEmail }).email;
  const [existing] = await db.select({ id: user.id }).from(user).where(eq(user.email, email)).limit(1);
  const out = {
    invited: [] as string[],
    added: [] as string[],
    skipped: [] as string[],
    errors: [] as string[],
  };
  const mailed: { project: string; role: Role }[] = [];
  let expiresAt: Date | null = null;
  for (const { slug, role } of items) {
    try {
      if (existing) {
        await addMember(db, staff, slug, { email, role });
        out.added.push(slug);
      } else {
        const inv = await createInvitation(db, staff, slug, { email, role }, null);
        const [p] = await db.select({ name: project.name }).from(project).where(eq(project.slug, slug));
        mailed.push({ project: p.name, role });
        expiresAt = inv.expiresAt;
        out.invited.push(slug);
      }
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      // 409: already a member or already invited. Anything else (e.g. the project went away) is reported, and the
      // rest of the batch still goes ahead, so nothing made here is left un-mailed.
      if (e.status === 409) out.skipped.push(slug);
      else out.errors.push(`${slug}: ${e.message}`);
    }
  }
  if (expiresAt && send) mailInvite(send, await inviteEmail(db, actor.id, email, mailed, expiresAt));
  return out;
}

/**
 * Sets someone's project access to exactly `items` (live projects only): adds, changes roles and removes in one
 * go. Each project is its own change, so one refusal (e.g. the last owner) doesn't undo the rest. Staff only.
 */
export async function setAccess(db: Db, actor: Actor, userId: string, items: { slug: string; role: Role }[]) {
  const staff = await staffActor(db, actor);
  const [u] = await db.select({ email: user.email }).from(user).where(eq(user.id, userId));
  if (!u) throw new HttpError(404, "No such person");
  const current = await db
    .select({ slug: project.slug, name: project.name, role: projectMember.role })
    .from(projectMember)
    .innerJoin(project, eq(project.id, projectMember.projectId))
    .where(and(eq(projectMember.userId, userId), isNull(project.archivedAt)));
  const want = new Map(items.map((i) => [i.slug, i.role]));
  const out = {
    added: [] as string[],
    changed: [] as string[],
    removed: [] as string[],
    errors: [] as string[],
  };
  const attempt = async (name: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      return true;
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      out.errors.push(`${name}: ${e.message}`);
      return false;
    }
  };
  for (const c of current) {
    const role = want.get(c.slug);
    if (!role) {
      if (await attempt(c.name, () => removeMember(db, staff, c.slug, userId))) out.removed.push(c.slug);
    } else if (role !== c.role) {
      if (await attempt(c.name, () => setRole(db, staff, c.slug, userId, role))) out.changed.push(c.slug);
    }
  }
  const had = new Set(current.map((c) => c.slug));
  for (const [slug, role] of want) {
    if (had.has(slug)) continue;
    if (await attempt(slug, () => addMember(db, staff, slug, { email: u.email, role }))) out.added.push(slug);
  }
  return out;
}
