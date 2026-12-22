"use client";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useState } from "react";

/** A shell command on one line with a copy button. */
export function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex min-h-10 items-center gap-2 rounded-md border bg-background pl-3 text-sm">
      <code className="min-w-0 flex-1 truncate font-mono text-[13px]">{command}</code>
      <button
        type="button"
        aria-label={copied ? "Copied" : `Copy ${command}`}
        className="press flex size-10 flex-none items-center justify-center text-muted-foreground hover:text-foreground"
        onClick={() =>
          navigator.clipboard?.writeText(command).then(
            () => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            },
            () => {},
          )
        }
      >
        {copied ? <CheckIcon className="size-4" /> : <CopyIcon className="size-4" />}
      </button>
    </div>
  );
}
