"use client";
import { useActionState, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { type InviteState, invite } from "./actions";

const ROLES = ["owner", "developer", "viewer", "client"];

/** Invite someone (or add more projects for them) in one go: one email, any number of projects. */
export function InviteSheet({
  open,
  email,
  projects,
  onOpenChange,
}: {
  open: boolean;
  email?: string;
  projects: { slug: string; name: string }[];
  onOpenChange: (open: boolean) => void;
}) {
  const [state, action, pending] = useActionState<InviteState, FormData>(invite, null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  // Done: close, and the table behind shows the new rows. The parent remounts this sheet on each open.
  useEffect(() => {
    if (state?.ok) onOpenChange(false);
  }, [state, onOpenChange]);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="sm:max-w-md">
        <form action={action} className="flex h-full flex-col">
          <SheetHeader>
            <SheetTitle>{email ? "Add to projects" : "Invite person"}</SheetTitle>
            <SheetDescription>
              {email
                ? `Give ${email} access to more projects.`
                : "They get one email listing every project you pick. Someone who already has an account is added straight away."}
            </SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="person-email">Email</Label>
              <Input
                id="person-email"
                name="email"
                type="email"
                required
                defaultValue={email}
                readOnly={!!email}
                key={email ?? "new"}
              />
            </div>
            <fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
              <legend className="mb-1.5 text-sm font-medium">Projects</legend>
              {projects.length === 0 && <p className="m-0 text-muted-foreground">No projects yet.</p>}
              {projects.map((p) => {
                const on = picked.has(p.slug);
                return (
                  <div
                    key={p.slug}
                    className="flex min-h-11 items-center gap-2.5 border-t py-1.5 first:border-t-0"
                  >
                    <Checkbox
                      id={`pick-${p.slug}`}
                      name="project"
                      value={p.slug}
                      checked={on}
                      onCheckedChange={(c) =>
                        setPicked((s) => {
                          const n = new Set(s);
                          if (c) n.add(p.slug);
                          else n.delete(p.slug);
                          return n;
                        })
                      }
                    />
                    <Label htmlFor={`pick-${p.slug}`} className="min-w-0 flex-1 truncate font-normal">
                      {p.name}
                    </Label>
                    <NativeSelect
                      name={`role:${p.slug}`}
                      defaultValue="client"
                      disabled={!on}
                      aria-label={`Role in ${p.name}`}
                    >
                      {ROLES.map((r) => (
                        <NativeSelectOption key={r}>{r}</NativeSelectOption>
                      ))}
                    </NativeSelect>
                  </div>
                );
              })}
            </fieldset>
            {state?.error && (
              <p role="alert" className="m-0 text-sm text-destructive">
                {state.error}
              </p>
            )}
          </div>
          <SheetFooter>
            <Button type="submit" className="press" disabled={pending || picked.size === 0}>
              {pending ? "Sending…" : email ? "Add" : "Invite"}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
