"use client";
import { createContext, type ReactNode, use, useActionState, useEffect, useState } from "react";
import type { ActionState } from "@/app/(app)/p/[slug]/issues/actions";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldDescription, FieldError } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";

export type SkipAction = (prev: ActionState, f: FormData) => Promise<ActionState>;
type Item = { id: string; title: string };
type Ctx = { items: Item[]; picked: Item[]; toggle: (ids: string[], on: boolean) => void };
const Picked = createContext<Ctx>({ items: [], picked: [], toggle: () => {} });

/** Holds which of the rows on this page are ticked. `items`: the ones that can be skipped, one per source id. */
export function BulkSkip({ items, children }: { items: Item[]; children: ReactNode }) {
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
  // Only what is on screen counts: a tick never survives a page or filter change out of sight, or a finished skip.
  const picked = items.filter((x) => ids.has(x.id));
  const toggle = (which: string[], on: boolean) => {
    const next = new Set(picked.map((x) => x.id));
    for (const id of which) on ? next.add(id) : next.delete(id);
    setIds(next);
  };
  return <Picked value={{ items, picked, toggle }}>{children}</Picked>;
}

/** One row's tick box. Rows about the same item tick together. */
export function SkipBox({ id, title }: Item) {
  const { picked, toggle } = use(Picked);
  return (
    <Checkbox
      className="mt-0.5"
      aria-label={`Select ${title}`}
      checked={picked.some((x) => x.id === id)}
      onCheckedChange={(on) => toggle([id], on)}
    />
  );
}

export function SkipAllBox() {
  const { items, picked, toggle } = use(Picked);
  const all = items.length > 0 && picked.length === items.length;
  return (
    <Checkbox
      aria-label="Select every item on this page"
      disabled={!items.length}
      checked={all}
      indeterminate={picked.length > 0 && !all}
      onCheckedChange={(on) =>
        toggle(
          items.map((x) => x.id),
          on,
        )
      }
    />
  );
}

/** "3 items selected · Skip…", shown once something is ticked, and the sheet that asks for the one reason. */
export function BulkSkipBar({ action }: { action: SkipAction }) {
  const { items, picked, toggle } = use(Picked);
  const [open, setOpen] = useState(false);
  // Fixed when the sheet opens, so it doesn't count down to nothing while it closes after a save.
  const [asked, setAsked] = useState<Item[]>([]);
  const [state, submit, busy] = useActionState<ActionState, FormData>(action, null);
  // A new state object per finished save, so this runs once for each.
  useEffect(() => {
    if (state?.ok) setOpen(false);
  }, [state]);
  const count = (xs: Item[]) => (xs.length === 1 ? "1 item" : `${xs.length} items`);
  return (
    <>
      {picked.length > 0 && (
        <span className="ml-auto flex items-center gap-2">
          <span aria-live="polite">{count(picked)} selected</span>
          <Button
            variant="ghost"
            size="sm"
            className="press"
            onClick={() =>
              toggle(
                items.map((x) => x.id),
                false,
              )
            }
          >
            Clear
          </Button>
          <Button
            size="sm"
            className="press"
            onClick={() => {
              setAsked(picked);
              setOpen(true);
            }}
          >
            Skip {count(picked)}…
          </Button>
        </span>
      )}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="sm:max-w-md">
          <form action={submit} className="flex h-full flex-col">
            <SheetHeader>
              <SheetTitle>Skip {count(asked)}</SheetTitle>
              <SheetDescription>The same reason is saved for each one.</SheetDescription>
            </SheetHeader>
            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-6">
              <Label htmlFor="bulk-reason">Reason</Label>
              <Textarea
                id="bulk-reason"
                name="reason"
                required
                maxLength={1000}
                rows={4}
                aria-invalid={!!state?.error || undefined}
              />
              <FieldDescription>
                Adds them to porter.toml's skip list as one new version. The next run leaves these items out
                and lists them under Skipped, so they can be moved by hand.
              </FieldDescription>
              {state?.error && <FieldError>{state.error}</FieldError>}
              <ul className="m-0 mt-2 list-none divide-y border-y p-0 text-sm">
                {asked.map((x) => (
                  <li key={x.id} className="py-2 [overflow-wrap:anywhere]">
                    <input type="hidden" name="sourceId" value={x.id} />
                    {x.title}
                  </li>
                ))}
              </ul>
            </div>
            <SheetFooter>
              <Button type="submit" disabled={busy} className="press h-11 pointer-fine:h-9">
                {busy ? "Saving…" : `Skip ${count(asked)}`}
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>
    </>
  );
}
