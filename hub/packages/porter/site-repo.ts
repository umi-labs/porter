import { parse, stringify } from "smol-toml";

/** The Payload site repo a project's runs clone for `[destination] config_dir`. */
export type SiteRepo = { repo: string; branch: string | null; dir: string };

/** Where the worker clones it, beside the project folder (`<scratch>/<run>/site`), so it is never packed. */
export const SITE_CLONE = "site";
/**
 * The config_dir a hub run uses: relative to the project folder, so it is the same string on every run. porter
 * fingerprints `[destination]`, and `load --apply` refuses when its dry run's fingerprint differs, so a per-run
 * absolute path would make every apply fail.
 */
export const siteConfigDir = (dir: string) => `../${SITE_CLONE}/${dir}`;
export const DEFAULT_SITE_DIR = "src";

const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
const SAFE = /^[A-Za-z0-9._/-]{1,255}$/;

/**
 * Checks and normalises the setting: `owner/name` (a github.com URL or a trailing `.git` is accepted), a branch
 * name or empty for the default branch, and a folder inside the repo (empty means `src`). Returns the problem in
 * words, or the clean value.
 */
export function parseSiteRepo(input: {
  repo: string;
  branch?: string | null;
  dir?: string | null;
}): { ok: true; value: SiteRepo } | { ok: false; error: string } {
  const repo = input.repo
    .trim()
    .replace(/^(https?:\/\/)?(www\.)?github\.com\//i, "")
    .replace(/\.git$/, "")
    .replace(/\/+$/, "");
  if (!REPO.test(repo) || /\/\.\.?$/.test(repo))
    return { ok: false, error: "repo: use owner/name, e.g. umi-labs/kirker-new-website" };
  const branch = (input.branch ?? "").trim() || null;
  if (
    branch &&
    (!SAFE.test(branch) ||
      branch.startsWith("-") ||
      branch.startsWith("/") ||
      /\.\.|\/\/|\/$|\.lock$/.test(branch))
  )
    return { ok: false, error: "branch: not a valid branch name" };
  const dir =
    (input.dir ?? "")
      .trim()
      .replace(/^\.\/+/, "")
      .replace(/\/+$/, "") || DEFAULT_SITE_DIR;
  if (
    !SAFE.test(dir) ||
    dir.startsWith("/") ||
    dir.startsWith("-") ||
    dir.split("/").some((p) => p === ".." || p === "")
  )
    return { ok: false, error: "folder: a path inside the repo, e.g. src" };
  return { ok: true, value: { repo, branch, dir } };
}

/** `[destination] config_dir` as written, or null. */
export function configDirOf(toml: string): string | null {
  const d = (parse(toml) as Record<string, unknown>).destination as Record<string, unknown> | undefined;
  return typeof d?.config_dir === "string" ? d.config_dir : null;
}

/** `toml` with `[destination] config_dir` set to `dir` (unchanged when there is no `[destination]`). */
export function withConfigDir(toml: string, dir: string) {
  const doc = parse(toml) as Record<string, unknown>;
  const d = doc.destination as Record<string, unknown> | undefined;
  if (!d || typeof d !== "object") return toml;
  doc.destination = { ...d, config_dir: dir };
  return stringify(doc);
}

/**
 * Env that makes git send the token as an HTTP header to github.com only, never on the command line or in a URL
 * (so not in `ps`, git's errors or the clone's .git/config). Also no prompts and no system/global git config.
 */
export function gitEnv(token: string | undefined): Record<string, string> {
  const base = { GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
  if (!token) return base;
  return {
    ...base,
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`,
  };
}
