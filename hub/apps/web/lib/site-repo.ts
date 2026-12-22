import { project } from "@porter-hub/db";
import { parseSiteRepo, type SiteRepo } from "@porter-hub/porter/site-repo";
import { eq } from "drizzle-orm";
import type { Db } from "./permissions";
import { type Actor, access, audit, HttpError } from "./projects";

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

/** Sets (or, with an empty repo, clears) the project's Payload site repo. Same permission as Setup (push). */
export async function setSiteRepo(
  db: Db,
  actor: Actor,
  slug: string,
  input: { repo: string; branch?: string; dir?: string },
  env: Env = process.env,
  fetchImpl: typeof fetch = fetch,
) {
  const { project: p } = await access(db, actor, slug, "push");
  if (!input.repo.trim()) {
    await db
      .update(project)
      .set({ siteRepo: null, siteBranch: null, siteDir: null })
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
    .set({ siteRepo: value.repo, siteBranch: value.branch, siteDir: value.dir })
    .where(eq(project.id, p.id));
  await audit(db, actor, p.id, "project.site_repo", p.id, value);
  return { ...value, warning };
}
