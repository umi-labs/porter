/**
 * Read-only GitHub lookups for the site repo picker, with the hub's PORTER_GITHUB_TOKEN. Server side only: callers
 * gate them to staff (lib/site-repo.ts) before anything here runs, and the token never leaves this module.
 * Each answers `{ ok: false, reason }` instead of throwing when there's no token or GitHub fails, so the form can
 * fall back to typing.
 */
type Env = Record<string, string | undefined>;
export type GhRepo = { fullName: string; defaultBranch: string; private: boolean };
export type Lookup<T> = ({ ok: true } & T) | { ok: false; reason: string };

const API = "https://api.github.com";
/** Pages followed at most (100 per page). */
const MAX_PAGES = 20;
const NO_TOKEN = "PORTER_GITHUB_TOKEN isn't set on the hub";

class GhError extends Error {}

async function gh(url: string, token: string, fetchImpl: typeof fetch) {
  let res: Response;
  try {
    res = await fetchImpl(url, {
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
      },
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
  } catch {
    throw new GhError("Couldn't reach GitHub");
  }
  return res;
}

/** The `rel="next"` URL of a GitHub Link header, if it points back at the API. */
export function nextLink(link: string | null): string | null {
  const m = link
    ?.split(",")
    .find((p) => /rel="next"/.test(p))
    ?.match(/<([^>]+)>/);
  return m?.[1].startsWith(`${API}/`) ? m[1] : null;
}

/** Every page of a list endpoint, following Link headers. */
export async function allPages<T>(path: string, token: string, fetchImpl: typeof fetch): Promise<T[]> {
  const out: T[] = [];
  let url: string | null = `${API}${path}`;
  for (let i = 0; url && i < MAX_PAGES; i++) {
    const res = await gh(url, token, fetchImpl);
    if (!res.ok) throw new GhError(`GitHub answered ${res.status}`);
    out.push(...((await res.json()) as T[]));
    url = nextLink(res.headers.get("link"));
  }
  return out;
}

const failed = (e: unknown): { ok: false; reason: string } => {
  if (e instanceof GhError) return { ok: false, reason: e.message };
  throw e;
};

const REPO_TTL = 5 * 60_000;
// ponytail: one cached list per process, keyed by the token; per-user caching isn't needed with one hub token.
let repoCache: { token: string; at: number; repos: GhRepo[] } | null = null;
export const clearRepoCache = () => {
  repoCache = null;
};

/**
 * The organisation repos the token can read, cached 5 minutes. Without the affiliation filter GitHub also returns
 * the token owner's personal public repos, even for a fine-grained token that belongs to the organisation.
 */
export async function listRepos(
  env: Env = process.env,
  fetchImpl: typeof fetch = fetch,
  now = Date.now(),
): Promise<Lookup<{ repos: GhRepo[] }>> {
  const token = env.PORTER_GITHUB_TOKEN;
  if (!token) return { ok: false, reason: NO_TOKEN };
  if (repoCache?.token === token && now - repoCache.at < REPO_TTL)
    return { ok: true, repos: repoCache.repos };
  try {
    const raw = await allPages<{ full_name: string; default_branch: string; private: boolean }>(
      "/user/repos?per_page=100&sort=full_name&affiliation=organization_member",
      token,
      fetchImpl,
    );
    const repos = raw
      .map((r) => ({ fullName: r.full_name, defaultBranch: r.default_branch, private: r.private }))
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
    repoCache = { token, at: now, repos };
    return { ok: true, repos };
  } catch (e) {
    return failed(e);
  }
}

/** The repo's branch names. `repo` must already be a checked `owner/name`. */
export async function listBranches(
  repo: string,
  env: Env = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<Lookup<{ branches: string[] }>> {
  const token = env.PORTER_GITHUB_TOKEN;
  if (!token) return { ok: false, reason: NO_TOKEN };
  try {
    const raw = await allPages<{ name: string }>(`/repos/${repo}/branches?per_page=100`, token, fetchImpl);
    return { ok: true, branches: raw.map((b) => b.name) };
  } catch (e) {
    return failed(e);
  }
}

const CONFIG = /(^|\/)payload\.config\.(ts|js|mts)$/;

/**
 * The folders to suggest as Porter's config_dir, from a repo's file paths: the folder holding each
 * payload.config.(ts|js|mts), skipping node_modules and dot folders (porter's reader skips those too). The repo
 * root is ".". Porter reads only .ts, so .ts ones come first; a .js/.mts one is still offered, marked.
 */
export function configDirs(paths: string[]): { dir: string; file: string }[] {
  return paths
    .filter((p) => CONFIG.test(p) && !p.split("/").some((s) => s === "node_modules" || s.startsWith(".")))
    .map((file) => ({ dir: file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : ".", file }))
    .sort(
      (a, b) =>
        Number(!a.file.endsWith(".ts")) - Number(!b.file.endsWith(".ts")) || a.dir.localeCompare(b.dir),
    );
}

/**
 * Finds payload.config.* in the repo at `branch`. From the full tree when GitHub sends it whole; when the tree is
 * truncated (a huge repo), also asks the contents API about the usual spots: the root, src/, and apps/<x>/(src/).
 */
export async function detectConfigDirs(
  repo: string,
  branch: string,
  env: Env = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<Lookup<{ dirs: { dir: string; file: string }[]; truncated: boolean }>> {
  const token = env.PORTER_GITHUB_TOKEN;
  if (!token) return { ok: false, reason: NO_TOKEN };
  try {
    const res = await gh(
      `${API}/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
      token,
      fetchImpl,
    );
    if (!res.ok) throw new GhError(`GitHub answered ${res.status}`);
    const tree = (await res.json()) as { tree?: { path: string; type: string }[]; truncated?: boolean };
    const paths = (tree.tree ?? []).filter((t) => t.type === "blob").map((t) => t.path);
    if (tree.truncated) paths.push(...(await commonSpots(repo, branch, token, fetchImpl)));
    const seen = new Set<string>();
    const dirs = configDirs(paths).filter((d) => !seen.has(d.file) && !!seen.add(d.file));
    return { ok: true, dirs, truncated: !!tree.truncated };
  } catch (e) {
    return failed(e);
  }
}

/** The payload.config.* files that exist in the usual spots, via the contents API. */
async function commonSpots(repo: string, branch: string, token: string, fetchImpl: typeof fetch) {
  const ref = `?ref=${encodeURIComponent(branch)}`;
  const names = async (dir: string) => {
    const res = await gh(`${API}/repos/${repo}/contents${dir ? `/${dir}` : ""}${ref}`, token, fetchImpl);
    if (!res.ok) return [];
    const body = (await res.json()) as { name: string; path: string; type: string }[] | object;
    return Array.isArray(body) ? body : [];
  };
  const apps = (await names("apps")).filter((e) => e.type === "dir").map((e) => e.path);
  const dirs = ["", "src", ...apps.flatMap((a) => [a, `${a}/src`])];
  const listed = await Promise.all(dirs.map(names));
  return listed
    .flat()
    .filter((e) => e.type === "file")
    .map((e) => e.path);
}
