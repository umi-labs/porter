import { fmtNum } from "@/lib/format";
import type { UrlNode } from "@/lib/url-tree";

/** Fill for a section by how much of it is mapped: red (none) through amber to green (all). */
export const tone = (n: Pick<UrlNode, "pages" | "mapped">) =>
  n.pages === 0
    ? "var(--muted)"
    : `color-mix(in oklch, var(--ok) ${Math.round((100 * n.mapped) / n.pages)}%, var(--err))`;

export const pct = (n: Pick<UrlNode, "pages" | "mapped">) =>
  n.pages ? Math.round((100 * n.mapped) / n.pages) : 0;

export const summary = (n: UrlNode) =>
  `${fmtNum(n.mapped)}/${fmtNum(n.pages)} mapped${n.broken ? ` · ${fmtNum(n.broken)} broken` : ""}`;

/** Finds a node by its path (the views' focus state). */
export function find(root: UrlNode, path: string): UrlNode | null {
  if (root.path === path) return root;
  for (const c of root.children) {
    if (path === c.path || path.startsWith(`${c.path}/`)) return find(c, path);
  }
  return null;
}

/** Root-to-node chain, for breadcrumbs. */
export function trail(root: UrlNode, path: string): UrlNode[] {
  const out: UrlNode[] = [];
  let at: UrlNode | null = root;
  while (at) {
    out.push(at);
    if (at.path === path) break;
    at = at.children.find((c) => path === c.path || path.startsWith(`${c.path}/`)) ?? null;
  }
  return out;
}

export function Legend({ broken = true }: { broken?: boolean }) {
  const swatch = (label: string, mapped: number) => (
    <span className="flex items-center gap-1.5">
      <span className="size-2.5 rounded-sm" style={{ background: tone({ pages: 100, mapped }) }} />
      {label}
    </span>
  );
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {swatch("None mapped", 0)}
      {swatch("Half", 50)}
      {swatch("All mapped", 100)}
      {broken && (
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-full ring-2 ring-destructive ring-inset" /> Has broken old pages
        </span>
      )}
    </div>
  );
}

export function Breadcrumb({
  root,
  focus,
  onFocus,
}: {
  root: UrlNode;
  focus: string;
  onFocus: (path: string) => void;
}) {
  const chain = trail(root, focus);
  return (
    <nav aria-label="Section" className="flex flex-wrap items-center gap-1 text-sm">
      {chain.map((n, i) => (
        <span key={n.path} className="flex items-center gap-1">
          {i > 0 && <span className="text-muted-foreground">/</span>}
          {i === chain.length - 1 ? (
            <span className="font-medium">{n.name}</span>
          ) : (
            <button
              type="button"
              className="press text-muted-foreground hover:text-foreground hover:underline"
              onClick={() => onFocus(n.path)}
            >
              {n.name}
            </button>
          )}
        </span>
      ))}
      <span className="ml-2 text-muted-foreground">{summary(chain[chain.length - 1])}</span>
    </nav>
  );
}

/** Table link for one URL (the table's search finds it). */
export const tableHref = (base: string, url: string) => `${base}?q=${encodeURIComponent(url)}`;

/** Makes an SVG shape act as a button: focusable, Enter/Space activate, named for screen readers. */
export const pressable = (label: string, fn: () => void) => ({
  role: "button" as const,
  tabIndex: 0,
  "aria-label": label,
  onClick: fn,
  onKeyDown: (e: { key: string; preventDefault: () => void }) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fn();
    }
  },
});
