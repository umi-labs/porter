import {
  auditLog,
  connect,
  member,
  organization,
  project,
  projectInvitation,
  projectMember,
  user,
} from "@porter-hub/db";
import { runMigrations } from "@porter-hub/db/migrate";
import { freshDb } from "@porter-hub/db/test-helper";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Mail } from "./mail";
import { addMember, inviteMail, listMembers, resendInvitations, staffActor } from "./projects";

let fresh: Awaited<ReturnType<typeof freshDb>>;
let conn: ReturnType<typeof connect>;
let db: ReturnType<typeof connect>["db"];

const code = (p: Promise<unknown>) =>
  p.then(
    () => 0,
    (e: { status?: number }) => e.status ?? -1,
  );
export const audited = async (action: string) =>
  (await db.select().from(auditLog).where(eq(auditLog.action, action))).length;

beforeAll(async () => {
  fresh = await freshDb();
  await runMigrations(fresh.url);
  conn = connect(fresh.url);
  db = conn.db;
  const now = new Date();
  for (const id of ["staff", "owner", "outsider"]) {
    await db
      .insert(user)
      .values({ id, name: id, email: `${id}@x.test`, emailVerified: true, createdAt: now, updatedAt: now });
  }
  await db.insert(organization).values({ id: "umi-org", name: "Umi", slug: "umi", createdAt: now });
  for (const id of ["staff", "owner"]) {
    await db
      .insert(member)
      .values({ id: `m-${id}`, organizationId: "umi-org", userId: id, role: "member", createdAt: now });
  }
  const [p] = await db.insert(project).values({ orgId: "umi-org", name: "Acme", slug: "acme" }).returning();
  await db.insert(projectMember).values({ projectId: p.id, userId: "owner", role: "owner" });
});
afterAll(async () => {
  await conn?.client.end();
  await fresh?.drop();
});

describe("staff actor", () => {
  test("staff actor manages a project it is not a member of", async () => {
    const s = await staffActor(db, { id: "staff" });
    await addMember(db, s, "acme", { email: "outsider@x.test", role: "viewer" });
    const members = await listMembers(db, s, "acme");
    expect(members.map((m) => m.email)).toContain("outsider@x.test");
  });
  test("non-staff cannot become a staff actor", async () => {
    expect(await code(staffActor(db, { id: "outsider" }))).toBe(403);
  });
  test("a plain actor without membership still gets 404", async () => {
    expect(
      await code(addMember(db, { id: "staff" }, "acme", { email: "owner@x.test", role: "viewer" })),
    ).toBe(404);
  });
});

const capture = () => {
  const sent: Mail[] = [];
  return { sent, send: async (m: Mail) => void sent.push(m) };
};
const acmeId = async () => (await db.select().from(project).where(eq(project.slug, "acme")))[0].id;

describe("resend", () => {
  test("resend refreshes the newest invite, drops older duplicates, and sends one mail", async () => {
    const pid = await acmeId();
    const day = 86_400_000;
    await db.insert(projectInvitation).values([
      {
        projectId: pid,
        email: "late@x.test",
        expiresAt: new Date(Date.now() - 9 * day),
        createdAt: new Date(Date.now() - 16 * day),
      },
      {
        projectId: pid,
        email: "late@x.test",
        expiresAt: new Date(Date.now() - day),
        createdAt: new Date(Date.now() - 8 * day),
      },
    ]);
    const { sent, send } = capture();
    await resendInvitations(db, await staffActor(db, { id: "staff" }), "late@x.test", null, send);
    const rows = await db
      .select()
      .from(projectInvitation)
      .where(and(eq(projectInvitation.projectId, pid), eq(projectInvitation.email, "late@x.test")));
    expect(rows).toHaveLength(1);
    expect(rows[0].expiresAt.getTime()).toBeGreaterThan(Date.now() + 6 * day);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("late@x.test");
    expect(await audited("invitation.resend")).toBe(1);
  });
  test("resend with nothing pending is 404", async () => {
    const s = await staffActor(db, { id: "staff" });
    expect(await code(resendInvitations(db, s, "nobody@x.test", null, null))).toBe(404);
  });
  test("resend for one project needs manage_members there", async () => {
    // outsider is a viewer on acme (added above): a member without manage_members gets 403.
    expect(await code(resendInvitations(db, { id: "outsider" }, "late@x.test", "acme", null))).toBe(403);
  });
  test("inviteMail lists every project", () => {
    const m = inviteMail(
      "a@x.test",
      [
        { project: "Acme", role: "client" },
        { project: "Kirker", role: "viewer" },
      ],
      new Date(),
    );
    expect(m.text).toContain("Acme (client)");
    expect(m.text).toContain("Kirker (viewer)");
    expect(m.subject).toContain("2 projects");
  });
});
