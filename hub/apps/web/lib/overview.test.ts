import { auditLog, connect, project, projectMember, projectVersion, run, user } from "@porter-hub/db";
import { runMigrations } from "@porter-hub/db/migrate";
import { freshDb } from "@porter-hub/db/test-helper";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { attention, recentActivity } from "./overview";

let fresh: Awaited<ReturnType<typeof freshDb>>;
let conn: ReturnType<typeof connect>;
let db: ReturnType<typeof connect>["db"];
const DAY = 86_400_000;
const ago = (ms: number) => new Date(Date.now() - ms);

beforeAll(async () => {
  fresh = await freshDb();
  await runMigrations(fresh.url);
  conn = connect(fresh.url);
  db = conn.db;
  const now = new Date();
  for (const id of ["dev", "cli"]) {
    await db.insert(user).values({
      id,
      name: id.toUpperCase(),
      email: `${id}@x.test`,
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    });
  }
  const { organization } = await import("@porter-hub/db");
  await db.insert(organization).values({ id: "umi-org", name: "Umi", slug: "umi", createdAt: now });
  const [a] = await db.insert(project).values({ orgId: "umi-org", name: "Alpha", slug: "a" }).returning();
  const [b] = await db.insert(project).values({ orgId: "umi-org", name: "Beta", slug: "b" }).returning();
  await db.insert(projectMember).values([
    { projectId: a.id, userId: "dev", role: "developer" },
    { projectId: a.id, userId: "cli", role: "client" },
    { projectId: b.id, userId: "dev", role: "developer" },
  ]);
  await db.insert(projectVersion).values({
    projectId: a.id,
    number: 1,
    snapshotKey: "k",
    summary: { stage_views: {}, open_issues: { error: 3 } },
  });
  await db.insert(run).values([
    { projectId: a.id, state: "failed", finishedAt: ago(DAY), createdAt: ago(DAY) },
    { projectId: a.id, state: "failed", finishedAt: ago(8 * DAY), createdAt: ago(8 * DAY) },
    { projectId: b.id, state: "running", createdAt: ago(60_000) },
    { projectId: a.id, state: "finished", finishedAt: ago(DAY), createdAt: ago(DAY) },
  ]);
  const row = (projectId: string, action: string, at: number, detail: object = {}) => ({
    projectId,
    actorId: "dev",
    action,
    targetType: action.split(".")[0],
    targetId: "t",
    detail,
    createdAt: ago(at),
  });
  await db
    .insert(auditLog)
    .values([
      row(a.id, "version.commit", 5000, { number: 1 }),
      row(a.id, "run.create", 4000),
      row(a.id, "secret.put", 3000),
      row(a.id, "upload.complete", 2000),
      row(b.id, "version.commit", 1000, { number: 7 }),
    ]);
});
afterAll(async () => {
  await conn?.client.end();
  await fresh?.drop();
});

describe("attention", () => {
  test("developer sees the recent failed run, the running one, and the errored project", async () => {
    const r = await attention(db, { id: "dev" });
    expect(r.runs.map((x) => `${x.slug}:${x.state}`).sort()).toEqual(["a:failed", "b:running"]);
    expect(r.projects).toEqual([expect.objectContaining({ slug: "a", state: "errors" })]);
  });
  test("old failed runs (8 days) are not attention", async () => {
    const r = await attention(db, { id: "dev" });
    expect(r.runs.filter((x) => x.state === "failed")).toHaveLength(1);
  });
  test("client sees the errored project but no runs", async () => {
    const r = await attention(db, { id: "cli" });
    expect(r.runs).toEqual([]);
    expect(r.projects.map((p) => p.slug)).toEqual(["a"]);
  });
});

describe("recent activity", () => {
  test("developer sees runs and pushes on all their projects, newest first", async () => {
    const feed = await recentActivity(db, { id: "dev" });
    expect(feed.map((e) => `${e.slug}:${e.action}`)).toEqual([
      "b:version.commit",
      "a:upload.complete",
      "a:run.create",
      "a:version.commit",
    ]);
    expect(feed[0]).toMatchObject({ actor: "DEV", project: "Beta" });
  });
  test("secrets never appear in the feed", async () => {
    const feed = await recentActivity(db, { id: "dev" });
    expect(feed.some((e) => e.action.startsWith("secret."))).toBe(false);
  });
  test("client sees only commit/upload events, and projects the viewer is not on never appear", async () => {
    const feed = await recentActivity(db, { id: "cli" });
    expect(feed.map((e) => e.action).sort()).toEqual(["upload.complete", "version.commit"]);
    expect(feed.every((e) => e.slug === "a")).toBe(true);
  });
  test("limit caps the feed", async () => {
    expect(await recentActivity(db, { id: "dev" }, 2)).toHaveLength(2);
  });
});

describe("one organisation", () => {
  test("activity and attention can be limited to some projects", async () => {
    const feed = await recentActivity(db, { id: "dev" }, 15, ["b"]);
    expect(feed.map((e) => e.slug)).toEqual(["b"]);
    const a = await attention(db, { id: "dev" }, ["a"]);
    expect(a.runs.every((r) => r.slug === "a")).toBe(true);
    expect(a.projects.map((p) => p.slug)).toEqual(["a"]);
    expect((await attention(db, { id: "dev" }, ["b"])).projects).toEqual([]);
  });
});
