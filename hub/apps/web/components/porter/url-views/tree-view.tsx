import { fmtNum } from "@/lib/format";
import type { UrlNode } from "@/lib/url-tree";
import { pct, tableHref, tone } from "./shared";

/** Collapsible folders (native <details>) with mapped counts and a progress bar; pages link to the table. */
export function TreeView({ root, base }: { root: UrlNode; base: string }) {
  return (
    <div className="animate-enter overflow-x-auto rounded-lg bg-card p-2 text-sm ring-1 ring-foreground/10">
      <Branch n={root} base={base} depth={0} />
    </div>
  );
}

function Row({ n, base }: { n: UrlNode; base: string }) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-3">
      <span className="min-w-0 flex-1 truncate">
        {n.more ? (
          <span className="text-muted-foreground">{n.name}</span>
        ) : n.url && n.children.length === 0 ? (
          <a href={tableHref(base, n.url)} className="hover:underline" title={n.url}>
            {n.name}
          </a>
        ) : (
          <span className="font-medium">{n.name}</span>
        )}
      </span>
      <span className="hidden shrink-0 text-xs text-muted-foreground tabular-nums sm:inline">
        {fmtNum(n.mapped)}/{fmtNum(n.pages)} mapped
        {n.broken > 0 && <span className="text-destructive"> · {fmtNum(n.broken)} broken</span>}
      </span>
      <span
        className="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-muted"
        role="img"
        aria-label={`${pct(n)}% mapped`}
      >
        <span className="block h-full" style={{ width: `${Math.max(pct(n), 4)}%`, background: tone(n) }} />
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
        className="flex min-h-9 cursor-default list-none items-center gap-2 rounded-md pr-2 hover:bg-muted/60 [&::-webkit-details-marker]:hidden"
        style={pad}
      >
        <span
          aria-hidden="true"
          className="w-3 text-muted-foreground transition-transform motion-reduce:transition-none [details[open]>summary>&]:rotate-90"
        >
          ›
        </span>
        <Row n={n} base={base} />
      </summary>
      {n.children.map((c) => (
        <Branch key={c.path} n={c} base={base} depth={depth + 1} />
      ))}
    </details>
  );
}
