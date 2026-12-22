/** One folder (or page) of an old site's URL tree. Counts cover the node's whole subtree, its own page included. */
export type UrlNode = {
  name: string;
  /** Stable id: host plus path segments, e.g. "www.example.com/about/team". */
  path: string;
  /** The page at exactly this path, when there is one. */
  url: string | null;
  status: number | null;
  pages: number;
  mapped: number;
  /** Old pages that answered with a 4xx/5xx on the old site. */
  broken: number;
  /** Open error issues on these URLs or the items they map to. */
  errors: number;
  /** A "+N more" node standing for leaves past the cap. */
  more?: true;
  children: UrlNode[];
};

export type UrlRow = { url: string; mapped: boolean; status: number | null; errors?: number };

const node = (name: string, path: string): UrlNode => ({
  name,
  path,
  url: null,
  status: null,
  pages: 0,
  mapped: 0,
  broken: 0,
  errors: 0,
  children: [],
});

function split(raw: string): { host: string; segs: string[] } {
  try {
    const u = new URL(raw);
    return { host: u.host, segs: u.pathname.split("/").filter(Boolean).map(decodeSafe) };
  } catch {
    const p = raw.split(/[?#]/)[0];
    return { host: p.startsWith("/") ? "(relative)" : "(other)", segs: p.split("/").filter(Boolean) };
  }
}
function decodeSafe(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * Builds the folder tree of a site's URLs from their paths, with page / mapped / broken counts rolled up.
 * A single host is the root; several hosts sit under an "All sites" root. Past `leafCap` leaves in one folder,
 * the rest become one "+N more" node, so a huge site stays drawable.
 */
export function buildUrlTree(rows: UrlRow[], { leafCap = 200 }: { leafCap?: number } = {}): UrlNode {
  const root = node("All sites", "");
  const index = new Map<string, Map<string, UrlNode>>(); // parent path -> children by name
  const childOf = (parent: UrlNode, name: string) => {
    let kids = index.get(parent.path);
    if (!kids) {
      kids = new Map();
      index.set(parent.path, kids);
    }
    let c = kids.get(name);
    if (!c) {
      c = node(name, parent.path ? `${parent.path}/${name}` : name);
      kids.set(name, c);
      parent.children.push(c);
    }
    return c;
  };
  for (const r of rows) {
    const { host, segs } = split(r.url);
    const trail = [root];
    let at = childOf(root, host);
    trail.push(at);
    for (const s of segs) {
      at = childOf(at, s);
      trail.push(at);
    }
    if (!at.url) {
      at.url = r.url;
      at.status = r.status;
    }
    const broken = r.status != null && r.status >= 400;
    for (const n of trail) {
      n.pages++;
      if (r.mapped) n.mapped++;
      if (broken) n.broken++;
      n.errors += r.errors ?? 0;
    }
  }
  const finish = (n: UrlNode) => {
    n.children.sort((a, b) => a.name.localeCompare(b.name));
    const leaves = n.children.filter((c) => c.children.length === 0);
    if (leaves.length > leafCap) {
      const drop = new Set(leaves.slice(leafCap));
      const more = { ...node(`+${drop.size} more`, `${n.path}/+more`), more: true as const };
      for (const d of drop) {
        more.pages += d.pages;
        more.mapped += d.mapped;
        more.broken += d.broken;
        more.errors += d.errors;
      }
      n.children = [...n.children.filter((c) => !drop.has(c)), more];
    }
    for (const c of n.children) if (!c.more) finish(c);
  };
  finish(root);
  return root.children.length === 1 ? root.children[0] : root;
}
