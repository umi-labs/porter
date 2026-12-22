"use client";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { setSiteRepo } from "./actions";

type State = { saved?: string | null; warning?: string; error?: string; at?: number } | null;

/** The Payload site's GitHub repo, branch and source folder, which hub runs clone for schema check and load. */
export function SiteRepoForm({
  slug,
  current,
}: {
  slug: string;
  current: { repo: string | null; branch: string | null; dir: string | null };
}) {
  const [state, action, pending] = useActionState<State, FormData>(setSiteRepo.bind(null, slug), null);
  const [repo, setRepo] = useState(current.repo ?? "");
  const bad = !!state?.error;
  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor="site-repo">Repository</Label>
          <Input
            // Remounted per failed save so the shake replays.
            key={bad ? `bad-${state?.at}` : "ok"}
            id="site-repo"
            name="repo"
            value={repo}
            onChange={(e) => setRepo(e.target.value)}
            placeholder="umi-labs/kirker-new-website"
            autoComplete="off"
            spellCheck={false}
            className={cn("font-mono", bad && "animate-shake")}
            aria-invalid={bad || undefined}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor="site-branch">Branch</Label>
          <Input
            id="site-branch"
            name="branch"
            defaultValue={current.branch ?? ""}
            placeholder="default branch"
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor="site-dir">Payload source folder</Label>
          <Input
            id="site-dir"
            name="dir"
            defaultValue={current.dir ?? ""}
            placeholder="src"
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={pending || !repo.trim()}>
          {pending ? "Saving…" : "Save"}
        </Button>
        {current.repo && (
          <Button type="submit" name="clear" value="1" variant="outline" disabled={pending}>
            Remove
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
