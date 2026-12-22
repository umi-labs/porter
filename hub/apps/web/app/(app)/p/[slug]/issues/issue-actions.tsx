"use client";
import { EllipsisIcon } from "lucide-react";
import { useActionState, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import { type ActionState, resolve, skip, undo } from "./actions";

type Mode = "skip" | "wont-fix" | "handled";
const COPY: Record<Mode, { title: string; field: string; help: string; submit: string }> = {
  skip: {
    title: "Skip this item",
    field: "Reason",
    help: "Adds a [[skip]] entry to porter.toml as a new version. The next run leaves the item out and lists it under Skipped, so it can be moved by hand.",
    submit: "Skip item",
  },
  "wont-fix": {
    title: "Mark won't fix",
    field: "Note",
    help: "The issue stays as it is and stops blocking Apply. The next run records it in the project.",
    submit: "Mark won't fix",
  },
  handled: {
    title: "Mark handled",
    field: "Note",
    help: "Say what was done by hand. The next run records it in the project.",
    submit: "Mark handled",
  },
};

/** One issue's actions: skip its item, or resolve it (handled / won't fix), each with a note. */
export function IssueActions({
  slug,
  issueId,
  sourceId,
  itemTitle,
  pending,
  skipped,
}: {
  slug: string;
  issueId: string;
  /** The item's id in the source, or null when the issue has no item. */
  sourceId: string | null;
  itemTitle: string | null;
  /** A resolution made on the hub that the next run will apply. */
  pending: boolean;
  /** The item is already in porter.toml's skip list. */
  skipped: boolean;
}) {
  const [mode, setMode] = useState<Mode | null>(null);
  const [undoState, undoAction, undoing] = useActionState<ActionState, FormData>(undo.bind(null, slug), null);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              className="press size-11 pointer-fine:size-8"
              aria-label="Issue actions"
            />
          }
        >
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          <DropdownMenuItem disabled={!sourceId || skipped} onClick={() => setMode("skip")}>
            {skipped ? "Item skipped (next run)" : "Skip this item…"}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setMode("wont-fix")}>Mark won't fix…</DropdownMenuItem>
          <DropdownMenuItem onClick={() => setMode("handled")}>Mark handled…</DropdownMenuItem>
          {pending && (
            <DropdownMenuItem
              disabled={undoing}
              onClick={() => {
                const f = new FormData();
                f.set("issueId", issueId);
                undoAction(f);
              }}
            >
              Undo pending resolution
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {undoState?.error && <FieldError className="mt-1 text-xs">{undoState.error}</FieldError>}
      <NoteSheet
        slug={slug}
        mode={mode}
        issueId={issueId}
        sourceId={sourceId}
        itemTitle={itemTitle}
        onOpenChange={(o) => !o && setMode(null)}
      />
    </>
  );
}

function NoteSheet({
  slug,
  mode,
  issueId,
  sourceId,
  itemTitle,
  onOpenChange,
}: {
  slug: string;
  mode: Mode | null;
  issueId: string;
  sourceId: string | null;
  itemTitle: string | null;
  onOpenChange: (open: boolean) => void;
}) {
  const [state, action, busy] = useActionState<ActionState, FormData>(
    (prev, f) => (mode === "skip" ? skip(slug, prev, f) : resolve(slug, prev, f)),
    null,
  );
  const [submitted, setSubmitted] = useState(false);
  useEffect(() => {
    if (submitted && !busy && state?.ok) {
      setSubmitted(false);
      onOpenChange(false);
    }
  }, [submitted, busy, state, onOpenChange]);
  const c = mode ? COPY[mode] : null;
  return (
    <Sheet open={!!mode} onOpenChange={onOpenChange}>
      <SheetContent className="sm:max-w-md">
        {c && (
          <form action={action} onSubmit={() => setSubmitted(true)} className="flex h-full flex-col">
            <SheetHeader>
              <SheetTitle>{c.title}</SheetTitle>
              <SheetDescription>
                {itemTitle ? <>“{itemTitle}”</> : "This issue"}
                {mode === "skip" && sourceId ? (
                  <>
                    {" "}
                    (<code className="break-all">{sourceId}</code>)
                  </>
                ) : null}
              </SheetDescription>
            </SheetHeader>
            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-6">
              <input type="hidden" name="issueId" value={issueId} />
              <input type="hidden" name="sourceId" value={sourceId ?? ""} />
              {mode !== "skip" && <input type="hidden" name="as" value={mode ?? ""} />}
              <Label htmlFor="issue-note">{c.field}</Label>
              <Textarea
                id="issue-note"
                name={mode === "skip" ? "reason" : "note"}
                required
                maxLength={mode === "skip" ? 1000 : 2000}
                rows={4}
                aria-invalid={!!state?.error || undefined}
              />
              <FieldDescription>{c.help}</FieldDescription>
              {state?.error && <FieldError>{state.error}</FieldError>}
            </div>
            <SheetFooter>
              <Button type="submit" disabled={busy} className="press h-11 pointer-fine:h-9">
                {busy ? "Saving…" : c.submit}
              </Button>
            </SheetFooter>
          </form>
        )}
      </SheetContent>
    </Sheet>
  );
}
