import { project } from "@porter-hub/db";
import { parseSiteRepo, type SiteRepo } from "@porter-hub/porter/site-repo";
import { eq } from "drizzle-orm";
import * as github from "./github";
import type { Db } from "./permissions";
import { type Actor, access, audit, HttpError, staffActor } from "./projects";

type Env = Record<string, string | undefined>;

/**
 * Checks the repo (and branch) with PORTER_GITHUB_TOKEN when the web has it. Refuses only a definite 404; anything
 * else (no token, token refused, GitHub unreachable) saves with a warning. An empty branch becomes the repo's
 * default branch when GitHub says what it is.
 */
export async function checkOnGithub(
  site: SiteRepo,
  env: Env = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<{ branch: string | null; warning?: string }> {
  const token = env.PORTER_GITHUB_TOKEN;
  if (!token)
    return {
      branch: site.branch,
      warning:
        "PORTER_GITHUB_TOKEN isn't set on the hub, so the repo wasn't checked. Runs need it to clone a private repo.",
    };
  const path = site.branch
    ? `/repos/${site.repo}/branches/${encodeURIComponent(site.branch)}`
    : `/repos/${site.repo}`;
  let res: Response;
  try {
    res = await fetchImpl(`https://api.github.com${path}`, {
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
      },
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
    });
  } catch {
    return {
      branch: site.branch,
      warning: "Couldn't reach GitHub to check the repo; saved without checking.",
    };
  }
  if (res.status === 404)
    throw new HttpError(
      400,
      site.branch
        ? `GitHub has no branch ${site.branch} in ${site.repo}, or PORTER_GITHUB_TOKEN can't read that repo`
        : `GitHub has no repo ${site.repo}, or PORTER_GITHUB_TOKEN can't read it`,
    );
  if (!res.ok)
    return {
      branch: site.branch,
      warning: `GitHub answered ${res.status} when checking the repo (is PORTER_GITHUB_TOKEN still valid?); saved without checking.`,
    };
  if (site.branch) return { branch: site.branch };
  const body = (await res.json().catch(() => ({}))) as { default_branch?: unknown };
  return { branch: typeof body.default_branch === "string" ? body.default_branch : null };
}

/**
 * Sets (or, with an empty repo, clears) the project's Payload site repo. Staff only: the hub's token can read
 * every repo it was given, so a client member could otherwise probe for private repos (the GitHub check) or have
 * a run clone one. Refused before GitHub is asked anything. Records who set it; the worker re-checks them.
 */
export async function setSiteRepo(
  db: Db,
  actor: Actor,
  slug: string,
  input: { repo: string; branch?: string; dir?: string },
  env: Env = process.env,
  fetchImpl: typeof fetch = fetch,
) {
  const staff = await staffActor(db, actor);
  const { project: p } = await access(db, staff, slug, "push");
  const by = { siteRepoSetBy: actor.id, siteRepoSetAt: new Date() };
  if (!input.repo.trim()) {
    await db
      .update(project)
      .set({ siteRepo: null, siteBranch: null, siteDir: null, ...by })
      .where(eq(project.id, p.id));
    await audit(db, actor, p.id, "project.site_repo", p.id, { repo: null });
    return { repo: null, branch: null, dir: null, warning: undefined };
  }
  const parsed = parseSiteRepo(input);
  if (!parsed.ok) throw new HttpError(400, parsed.error);
  const { branch, warning } = await checkOnGithub(parsed.value, env, fetchImpl);
  const value = { ...parsed.value, branch };
  await db
    .update(project)
    .set({ siteRepo: value.repo, siteBranch: value.branch, siteDir: value.dir, ...by })
    .where(eq(project.id, p.id));
  await audit(db, actor, p.id, "project.site_repo", p.id, value);
  return { ...value, warning };
}

/**
 * The picker's lookups. Staff only, like saving, and refused before GitHub is asked anything: the token can read
 * every repo it was given, including other clients' private ones.
 */
export async function pickerLookup(
  db: Db,
  actor: Actor,
  slug: string,
  q: { kind: "repos" } | { kind: "branches"; repo: string } | { kind: "dirs"; repo: string; branch: string },
  env: Env = process.env,
  fetchImpl: typeof fetch = fetch,
) {
  const staff = await staffActor(db, actor);
  await access(db, staff, slug, "push");
  if (q.kind === "repos") return github.listRepos(env, fetchImpl);
  const parsed = parseSiteRepo({ repo: q.repo, branch: q.kind === "dirs" ? q.branch : null });
  if (!parsed.ok) throw new HttpError(400, parsed.error);
  const { repo, branch } = parsed.value;
  if (q.kind === "branches") return github.listBranches(repo, env, fetchImpl);
  if (!branch) throw new HttpError(400, "branch: pick a branch first");
  return github.detectConfigDirs(repo, branch, env, fetchImpl);
}
