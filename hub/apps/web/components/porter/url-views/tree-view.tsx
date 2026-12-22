import { ChevronRightIcon } from "lucide-react";
import { fmtNum } from "@/lib/format";
import type { UrlNode } from "@/lib/url-tree";
import { pct, tableHref } from "./shared";

/** Collapsible folders (native <details>) with mapped counts and a progress bar; pages link to the table. */
export function TreeView({ root, base }: { root: UrlNode; base: string }) {
  return (
    <div className="animate-enter overflow-x-auto rounded-lg bg-card p-2 text-sm ring-1 ring-foreground/10">
      <Branch n={root} base={base} depth={0} />
    </div>
  );
}

function Row({ n, base }: { n: UrlNode; base: string }) {
  const all = n.mapped === n.pages;
  return (
    <span className="flex min-w-0 flex-1 items-center gap-3">
      <span className="flex min-w-0 flex-1 items-center gap-2">
        {n.errors > 0 && (
          <span
            className="flex size-4 flex-none items-center justify-center rounded-full bg-err text-[11px] font-extrabold text-white"
            aria-hidden="true"
          >
            !
          </span>
        )}
        <span className="min-w-0 truncate">
          {n.more ? (
            <span className="text-muted-foreground">{n.name}</span>
          ) : n.url && n.children.length === 0 ? (
            <a href={tableHref(base, n.url)} className="underline-offset-4 hover:underline" title={n.url}>
              {n.name}
            </a>
          ) : (
            <span className="font-medium">{n.name}</span>
          )}
        </span>
      </span>
      {n.errors > 0 && (
        <span className="shrink-0 text-xs font-medium text-err tabular-nums">
          {fmtNum(n.errors)} open error{n.errors === 1 ? "" : "s"}
        </span>
      )}
      {n.broken > 0 && (
        <span className="hidden shrink-0 text-xs text-muted-foreground tabular-nums sm:inline">
          {fmtNum(n.broken)} errored on old site
        </span>
      )}
      {/* A bar only where something is left to map: a full tree is quiet, gaps stand out. */}
      <span className="flex w-40 shrink-0 items-center justify-end gap-2 text-xs text-muted-foreground tabular-nums">
        {n.children.length === 0 && !n.more ? (
          !all && <span className="text-err">Not mapped</span>
        ) : all ? (
          <span>{fmtNum(n.pages)} mapped</span>
        ) : (
          <>
            <span>
              {fmtNum(n.mapped)}/{fmtNum(n.pages)}
            </span>
            <span
              className="h-1.5 w-16 overflow-hidden rounded-full bg-muted ring-1 ring-border"
              role="img"
              aria-label={`${pct(n)}% mapped`}
            >
              <span className="block h-full bg-foreground/70" style={{ width: `${pct(n)}%` }} />
            </span>
          </>
        )}
      </span>
    </span>
  );
}

function Branch({ n, base, depth }: { n: UrlNode; base: string; depth: number }) {
  const pad = { paddingLeft: `${depth * 16 + 8}px` };
  if (n.children.length === 0)
    return (
      <div
        className="flex min-h-9 items-center rounded-md pr-2 hover:bg-muted/60"
        style={{ ...pad, paddingLeft: `${depth * 16 + 28}px` }}
      >
        <Row n={n} base={base} />
      </div>
    );
  return (
    <details open={depth < 1}>
      <summary
        className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-md pr-2 hover:bg-muted/60 [&::-webkit-details-marker]:hidden"
        style={pad}
      >
        <ChevronRightIcon
          aria-hidden="true"
          className="size-3.5 flex-none text-muted-foreground transition-transform motion-reduce:transition-none [details[open]>summary>&]:rotate-90"
        />
        <Row n={n} base={base} />
      </summary>
      {/* Folders first, then single pages: the structure reads before the long tail. */}
      {[...n.children]
        .sort((a, b) => Number(b.children.length > 0) - Number(a.children.length > 0))
        .map((c) => (
          <Branch key={c.path} n={c} base={base} depth={depth + 1} />
        ))}
    </details>
  );
}
