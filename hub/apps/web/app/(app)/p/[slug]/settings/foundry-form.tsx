"use client";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { setFoundry } from "./actions";

type State = { saved?: string | null; error?: string } | null;

/** Links this project to its Foundry site by hand (`<org>/<project>`), which also sets its organisation. */
export function FoundryForm({ slug, current }: { slug: string; current: string | null }) {
  const [state, action, pending] = useActionState<State, FormData>(setFoundry.bind(null, slug), null);
  const bad = !!state?.error;
  return (
    <form action={action} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          key={state?.error ? `bad-${Date.now()}` : "ok"}
          aria-label="Foundry site"
          name="ref"
          defaultValue={current ?? ""}
          placeholder="kirker/website"
          className={cn("min-w-0 flex-[1_1_240px] font-mono", bad && "animate-shake")}
          aria-invalid={bad || undefined}
        />
        <Button type="submit" disabled={pending} className="press">
          Save
        </Button>
        {current && (
          <Button type="submit" name="clear" value="1" variant="outline" disabled={pending} className="press">
            Unlink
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
          {state.saved ? `Linked to ${state.saved}.` : "Unlinked."}
        </p>
      )}
    </form>
  );
}
