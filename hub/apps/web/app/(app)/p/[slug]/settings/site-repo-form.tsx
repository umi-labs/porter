"use client";
import { type ReactNode, useActionState, useEffect, useRef, useState } from "react";
import { SearchPicker } from "@/components/porter/search-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { GhRepo } from "@/lib/github";
import { cn } from "@/lib/utils";
import { setSiteRepo, siteRepoLookup } from "./actions";

type State = { saved?: string | null; warning?: string; error?: string; at?: number } | null;
type Dir = { dir: string; file: string };

const field = (id: string, label: string, control: ReactNode) => (
  <div className="flex min-w-0 flex-col gap-1.5">
    <Label htmlFor={id}>{label}</Label>
    {control}
  </div>
);

/**
 * The Payload site's GitHub repo, branch and source folder, which hub runs clone for schema check and load.
 * Picked from what PORTER_GITHUB_TOKEN can read: choosing a repo fills in its default branch and finds the folder
 * holding payload.config.ts; changing the branch finds it again. Falls back to typing when GitHub can't list.
 */
export function SiteRepoForm({
  slug,
  current,
}: {
  slug: string;
  current: { repo: string | null; branch: string | null; dir: string | null };
}) {
  const [state, action, pending] = useActionState<State, FormData>(setSiteRepo.bind(null, slug), null);
  const [repo, setRepo] = useState(current.repo ?? "");
  const [branch, setBranch] = useState(current.branch ?? "");
  const [dir, setDir] = useState(current.dir ?? "");
  const [repos, setRepos] = useState<GhRepo[] | null>(null);
  const [branches, setBranches] = useState<string[]>([]);
  const [dirs, setDirs] = useState<Dir[]>([]);
  const [manual, setManual] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [dirNote, setDirNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Only the latest pick's answers count.
  const seq = useRef(0);

  const toManual = (why: string | null) => {
    setManual(true);
    setNote(why);
  };

  async function loadBranches(r: string) {
    const out = await siteRepoLookup(slug, { kind: "branches", repo: r });
    if (out.ok && "branches" in out) setBranches(out.branches);
  }

  async function detect(r: string, b: string) {
    const n = ++seq.current;
    setBusy(true);
    setDirNote(null);
    const out = await siteRepoLookup(slug, { kind: "dirs", repo: r, branch: b });
    if (n !== seq.current) return;
    setBusy(false);
    if (!out.ok) {
      setDirs([]);
      setDirNote(`Couldn't look for payload.config.ts (${out.reason}); type the folder.`);
      return;
    }
    const found = "dirs" in out ? out.dirs : [];
    setDirs(found);
    if (found[0]) setDir(found[0].dir);
    if (!found.length) setDirNote(`No payload.config.ts on ${b}. Type the folder that holds it.`);
    else if (!found[0].file.endsWith(".ts"))
      setDirNote(`${found[0].file} isn't .ts; Porter reads payload.config.ts only.`);
    else if (found.length > 1) setDirNote(`${found.length} Payload configs in this repo; pick the site's.`);
  }

  function pickRepo(r: GhRepo) {
    setRepo(r.fullName);
    setBranch(r.defaultBranch);
    setBranches([r.defaultBranch]);
    void loadBranches(r.fullName);
    void detect(r.fullName, r.defaultBranch);
  }

  function pickBranch(b: string) {
    setBranch(b);
    void detect(repo, b);
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on mount
  useEffect(() => {
    siteRepoLookup(slug, { kind: "repos" }).then((out) => {
      if (!out.ok) return toManual(`Can't list repos from GitHub (${out.reason}), so type them in.`);
      if (!("repos" in out)) return toManual(null);
      setRepos(out.repos);
      if (current.repo && !out.repos.some((r) => r.fullName === current.repo))
        return toManual(`${current.repo} isn't in the token's repo list, so it's typed in by hand.`);
      if (current.repo) void loadBranches(current.repo);
    });
  }, []);

  const bad = !!state?.error;
  const errorKey = bad ? `bad-${state?.at}` : "ok";
  const loading = !manual && repos === null;

  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        {manual || loading ? (
          <>
            {field(
              "site-repo",
              "Repository",
              <Input
                // Remounted per failed save so the shake replays.
                key={errorKey}
                id="site-repo"
                name="repo"
                value={repo}
                onChange={(e) => setRepo(e.target.value)}
                placeholder={loading ? "Loading repos…" : "owner/name"}
                disabled={loading}
                autoComplete="off"
                spellCheck={false}
                className={cn("font-mono", bad && "animate-shake")}
                aria-invalid={bad || undefined}
              />,
            )}
            {field(
              "site-branch",
              "Branch",
              <Input
                id="site-branch"
                name="branch"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                placeholder="default branch"
                disabled={loading}
                autoComplete="off"
                spellCheck={false}
                className="font-mono"
              />,
            )}
          </>
        ) : (
          <>
            <input type="hidden" name="repo" value={repo} />
            <input type="hidden" name="branch" value={branch} />
            {field(
              "site-repo",
              "Repository",
              <SearchPicker
                key={errorKey}
                id="site-repo"
                items={repos ?? []}
                value={repos?.find((r) => r.fullName === repo) ?? null}
                onChange={pickRepo}
                label={(r) => r.fullName}
                detail={(r) => `${r.defaultBranch}${r.private ? " · private" : ""}`}
                placeholder="Search repos…"
                empty="No repo the token can read matches."
                className={cn(bad && "animate-shake")}
                invalid={bad}
              />,
            )}
            {field(
              "site-branch",
              "Branch",
              <SearchPicker
                id="site-branch"
                items={branches.length ? branches : branch ? [branch] : []}
                value={branch || null}
                onChange={pickBranch}
                label={(b) => b}
                placeholder={repo ? "Search branches…" : "Pick a repo first"}
                empty="No branch matches."
              />,
            )}
          </>
        )}
        {!manual && dirs.length > 1 ? (
          <>
            <input type="hidden" name="dir" value={dir} />
            {field(
              "site-dir",
              "Payload source folder",
              <SearchPicker
                id="site-dir"
                items={dirs}
                value={dirs.find((d) => d.dir === dir) ?? null}
                onChange={(d) => setDir(d.dir)}
                label={(d) => d.dir}
                placeholder="Search folders…"
              />,
            )}
          </>
        ) : (
          field(
            "site-dir",
            "Payload source folder",
            <Input
              id="site-dir"
              name="dir"
              value={dir}
              onChange={(e) => setDir(e.target.value)}
              placeholder={busy ? "Finding…" : "src"}
              disabled={loading}
              autoComplete="off"
              spellCheck={false}
              className="font-mono"
            />,
          )
        )}
      </div>
      {(note || dirNote || busy) && (
        <p role="status" className="m-0 text-sm text-muted-foreground">
          {busy ? "Looking for payload.config.ts…" : [note, dirNote].filter(Boolean).join(" ")}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={pending || busy || !repo.trim()}>
          {pending ? "Saving…" : "Save"}
        </Button>
        {current.repo && (
          <Button type="submit" name="clear" value="1" variant="outline" disabled={pending}>
            Remove
          </Button>
        )}
        {!loading && !manual && (
          <Button type="button" variant="ghost" onClick={() => toManual(null)}>
            Type owner/name instead
          </Button>
        )}
        {manual && repos && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setManual(false);
              setNote(null);
            }}
          >
            Pick from GitHub
          </Button>
        )}
      </div>
      {state?.error && (
        <p role="alert" className="m-0 text-sm text-destructive">
          {state.error}
        </p>
      )}
      {state && !state.error && (
        <p role="status" className="m-0 text-sm text-muted-foreground">
          {state.saved ? `Saved: runs clone ${state.saved}.` : "Removed."}
          {state.warning ? ` ${state.warning}` : ""}
        </p>
      )}
    </form>
  );
}
