import { hierarchy } from "d3-hierarchy";
import type { UrlNode } from "@/lib/url-tree";

/** d3 hierarchy weighted by pages: a node's own page counts 1, a "+N more" node counts N. */
export const weighted = (n: UrlNode) =>
  hierarchy(n, (d) => (d.children.length ? d.children : null))
    .sum((d) => (d.more ? d.pages : d.url ? 1 : 0))
    .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
