"use client";
import { useActionState, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type { Membership } from "@/lib/people";
import { type AccessState, saveAccess } from "./actions";
import { ProjectPicker } from "./project-picker";

/** One place to change someone's projects and roles: tick, untick, pick a role, save once. */
export function AccessSheet({
  person,
  projects,
  onOpenChange,
}: {
  person: { id: string; name: string; memberships: Membership[] } | null;
  projects: { slug: string; name: string }[];
  onOpenChange: (open: boolean) => void;
}) {
  const [state, action, pending] = useActionState<AccessState, FormData>(
    (prev, f) => (person ? saveAccess(person.id, prev, f) : Promise.resolve(prev)),
    null,
  );
  const [picked, setPicked] = useState(new Map<string, string>());
  useEffect(() => {
    if (person) setPicked(new Map(person.memberships.map((m) => [m.slug, m.role as string])));
  }, [person]);
  useEffect(() => {
    if (state?.ok) onOpenChange(false);
  }, [state, onOpenChange]);
  return (
    <Sheet open={!!person} onOpenChange={onOpenChange}>
      <SheetContent className="sm:max-w-md">
        <form action={action} className="flex h-full flex-col">
          <SheetHeader>
            <SheetTitle>Manage access</SheetTitle>
            <SheetDescription>
              Projects {person?.name} can open, and their role in each. Untick a project to remove them from
              it.
            </SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6">
            <ProjectPicker projects={projects} picked={picked} onChange={setPicked} />
            {state?.error && (
              <p role="alert" className="m-0 text-sm text-destructive">
                {state.error}
              </p>
            )}
          </div>
          <SheetFooter>
            <Button type="submit" className="press" disabled={pending}>
              {pending ? "Saving…" : "Save"}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
