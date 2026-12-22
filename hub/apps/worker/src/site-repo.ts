import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { gitEnv, type SiteRepo } from "@porter-hub/porter";

const execFileP = promisify(execFile);

/** Thrown with a message fit for the run's error (no git dump, no token). */
export class CloneError extends Error {}

/**
 * Shallow-clones the Payload site repo into `into` and returns the commit. The token reaches git only through
 * env (an http header for github.com), never in args or the URL. `base` is the git host (tests use file://).
 */
export async function cloneSite(o: {
  site: SiteRepo;
  into: string;
  token?: string;
  env: Record<string, string>;
  base?: string;
  timeoutMs?: number;
}) {
  const { repo, branch, dir } = o.site;
  const where = `${repo}${branch ? ` (branch ${branch})` : ""}`;
  const url = `${o.base ?? "https://github.com"}/${repo}.git`;
  const env = { ...o.env, ...gitEnv(o.token) };
  const git = (args: string[]) =>
    execFileP("git", args, { env, timeout: o.timeoutMs ?? 300_000, maxBuffer: 1 << 20 });
  try {
    await git([
      "clone",
      "--depth",
      "1",
      "--single-branch",
      "--no-tags",
      ...(branch ? ["--branch", branch] : []),
      "--",
      url,
      o.into,
    ]);
  } catch (e) {
    const x = e as { code?: string; stderr?: string; killed?: boolean };
    if (x.code === "ENOENT") throw new CloneError("git is not installed on the worker");
    if (x.killed) throw new CloneError(`cloning ${where} took too long`);
    const fatal = (x.stderr ?? "")
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => /^(fatal|error|remote):/.test(l))
      .at(-1)
      ?.slice(0, 200);
    const why = o.token
      ? "the repo or branch doesn't exist, or PORTER_GITHUB_TOKEN can't read it"
      : "PORTER_GITHUB_TOKEN is not set on the worker, and the repo isn't public or doesn't exist";
    throw new CloneError(
      `couldn't clone the Payload site repo ${where}: ${why}${fatal ? ` (git: ${fatal})` : ""}`,
    );
  }
  const sha = (await git(["-C", o.into, "rev-parse", "HEAD"])).stdout.trim();
  const isDir = await stat(join(o.into, dir)).then(
    (s) => s.isDirectory(),
    () => false,
  );
  if (!isDir)
    throw new CloneError(`the Payload site repo ${where} has no folder ${dir}; fix the folder in Settings`);
  return { sha };
}
