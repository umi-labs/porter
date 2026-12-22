"use client";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { type ActionState, unskip } from "../issues/actions";

/** Takes an item's `[[skip]]` entry out of porter.toml (a new version); the next run migrates it again. */
export function UnskipButton({ slug, sourceId }: { slug: string; sourceId: string }) {
  const [state, action, busy] = useActionState<ActionState, FormData>(unskip.bind(null, slug), null);
  return (
    <form action={action} className="flex flex-col items-end gap-1">
      <input type="hidden" name="sourceId" value={sourceId} />
      <Button type="submit" variant="outline" size="sm" disabled={busy} className="press">
        {busy ? "Saving…" : "Un-skip"}
      </Button>
      {state?.error && <FieldError className="text-xs">{state.error}</FieldError>}
    </form>
  );
}
