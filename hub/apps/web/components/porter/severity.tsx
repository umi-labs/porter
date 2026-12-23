import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type Severity = "error" | "warning" | "info";

const LOOK: Record<Severity, { dot: string; text: string; word: string; plural: string }> = {
  error: { dot: "rounded-full bg-err", text: "text-err", word: "Error", plural: "errors" },
  warning: { dot: "rounded-[2px] bg-warn-fill", text: "text-warn", word: "Warning", plural: "warnings" },
  info: {
    dot: "rounded-full border-[1.5px] border-muted-foreground",
    text: "text-muted-foreground",
    word: "Info",
    plural: "info",
  },
};
export const sevLook = (s: string) => LOOK[s as Severity] ?? LOOK.info;

/** The severity glyph alone: error red circle, warning amber square, info grey ring. Pair it with a word. */
export function SevDot({ severity, className }: { severity: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("inline-block size-2.5 flex-none", sevLook(severity).dot, className)}
    />
  );
}

/** Issue severity: glyph + word, never colour alone. `children` replaces the word (e.g. a count). */
export function SeverityTag({ severity, children }: { severity: string; children?: ReactNode }) {
  const l = sevLook(severity);
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap font-medium ${l.text}`}>
      <SevDot severity={severity} />
      {children ?? l.word}
    </span>
  );
}

const RES: Record<string, string> = {
  open: "Open",
  "fixed-by-rerun": "Fixed by re-run",
  "handled-manually": "Handled manually",
  "wont-fix": "Won’t fix",
  skipped: "Skipped",
};

/**
 * Most rows are open, so open stays plain and the exceptions carry the weight: fixed-by-rerun and
 * handled-manually are semibold but muted (done), wont-fix is struck through.
 */
export function Resolution({ value }: { value: string }) {
  const cls =
    value === "open"
      ? "text-foreground"
      : value === "wont-fix"
        ? "font-semibold text-muted-foreground line-through"
        : "font-semibold text-muted-foreground";
  return (
    <span className={cls} title={value}>
      {RES[value] ?? value}
    </span>
  );
}
