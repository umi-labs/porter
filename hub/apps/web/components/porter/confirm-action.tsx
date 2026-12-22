"use client";
import { type ReactNode, useEffect, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Result = { error?: string } | undefined;

/**
 * A destructive action behind an inline two-step confirm: the button turns into a question that names the target,
 * with the destructive button and Cancel (which takes focus). No modal; Escape backs out.
 */
export function ConfirmAction({
  label,
  question,
  confirm,
  action,
  className,
}: {
  /** The first button, e.g. "Remove". */
  label: string;
  /** Names the target: "Remove Ana from this project?" */
  question: ReactNode;
  /** The destructive button, e.g. "Remove Ana". */
  confirm: string;
  action: () => Promise<Result>;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !pending) setOpen(false);
    };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [open, pending]);
  const run = () =>
    start(async () => {
      setError(null);
      const r = await action().catch(() => ({ error: "The hub didn’t answer" }));
      if (r?.error) setError(`${r.error.replace(/\.$/, "")}. Reload the page and try again.`);
      else setOpen(false);
    });
  if (!open)
    return (
      <Button type="button" variant="outline" className={className} onClick={() => setOpen(true)}>
        {label}
      </Button>
    );
  return (
    <span className={cn("flex animate-enter flex-wrap items-center gap-2", className)}>
      <span className="text-sm">{question}</span>
      <Button type="button" variant="destructive" onClick={run} disabled={pending}>
        {pending ? "Working…" : confirm}
      </Button>
      <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending} autoFocus>
        Cancel
      </Button>
      {error && (
        <span role="alert" className="w-full text-sm text-destructive">
          {error}
        </span>
      )}
    </span>
  );
}
