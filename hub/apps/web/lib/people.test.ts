import { auditLog, connect, member, organization, project, projectMember, user } from "@porter-hub/db";
import { runMigrations } from "@porter-hub/db/migrate";
import { freshDb } from "@porter-hub/db/test-helper";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { addMember, listMembers, staffActor } from "./projects";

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
