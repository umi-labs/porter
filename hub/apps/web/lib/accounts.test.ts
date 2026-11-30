import {
  account,
  connect,
  member,
  organization,
  project,
  projectInvitation,
  projectMember,
  session,
  user,
} from "@porter-hub/db";
import { runMigrations } from "@porter-hub/db/migrate";
import { freshDb } from "@porter-hub/db/test-helper";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import {
  deactivateUser,
  deleteUser,
  orphanedProjects,
  reactivateUser,
  sendPasswordReset,
  shouldRemindTwoFactor,
} from "./accounts";
import { createAuth, type Mail } from "./auth";

let fresh: Awaited<ReturnType<typeof freshDb>>;
let conn: ReturnType<typeof connect>;
let db: ReturnType<typeof connect>["db"];
let auth: ReturnType<typeof createAuth>;
let pid: string;
const sent: Mail[] = [];
const STAFF = { id: "staff" };

const code = (p: Promise<unknown>) =>
  p.then(
    () => 0,
    (e: { status?: number }) => e.status ?? -1,
  );
const sessionsOf = async (userId: string) =>
  (await db.select().from(session).where(eq(session.userId, userId))).length;
const idOf = async (email: string) => (await db.select().from(user).where(eq(user.email, email)))[0]?.id;

/** Signs `email` in with a magic link (inviting them first if they have no account); resolves to the token or null. */
async function magicSignIn(email: string): Promise<string | null> {
  if (!(await idOf(email)))
    await db
      .insert(projectInvitation)
      .values({ projectId: pid, email, expiresAt: new Date(Date.now() + 86_400_000) });
  sent.length = 0;
  await auth.api.signInMagicLink({ body: { email }, headers: new Headers() });
  const token =
    new URL(sent[0]?.text.match(/https?:\/\/\S+/)?.[0] ?? "http://x").searchParams.get("token") ?? "";
  try {
    const r = (await auth.api.magicLinkVerify({ query: { token }, headers: new Headers() })) as {
      token?: string;
    };
    return r?.token ?? null;
  } catch {
    return null;
  }
}

beforeAll(async () => {
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-test-secret-test-secret-0123");
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
  fresh = await freshDb();
  await runMigrations(fresh.url);
  conn = connect(fresh.url);
  db = conn.db;
  auth = createAuth({ db, sendMail: async (m) => void sent.push(m) });
  const now = new Date();
  await db.insert(user).values({
    id: "staff",
    name: "Staff",
    email: "staff@x.test",
    emailVerified: true,
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(organization).values({ id: "umi-org", name: "Umi", slug: "umi", createdAt: now });
  await db
    .insert(member)
    .values({ id: "m-staff", organizationId: "umi-org", userId: "staff", role: "member", createdAt: now });
  const [p] = await db.insert(project).values({ orgId: "umi-org", name: "Acme", slug: "acme" }).returning();
  pid = p.id;
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await conn?.client.end();
  await fresh?.drop();
});

describe("deactivate", () => {
  test("deactivated user loses sessions and cannot get a new one", async () => {
    const token = (await magicSignIn("cli@x.test")) as string;
    expect(token).toBeTruthy();
    const bearer = new Headers({ authorization: `Bearer ${token}` });
    expect(await auth.api.getSession({ headers: bearer })).toBeTruthy();
    const id = await idOf("cli@x.test");
    expect(await sessionsOf(id)).toBe(1);
    await deactivateUser(db, STAFF, id);
    expect(await sessionsOf(id)).toBe(0);
    // A CLI holding that bearer token is cut off at once.
    expect(await auth.api.getSession({ headers: bearer })).toBeNull();
    expect(await magicSignIn("cli@x.test")).toBeNull();
    expect(await sessionsOf(id)).toBe(0);
  });
  test("reactivate allows sign-in again", async () => {
    const id = await idOf("cli@x.test");
    await reactivateUser(db, STAFF, id);
    expect(await magicSignIn("cli@x.test")).toBeTruthy();
  });
  test("no action on yourself", async () => {
    expect(await code(deactivateUser(db, STAFF, "staff"))).toBe(409);
    expect(await code(deleteUser(db, STAFF, "staff", "staff@x.test"))).toBe(409);
  });
  test("non-staff is refused", async () => {
    const id = await idOf("cli@x.test");
    expect(await code(deactivateUser(db, { id }, "staff"))).toBe(403);
  });
});

describe("delete", () => {
  test("orphanedProjects lists projects where they are the only owner", async () => {
    const id = await idOf("cli@x.test");
    await db.update(projectMember).set({ role: "owner" }).where(eq(projectMember.userId, id));
    expect(await orphanedProjects(db, id)).toEqual(["Acme"]);
  });
  test("delete requires the typed email and cascades memberships", async () => {
    const id = await idOf("cli@x.test");
    expect(await code(deleteUser(db, STAFF, id, "wrong@x.test"))).toBe(400);
    await deleteUser(db, STAFF, id, " CLI@x.test ");
    expect(await idOf("cli@x.test")).toBeUndefined();
    expect((await db.select().from(projectMember).where(eq(projectMember.userId, id))).length).toBe(0);
  });
});

describe("password reset", () => {
  const credentialRows = async (userId: string) =>
    (
      await db
        .select()
        .from(account)
        .where(and(eq(account.userId, userId), eq(account.providerId, "credential")))
    ).length;
  const addUser = async (id: string, withPassword: boolean) => {
    const now = new Date();
    await db
      .insert(user)
      .values({ id, name: id, email: `${id}@x.test`, emailVerified: true, createdAt: now, updatedAt: now });
    if (withPassword) {
      const hash = await (await auth.$context).password.hash("old-password-123");
      await db.insert(account).values({
        id: `a-${id}`,
        accountId: id,
        providerId: "credential",
        userId: id,
        password: hash,
        createdAt: now,
        updatedAt: now,
      });
    }
  };
  test("reset for a password account mails a link", async () => {
    await addUser("pw", true);
    sent.length = 0;
    await sendPasswordReset(db, auth, STAFF, "pw");
    await vi.waitFor(() => expect(sent.some((m) => m.subject === "Reset your Porter password")).toBe(true));
    const m = sent.find((x) => x.subject === "Reset your Porter password");
    expect(m?.to).toBe("pw@x.test");
    expect(m?.text).toContain("reset-password");
  });
  test("reset request for a magic-link-only user sends nothing and creates no credential account", async () => {
    await addUser("nopw", false);
    sent.length = 0;
    await auth.api.requestPasswordReset({ body: { email: "nopw@x.test", redirectTo: "/reset-password" } });
    await new Promise((r) => setTimeout(r, 50));
    expect(sent).toHaveLength(0);
    expect(await credentialRows("nopw")).toBe(0);
  });
  test("the two-factor reminder is for password accounts without it", async () => {
    expect(await shouldRemindTwoFactor(db, "pw")).toBe(true);
    expect(await shouldRemindTwoFactor(db, "nopw")).toBe(false);
    await db.update(user).set({ twoFactorEnabled: true }).where(eq(user.id, "pw"));
    expect(await shouldRemindTwoFactor(db, "pw")).toBe(false);
  });
  test("staff reset of a user without a password is 409", async () => {
    expect(await code(sendPasswordReset(db, auth, STAFF, "nopw"))).toBe(409);
  });
});
