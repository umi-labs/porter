"use client";
import { useActionState, useState } from "react";
import { type FoundrySite, FoundrySitePicker } from "@/components/porter/foundry-site-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { FoundrySites } from "@/lib/foundry-sites";
import { cn } from "@/lib/utils";
import { setFoundry } from "./actions";

type State = { saved?: string | null; error?: string } | null;

/**
 * Links this project to its Foundry site, which also sets its organisation. Picks from Foundry's own list
 * when the hub can reach it; otherwise the ref is typed (`<org>/<project>`).
 */
export function FoundryForm({
  slug,
  current,
  sites,
  taken,
}: {
  slug: string;
  current: string | null;
  sites: FoundrySites | null;
  taken: Record<string, string>;
}) {
  const [state, action, pending] = useActionState<State, FormData>(setFoundry.bind(null, slug), null);
  const orgs = sites?.ok ? sites.organisations : null;
  const find = (ref: string | null): FoundrySite | null => {
    for (const o of orgs ?? [])
      for (const s of o.sites) if (s.ref === ref) return { ref: s.ref, name: s.name, org: o.name };
    return null;
  };
  const [picked, setPicked] = useState<FoundrySite | null>(() => find(current));
  const bad = !!state?.error;
  return (
    <form action={action} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {orgs ? (
          <>
            <FoundrySitePicker
              organisations={orgs}
              value={picked}
              onChange={setPicked}
              taken={Object.fromEntries(Object.entries(taken).filter(([ref]) => ref !== current))}
            />
            <input type="hidden" name="ref" value={picked?.ref ?? ""} />
          </>
        ) : (
          <Input
            aria-label="Foundry site"
            name="ref"
            defaultValue={current ?? ""}
            placeholder="kirker/website"
            className={cn("min-w-0 flex-[1_1_240px] font-mono", bad && "animate-shake")}
            aria-invalid={bad || undefined}
          />
        )}
        <Button type="submit" disabled={pending || (!!orgs && !picked)} className="press">
          {current ? "Save" : "Connect"}
        </Button>
        {current && (
          <Button type="submit" name="clear" value="1" variant="outline" disabled={pending} className="press">
            Unlink
          </Button>
        )}
      </div>
      {sites && !sites.ok && (
        <p className="m-0 text-xs text-muted-foreground">
          Couldn't load Foundry's sites ({sites.error}), so type the ref instead.
        </p>
      )}
      {state?.error && (
        <p role="alert" className="m-0 text-sm text-destructive">
          {state.error}
        </p>
      )}
      {state && !state.error && (
        <p role="status" className="m-0 text-sm text-muted-foreground">
          {state.saved ? `Linked to ${state.saved}.` : "Unlinked."}
        </p>
      )}
    </form>
  );
}
