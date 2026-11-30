"use client";
import { useActionState, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { type InviteState, invite } from "./actions";
import { ProjectPicker } from "./project-picker";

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
  const [picked, setPicked] = useState<Map<string, string>>(new Map());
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
            <ProjectPicker projects={projects} picked={picked} onChange={setPicked} />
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
