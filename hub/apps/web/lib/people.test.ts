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
import { invitePerson, listPeople, setAccess } from "./people";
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

describe("people", () => {
  test("lists people with memberships, staff without projects, and invite-only emails", async () => {
    const people = await listPeople(db, { id: "staff" });
    const staff = people.find((p) => p.kind === "user" && p.email === "staff@x.test");
    expect(staff).toMatchObject({ staff: true, memberships: [] });
    const owner = people.find((p) => p.kind === "user" && p.email === "owner@x.test");
    expect(owner).toMatchObject({
      staff: true,
      memberships: [{ slug: "acme", project: "Acme", role: "owner" }],
    });
    const late = people.find((p) => p.email === "late@x.test");
    expect(late?.kind).toBe("invite");
    expect(people[0].kind).toBe("invite");
  });
  test("service-key bots and the system user are not people", async () => {
    const now = new Date();
    await db.insert(user).values({
      id: "bot",
      name: "bot",
      email: "bot@service.porter.invalid",
      emailVerified: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(user).values({
      id: "porter-system",
      name: "Porter (system)",
      email: "system@porter.invalid",
      emailVerified: false,
      createdAt: now,
      updatedAt: now,
    });
    expect((await listPeople(db, { id: "staff" })).some((p) => p.email.endsWith("porter.invalid"))).toBe(
      false,
    );
  });
  test("invite to two projects makes two rows and one email; repeat skips both", async () => {
    await db.insert(project).values({ orgId: "umi-org", name: "Kirker", slug: "kirker" });
    const { sent, send } = capture();
    const items = [
      { slug: "acme", role: "client" as const },
      { slug: "kirker", role: "viewer" as const },
    ];
    const r = await invitePerson(db, { id: "staff" }, "two@x.test", items, send);
    expect(r.invited).toEqual(["acme", "kirker"]);
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toContain("2 projects");
    // A branded HTML version alongside the text: who invited them, the projects, and a sign-in button.
    expect(sent[0].html).toContain("/sign-in");
    expect(sent[0].html).toContain("Kirker");
    expect(sent[0].html).toContain("staff has invited you");
    const again = await invitePerson(db, { id: "staff" }, "two@x.test", items, send);
    expect(again.skipped).toEqual(["acme", "kirker"]);
    expect(sent).toHaveLength(1);
  });
  test("a project that fails mid-batch doesn't stop the rest, and what was made is still mailed", async () => {
    const { sent, send } = capture();
    const r = await invitePerson(
      db,
      { id: "staff" },
      "partial@x.test",
      [
        { slug: "acme", role: "client" },
        { slug: "gone", role: "client" },
      ],
      send,
    );
    expect(r.invited).toEqual(["acme"]);
    expect(r.errors).toEqual([expect.stringContaining("gone")]);
    expect(sent).toHaveLength(1);
  });
  test("invite of an existing account adds memberships, no invite mail", async () => {
    const { sent, send } = capture();
    const r = await invitePerson(
      db,
      { id: "staff" },
      "staff@x.test",
      [{ slug: "kirker", role: "developer" }],
      send,
    );
    expect(r.added).toEqual(["kirker"]);
    expect(sent).toHaveLength(0);
  });
  test("email is trimmed and lowercased", async () => {
    await invitePerson(db, { id: "staff" }, " New@X.test ", [{ slug: "acme", role: "client" }], null);
    const rows = await db.select().from(projectInvitation).where(eq(projectInvitation.email, "new@x.test"));
    expect(rows).toHaveLength(1);
  });
  test("a deactivated account is flagged", async () => {
    await db.update(user).set({ banned: true }).where(eq(user.id, "outsider"));
    const p = (await listPeople(db, { id: "staff" })).find((x) => x.email === "outsider@x.test");
    expect(p).toMatchObject({ kind: "user", banned: true });
    await db.update(user).set({ banned: false }).where(eq(user.id, "outsider"));
  });
  test("two-factor is flagged", async () => {
    await db.update(user).set({ twoFactorEnabled: true }).where(eq(user.id, "owner"));
    const p = (await listPeople(db, { id: "staff" })).find((x) => x.email === "owner@x.test");
    expect(p).toMatchObject({ kind: "user", twoFactor: true });
    await db.update(user).set({ twoFactorEnabled: false }).where(eq(user.id, "owner"));
  });
  test("non-staff is refused", async () => {
    expect(await code(listPeople(db, { id: "outsider" }))).toBe(403);
    expect(
      await code(invitePerson(db, { id: "outsider" }, "z@x.test", [{ slug: "acme", role: "client" }], null)),
    ).toBe(403);
  });
});

describe("manage access", () => {
  const rolesOf = async (userId: string) =>
    (
      await db
        .select({ slug: project.slug, role: projectMember.role })
        .from(projectMember)
        .innerJoin(project, eq(project.id, projectMember.projectId))
        .where(eq(projectMember.userId, userId))
    )
      .map((r) => `${r.slug}:${r.role}`)
      .sort();
  test("adds, changes and removes in one save", async () => {
    // outsider: viewer on acme (from earlier). Make them developer on acme and add kirker as client.
    const r = await setAccess(db, { id: "staff" }, "outsider", [
      { slug: "acme", role: "developer" },
      { slug: "kirker", role: "client" },
    ]);
    expect(r).toMatchObject({ added: ["kirker"], changed: ["acme"], removed: [], errors: [] });
    expect(await rolesOf("outsider")).toEqual(["acme:developer", "kirker:client"]);
    const again = await setAccess(db, { id: "staff" }, "outsider", [{ slug: "kirker", role: "client" }]);
    expect(again.removed).toEqual(["acme"]);
    expect(await rolesOf("outsider")).toEqual(["kirker:client"]);
  });
  test("the last owner can't be removed; the rest still saves", async () => {
    const r = await setAccess(db, { id: "staff" }, "owner", []);
    expect(r.errors).toEqual([expect.stringContaining("Acme")]);
    expect(await rolesOf("owner")).toContain("acme:owner");
  });
  test("non-staff is refused", async () => {
    expect(await code(setAccess(db, { id: "outsider" }, "owner", []))).toBe(403);
  });
});
