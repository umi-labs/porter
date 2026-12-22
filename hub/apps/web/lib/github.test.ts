import { beforeEach, describe, expect, test } from "vitest";
import { clearRepoCache, configDirs, detectConfigDirs, listBranches, listRepos, nextLink } from "./github";

const TOKEN = { PORTER_GITHUB_TOKEN: "github_pat_x" };
type Answer = { status?: number; body: unknown; next?: string };
/** A fake GitHub keyed by path + query; `next` becomes a Link header. Records every URL asked for. */
function github(answers: Record<string, Answer>) {
  const calls: string[] = [];
  const f = (async (url: string) => {
    const u = new URL(url);
    const key = u.pathname + u.search;
    calls.push(key);
    const a = answers[key];
    if (!a) return new Response("{}", { status: 404 });
    const headers = a.next
      ? { link: `<https://api.github.com${a.next}>; rel="next", <x>; rel="last"` }
      : undefined;
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200, headers });
  }) as typeof fetch;
  return { f, calls };
}

describe("configDirs", () => {
  test("one config: its folder", () => {
    expect(configDirs(["package.json", "src/payload.config.ts", "src/collections/Pages.ts"])).toEqual([
      { dir: "src", file: "src/payload.config.ts" },
    ]);
  });

  test("a monorepo: every app, .ts first", () => {
    expect(
      configDirs([
        "apps/web/src/payload.config.ts",
        "apps/cms/payload.config.mts",
        "apps/admin/src/payload.config.ts",
      ]),
    ).toEqual([
      { dir: "apps/admin/src", file: "apps/admin/src/payload.config.ts" },
      { dir: "apps/web/src", file: "apps/web/src/payload.config.ts" },
      { dir: "apps/cms", file: "apps/cms/payload.config.mts" },
    ]);
  });

  test("none, and node_modules / dot folders ignored", () => {
    expect(
      configDirs([
        "node_modules/payload/payload.config.ts",
        "apps/web/node_modules/x/src/payload.config.ts",
        ".next/server/payload.config.js",
        "src/payload.config.ts.bak",
        "src/not-payload.config.ts",
      ]),
    ).toEqual([]);
  });

  test("at the repo root: '.'", () => {
    expect(configDirs(["payload.config.js"])).toEqual([{ dir: ".", file: "payload.config.js" }]);
  });
});

describe("pagination", () => {
  beforeEach(clearRepoCache);

  test("nextLink reads rel=next and ignores links off the API", () => {
    expect(nextLink('<https://api.github.com/user/repos?page=2>; rel="next"')).toBe(
      "https://api.github.com/user/repos?page=2",
    );
    expect(nextLink('<https://evil.test/x>; rel="next"')).toBeNull();
    expect(nextLink('<https://api.github.com/x?page=1>; rel="prev"')).toBeNull();
    expect(nextLink(null)).toBeNull();
  });

  test("repos: follows every page, sorted, then cached for 5 minutes", async () => {
    const r = (n: string, priv = true) => ({ full_name: n, default_branch: "main", private: priv });
    const gh = github({
      "/user/repos?per_page=100&sort=full_name&affiliation=organization_member": {
        body: [r("umi/b"), r("umi/a")],
        next: "/user/repos?page=2",
      },
      "/user/repos?page=2": { body: [r("umi/c", false)], next: "/user/repos?page=3" },
      "/user/repos?page=3": { body: [] },
    });
    const out = await listRepos(TOKEN, gh.f, 1000);
    expect(out).toEqual({
      ok: true,
      repos: [
        { fullName: "umi/a", defaultBranch: "main", private: true },
        { fullName: "umi/b", defaultBranch: "main", private: true },
        { fullName: "umi/c", defaultBranch: "main", private: false },
      ],
    });
    expect(gh.calls).toHaveLength(3);
    await listRepos(TOKEN, gh.f, 1000 + 4 * 60_000);
    expect(gh.calls).toHaveLength(3); // cached
    await listRepos(TOKEN, gh.f, 1000 + 6 * 60_000);
    expect(gh.calls).toHaveLength(6); // expired
  });

  test("branches: follows every page", async () => {
    const gh = github({
      "/repos/umi/a/branches?per_page=100": {
        body: [{ name: "main" }],
        next: "/repos/umi/a/branches?page=2",
      },
      "/repos/umi/a/branches?page=2": { body: [{ name: "dev" }] },
    });
    expect(await listBranches("umi/a", TOKEN, gh.f)).toEqual({ ok: true, branches: ["main", "dev"] });
  });

  test("no token or GitHub failing: a reason, not a throw", async () => {
    const gh = github({ "/repos/umi/a/branches?per_page=100": { status: 401, body: {} } });
    expect(await listRepos({}, gh.f)).toMatchObject({ ok: false });
    expect(await listBranches("umi/a", TOKEN, gh.f)).toEqual({ ok: false, reason: "GitHub answered 401" });
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    expect(await listRepos(TOKEN, down)).toEqual({ ok: false, reason: "Couldn't reach GitHub" });
    expect(gh.calls).toHaveLength(1); // no token: GitHub not asked
  });
});

describe("detectConfigDirs", () => {
  test("from the full tree", async () => {
    const gh = github({
      "/repos/umi/a/git/trees/main?recursive=1": {
        body: {
          truncated: false,
          tree: [
            { path: "src/payload.config.ts", type: "blob" },
            { path: "src", type: "tree" },
          ],
        },
      },
    });
    expect(await detectConfigDirs("umi/a", "main", TOKEN, gh.f)).toEqual({
      ok: true,
      truncated: false,
      dirs: [{ dir: "src", file: "src/payload.config.ts" }],
    });
  });

  test("truncated tree: also checks the usual spots with the contents API", async () => {
    const f = (path: string) => ({ name: path.split("/").pop(), path, type: "file" });
    const d = (path: string) => ({ name: path.split("/").pop(), path, type: "dir" });
    const gh = github({
      "/repos/umi/a/git/trees/feat%2Fx?recursive=1": { body: { truncated: true, tree: [] } },
      "/repos/umi/a/contents?ref=feat%2Fx": { body: [f("package.json"), d("apps")] },
      "/repos/umi/a/contents/apps?ref=feat%2Fx": { body: [d("apps/cms"), d("apps/web")] },
      "/repos/umi/a/contents/apps/cms/src?ref=feat%2Fx": { body: [f("apps/cms/src/payload.config.ts")] },
    });
    expect(await detectConfigDirs("umi/a", "feat/x", TOKEN, gh.f)).toEqual({
      ok: true,
      truncated: true,
      dirs: [{ dir: "apps/cms/src", file: "apps/cms/src/payload.config.ts" }],
    });
  });
});
