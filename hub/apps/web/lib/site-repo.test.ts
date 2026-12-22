import { connect, organization, project, projectMember, user } from "@porter-hub/db";
import { runMigrations } from "@porter-hub/db/migrate";
import { freshDb } from "@porter-hub/db/test-helper";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { HttpError } from "./projects";
import { setSiteRepo } from "./site-repo";

let fresh: Awaited<ReturnType<typeof freshDb>>;
let conn: ReturnType<typeof connect>;
let pid: string;
const as = (id: string) => ({ id });
const status = (p: Promise<unknown>) =>
  p.then(
    () => 200,
    (e) => (e instanceof HttpError ? e.status : Promise.reject(e)),
  );
const TOKEN = { PORTER_GITHUB_TOKEN: "github_pat_x" };
/** A fake GitHub: records the calls, answers by path. */
function github(answers: Record<string, { status: number; body?: unknown }>) {
  const calls: { url: string; auth: string | null }[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    calls.push({ url: u.pathname, auth: new Headers(init?.headers).get("authorization") });
    const a = answers[u.pathname] ?? { status: 404 };
    return new Response(JSON.stringify(a.body ?? {}), { status: a.status });
  }) as typeof fetch;
  return { f, calls };
}
const row = async () => (await conn.db.select().from(project).where(eq(project.id, pid)))[0];

beforeAll(async () => {
  fresh = await freshDb();
  await runMigrations(fresh.url);
  conn = connect(fresh.url);
  const now = new Date();
  for (const id of ["dev", "viewer"])
    await conn.db
      .insert(user)
      .values({ id, name: id, email: `${id}@x.test`, emailVerified: true, createdAt: now, updatedAt: now });
  await conn.db.insert(organization).values({ id: "org", name: "Umi", slug: "umi", createdAt: now });
  const [p] = await conn.db
    .insert(project)
    .values({ orgId: "org", name: "Kirker", slug: "kirker" })
    .returning();
  pid = p.id;
  await conn.db.insert(projectMember).values([
    { projectId: pid, userId: "dev", role: "developer" },
    { projectId: pid, userId: "viewer", role: "viewer" },
  ]);
});
afterAll(async () => {
  await conn?.client.end();
  await fresh?.drop();
});

describe("Payload site repo setting", () => {
  test("only push roles; bad values refused", async () => {
    expect(await status(setSiteRepo(conn.db, as("viewer"), "kirker", { repo: "a/b" }, {}))).toBe(403);
    expect(await status(setSiteRepo(conn.db, as("dev"), "kirker", { repo: "nope" }, {}))).toBe(400);
    expect(await status(setSiteRepo(conn.db, as("dev"), "kirker", { repo: "a/b", dir: "../etc" }, {}))).toBe(
      400,
    );
  });

  test("without a token: saved as given, with a warning", async () => {
    const r = await setSiteRepo(conn.db, as("dev"), "kirker", { repo: "umi-labs/kirker-new-website" }, {});
    expect(r).toMatchObject({ repo: "umi-labs/kirker-new-website", branch: null, dir: "src" });
    expect(r.warning).toContain("PORTER_GITHUB_TOKEN isn't set");
    expect(await row()).toMatchObject({
      siteRepo: "umi-labs/kirker-new-website",
      siteBranch: null,
      siteDir: "src",
    });
  });

  test("with a token: an empty branch becomes the default; a named one is checked; a 404 is refused", async () => {
    const gh = github({
      "/repos/umi-labs/kirker-new-website": { status: 200, body: { default_branch: "prod" } },
      "/repos/umi-labs/kirker-new-website/branches/staging": { status: 200 },
    });
    const r = await setSiteRepo(
      conn.db,
      as("dev"),
      "kirker",
      { repo: "umi-labs/kirker-new-website" },
      TOKEN,
      gh.f,
    );
    expect(r).toEqual({
      repo: "umi-labs/kirker-new-website",
      branch: "prod",
      dir: "src",
      warning: undefined,
    });
    expect(gh.calls[0]).toEqual({ url: "/repos/umi-labs/kirker-new-website", auth: "Bearer github_pat_x" });

    await setSiteRepo(
      conn.db,
      as("dev"),
      "kirker",
      { repo: "umi-labs/kirker-new-website", branch: "staging", dir: "apps/web/src" },
      TOKEN,
      gh.f,
    );
    expect(await row()).toMatchObject({ siteBranch: "staging", siteDir: "apps/web/src" });

    expect(
      await status(
        setSiteRepo(
          conn.db,
          as("dev"),
          "kirker",
          { repo: "umi-labs/kirker-new-website", branch: "gone" },
          TOKEN,
          gh.f,
        ),
      ),
    ).toBe(400);
    expect((await row()).siteBranch).toBe("staging"); // unchanged
  });

  test("a refused token or GitHub down still saves, with a warning", async () => {
    const r = await setSiteRepo(
      conn.db,
      as("dev"),
      "kirker",
      { repo: "a/b", branch: "main" },
      TOKEN,
      github({ "/repos/a/b/branches/main": { status: 401 } }).f,
    );
    expect(r.warning).toContain("GitHub answered 401");
    const down = (async () => {
      throw new Error("offline");
    }) as typeof fetch;
    expect((await setSiteRepo(conn.db, as("dev"), "kirker", { repo: "a/b" }, TOKEN, down)).warning).toContain(
      "Couldn't reach GitHub",
    );
  });

  test("an empty repo clears it", async () => {
    await setSiteRepo(conn.db, as("dev"), "kirker", { repo: "" }, {});
    expect(await row()).toMatchObject({ siteRepo: null, siteBranch: null, siteDir: null });
  });
});
