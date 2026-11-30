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
import { cn } from "@/lib/utils";
import { type DeleteState, deleteAccount, orphans } from "./actions";

/** Deleting an account: type their email to confirm; warns about projects that would lose their only owner. */
export function DeleteSheet({
  person,
  staffDomain,
  onOpenChange,
}: {
  person: { id: string; email: string } | null;
  staffDomain: string;
  onOpenChange: (open: boolean) => void;
}) {
  const [state, action, pending] = useActionState<DeleteState, FormData>(
    (prev, f) => (person ? deleteAccount(person.id, prev, f) : Promise.resolve(prev)),
    null,
  );
  const [lost, setLost] = useState<string[]>([]);
  const [submitted, setSubmitted] = useState(false);
  // Bumped on each submit, so a repeated wrong entry replays the shake.
  const [submits, setSubmits] = useState(0);
  useEffect(() => {
    if (person) orphans(person.id).then(setLost, () => setLost([]));
  }, [person]);
  useEffect(() => {
    if (submitted && !pending && !state?.error) onOpenChange(false);
  }, [submitted, pending, state, onOpenChange]);
  const staff = !!person && !!staffDomain && person.email.toLowerCase().endsWith(`@${staffDomain}`);
  return (
    <Sheet open={!!person} onOpenChange={onOpenChange}>
      <SheetContent className="sm:max-w-md">
        <form
          action={action}
          onSubmit={() => {
            setSubmitted(true);
            setSubmits((n) => n + 1);
          }}
          className="flex h-full flex-col"
        >
          <SheetHeader>
            <SheetTitle>Delete account</SheetTitle>
            <SheetDescription>
              This removes {person?.email} and all their project access. It can't be undone.
            </SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6">
            {staff && (
              <p className="m-0 rounded-md bg-muted p-3 text-sm">
                They'll get a new account if they sign in with Google again. To keep them out, deactivate
                instead.
              </p>
            )}
            {lost.length > 0 && (
              <p className="m-0 rounded-md bg-muted p-3 text-sm">
                These projects will have no owner left: {lost.join(", ")}. Staff can still manage them from
                People.
              </p>
            )}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="confirm-email">Type {person?.email} to confirm</Label>
              <Input
                key={state?.error ? `bad-${submits}` : "ok"}
                id="confirm-email"
                name="confirm"
                autoComplete="off"
                required
                aria-invalid={!!state?.error || undefined}
                className={cn(state?.error && "animate-shake")}
              />
            </div>
            {state?.error && (
              <p role="alert" className="m-0 text-sm text-destructive">
                {state.error}
              </p>
            )}
          </div>
          <SheetFooter>
            <Button type="submit" variant="destructive" className="press" disabled={pending}>
              {pending ? "Deleting…" : "Delete account"}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
