import { connect, member, organization, project, projectMember, user } from "@porter-hub/db";
import { runMigrations } from "@porter-hub/db/migrate";
import { freshDb } from "@porter-hub/db/test-helper";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { HttpError } from "./projects";
import { pickerLookup, setSiteRepo } from "./site-repo";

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
const KIRKER = "umi-labs/kirker-new-website";

beforeAll(async () => {
  fresh = await freshDb();
  await runMigrations(fresh.url);
  conn = connect(fresh.url);
  const now = new Date();
  for (const id of ["dev", "viewer", "staffer"])
    await conn.db
      .insert(user)
      .values({ id, name: id, email: `${id}@x.test`, emailVerified: true, createdAt: now, updatedAt: now });
  // The staff org (slug umi). "staffer" is staff but not a project member; "dev" is a push member, not staff.
  await conn.db.insert(organization).values({ id: "org", name: "Umi", slug: "umi", createdAt: now });
  await conn.db.insert(member).values({ id: "m1", organizationId: "org", userId: "staffer", createdAt: now });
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
  test("staff only, refused before GitHub is asked anything", async () => {
    const gh = github({ "/repos/a/b": { status: 200, body: { default_branch: "main" } } });
    expect(await status(setSiteRepo(conn.db, as("dev"), "kirker", { repo: "a/b" }, TOKEN, gh.f))).toBe(403);
    expect(await status(setSiteRepo(conn.db, as("viewer"), "kirker", { repo: "a/b" }, TOKEN, gh.f))).toBe(
      403,
    );
    expect(await status(setSiteRepo(conn.db, as("dev"), "kirker", { repo: "" }, TOKEN, gh.f))).toBe(403);
    expect(gh.calls).toEqual([]); // no probing for private repos through the check
    expect((await row()).siteRepo).toBeNull();
  });

  test("bad values refused", async () => {
    expect(await status(setSiteRepo(conn.db, as("staffer"), "kirker", { repo: "nope" }, {}))).toBe(400);
    expect(
      await status(setSiteRepo(conn.db, as("staffer"), "kirker", { repo: "a/b", dir: "../etc" }, {})),
    ).toBe(400);
  });

  test("without a token: saved as given, with a warning, recording who and when", async () => {
    const r = await setSiteRepo(conn.db, as("staffer"), "kirker", { repo: KIRKER }, {});
    expect(r).toMatchObject({ repo: KIRKER, branch: null, dir: "src" });
    expect(r.warning).toContain("PORTER_GITHUB_TOKEN isn't set");
    const p = await row();
    expect(p).toMatchObject({ siteRepo: KIRKER, siteBranch: null, siteDir: "src", siteRepoSetBy: "staffer" });
    expect(p.siteRepoSetAt).toBeInstanceOf(Date);
  });

  test("with a token: an empty branch becomes the default; a named one is checked; a 404 is refused", async () => {
    const gh = github({
      [`/repos/${KIRKER}`]: { status: 200, body: { default_branch: "prod" } },
      [`/repos/${KIRKER}/branches/staging`]: { status: 200 },
    });
    const r = await setSiteRepo(conn.db, as("staffer"), "kirker", { repo: KIRKER }, TOKEN, gh.f);
    expect(r).toEqual({ repo: KIRKER, branch: "prod", dir: "src", warning: undefined });
    expect(gh.calls[0]).toEqual({ url: `/repos/${KIRKER}`, auth: "Bearer github_pat_x" });

    const input = { repo: KIRKER, branch: "staging", dir: "apps/web/src" };
    await setSiteRepo(conn.db, as("staffer"), "kirker", input, TOKEN, gh.f);
    expect(await row()).toMatchObject({ siteBranch: "staging", siteDir: "apps/web/src" });

    const gone = { repo: KIRKER, branch: "gone" };
    expect(await status(setSiteRepo(conn.db, as("staffer"), "kirker", gone, TOKEN, gh.f))).toBe(400);
    expect((await row()).siteBranch).toBe("staging"); // unchanged
  });

  test("a refused token or GitHub down still saves, with a warning", async () => {
    const refused = github({ "/repos/a/b/branches/main": { status: 401 } }).f;
    const r = await setSiteRepo(
      conn.db,
      as("staffer"),
      "kirker",
      { repo: "a/b", branch: "main" },
      TOKEN,
      refused,
    );
    expect(r.warning).toContain("GitHub answered 401");
    const down = (async () => {
      throw new Error("offline");
    }) as typeof fetch;
    const d = await setSiteRepo(conn.db, as("staffer"), "kirker", { repo: "a/b" }, TOKEN, down);
    expect(d.warning).toContain("Couldn't reach GitHub");
  });

  test("an empty repo clears it", async () => {
    await setSiteRepo(conn.db, as("staffer"), "kirker", { repo: "" }, {});
    expect(await row()).toMatchObject({
      siteRepo: null,
      siteBranch: null,
      siteDir: null,
      siteRepoSetBy: "staffer",
    });
  });
});

describe("site repo picker lookups", () => {
  const QUERIES = [
    { kind: "repos" },
    { kind: "branches", repo: "a/b" },
    { kind: "dirs", repo: "a/b", branch: "main" },
  ] as const;

  test("non-staff get 403 before GitHub is asked anything", async () => {
    const gh = github({});
    for (const who of ["dev", "viewer"])
      for (const q of QUERIES)
        expect(await status(pickerLookup(conn.db, as(who), "kirker", q, TOKEN, gh.f))).toBe(403);
    expect(gh.calls).toEqual([]);
  });

  test("staff: asks GitHub with the token; bad repo or branch refused first", async () => {
    const gh = github({ "/repos/a/b/branches": { status: 200, body: [{ name: "main" }] } });
    expect(await pickerLookup(conn.db, as("staffer"), "kirker", QUERIES[1], TOKEN, gh.f)).toEqual({
      ok: true,
      branches: ["main"],
    });
    expect(gh.calls[0]).toEqual({ url: "/repos/a/b/branches", auth: "Bearer github_pat_x" });
    expect(
      await status(
        pickerLookup(conn.db, as("staffer"), "kirker", { kind: "branches", repo: "../x" }, TOKEN, gh.f),
      ),
    ).toBe(400);
    expect(
      await status(
        pickerLookup(
          conn.db,
          as("staffer"),
          "kirker",
          { kind: "dirs", repo: "a/b", branch: "-x" },
          TOKEN,
          gh.f,
        ),
      ),
    ).toBe(400);
    expect(gh.calls).toHaveLength(1);
  });
});
