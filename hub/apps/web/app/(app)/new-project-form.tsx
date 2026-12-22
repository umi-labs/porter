"use client";
import { useActionState, useState } from "react";
import { type FoundrySite, FoundrySitePicker } from "@/components/porter/foundry-site-picker";
import { FORM_WIDTH } from "@/components/porter/frame";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { FoundrySites } from "@/lib/foundry-sites";
import { cn } from "@/lib/utils";
import { createFromFoundry, createProject } from "./actions";

/** Name, and an optional slug (made from the name when left empty). */
export function NewProjectForm({
  sites,
  taken = {},
}: {
  sites?: FoundrySites | null;
  taken?: Record<string, string>;
}) {
  const [state, action, pending] = useActionState<{ error?: string } | null, FormData>(createProject, null);
  const [fState, fAction, fPending] = useActionState<{ error?: string } | null, FormData>(
    createFromFoundry,
    null,
  );
  const [picked, setPicked] = useState<FoundrySite | null>(null);
  return (
    <Card className={cn("mt-6 w-full", FORM_WIDTH)}>
      <CardHeader>
        <CardTitle className="text-sm font-semibold">New project</CardTitle>
        <CardDescription>
          Then pick its source here, or run <code>porter hub link &lt;slug&gt;</code> in a local porter
          project.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form action={action} className="flex flex-wrap items-center gap-2" aria-label="New project">
          <div className="flex min-w-0 flex-[2_1_220px]">
            <Input
              aria-label="Project name"
              name="name"
              placeholder="Project name"
              required
              maxLength={120}
            />
          </div>
          <div className="flex min-w-0 flex-[1_1_160px]">
            <Input
              aria-label="Slug (optional)"
              name="slug"
              placeholder="slug (optional)"
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
              maxLength={60}
              title="Lowercase letters, digits and single hyphens"
              className="font-mono"
            />
          </div>
          <Button type="submit" size="lg" disabled={pending} className="press h-9 px-4">
            New project
          </Button>
          {state?.error && <FieldError className="w-full">{state.error}</FieldError>}
        </form>
        {sites?.ok && sites.organisations.length > 0 && (
          <form
            action={fAction}
            className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3"
            aria-label="New project from a Foundry site"
          >
            <span className="w-full text-xs text-muted-foreground">
              Or start from a Foundry site (its organisation comes with it):
            </span>
            <FoundrySitePicker
              organisations={sites.organisations}
              value={picked}
              onChange={setPicked}
              taken={taken}
            />
            <input type="hidden" name="ref" value={picked?.ref ?? ""} />
            <input type="hidden" name="name" value={picked?.name ?? ""} />
            <Button
              type="submit"
              size="lg"
              variant="outline"
              disabled={fPending || !picked}
              className="press h-9 px-4"
            >
              {picked && taken[picked.ref] ? "Open project" : "Create from Foundry"}
            </Button>
            {fState?.error && <FieldError className="w-full">{fState.error}</FieldError>}
          </form>
        )}
      </CardContent>
    </Card>
  );
}
