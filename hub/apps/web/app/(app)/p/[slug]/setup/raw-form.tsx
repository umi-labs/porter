"use client";
import Link from "next/link";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { FieldDescription, FieldError } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { saveRaw } from "./actions";

type State = { saved?: number; error?: string } | null;

/** porter.toml as text: saved exactly as typed (comments kept), as a new version. */
export function RawTomlForm({ slug, toml, version }: { slug: string; toml: string; version: number | null }) {
  const [state, action, pending] = useActionState<State, FormData>(saveRaw.bind(null, slug), null);
  const [text, setText] = useState(toml);
  const changed = text !== toml;
  return (
    <form action={action} className="flex flex-col gap-3">
      <Textarea
        name="toml"
        aria-label="porter.toml"
        value={text}
        onChange={(e) => setText(e.target.value)}
        spellCheck={false}
        autoComplete="off"
        rows={Math.min(30, Math.max(10, text.split("\n").length + 1))}
        className="max-h-[70vh] overflow-auto font-mono text-xs leading-5"
      />
      <FieldDescription>
        Saved exactly as typed, comments included, as v{(version ?? 0) + 1}. It must be valid TOML; porter
        checks the rest when it runs. Put secrets in run secrets and name them with <code>*_env</code> keys.
      </FieldDescription>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="lg" disabled={pending || !changed} className="press h-9 px-4">
          {pending ? "Saving…" : "Save porter.toml"}
        </Button>
        {changed && (
          <Button type="button" variant="ghost" size="lg" className="press h-9" onClick={() => setText(toml)}>
            Discard changes
          </Button>
        )}
        {state?.saved != null && !changed && (
          <span className="text-muted-foreground">
            Saved as v{state.saved}. <Link href={`/p/${slug}#runs`}>Run it from the overview</Link>.
          </span>
        )}
        {state?.error && <FieldError className="w-full">{state.error}</FieldError>}
      </div>
    </form>
  );
}
