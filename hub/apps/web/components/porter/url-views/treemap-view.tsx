"use client";
import { treemap, treemapSquarify } from "d3-hierarchy";
import { useMemo, useState } from "react";
import type { UrlNode } from "@/lib/url-tree";
import { weighted } from "./hierarchy";
import { Breadcrumb, ERR, find, Legend, pressable, summary, tone } from "./shared";
import { useWidth } from "./use-width";

/** Sections as rectangles sized by page count, two levels at a time; click one to zoom in. */
export function TreemapView({ root }: { root: UrlNode }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [focus, setFocus] = useState(root.path);
  const height = Math.round(Math.min(640, Math.max(360, width * 0.6)));
  const node = find(root, focus) ?? root;
  const cells = useMemo(() => {
    const h = weighted(node);
    treemap<UrlNode>()
      .tile(treemapSquarify)
      .size([width, height])
      .paddingOuter(3)
      .paddingTop(20)
      .paddingInner(2)
      .round(true)(h);
    return h.descendants().filter((d) => d.depth > 0 && d.depth <= 2);
  }, [node, width, height]);
  return (
    <div className="flex flex-col gap-3">
      <Breadcrumb root={root} focus={node.path} onFocus={setFocus} />
      <div ref={ref} className="animate-enter overflow-hidden rounded-lg bg-card ring-1 ring-foreground/10">
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={`Treemap of ${node.name}`}
          className="block"
        >
          {cells.map((d) => {
            const r = d as typeof d & { x0: number; x1: number; y0: number; y1: number };
            const w = r.x1 - r.x0;
            const h = r.y1 - r.y0;
            const n = d.data;
            const zoomable = n.children.length > 0;
            return (
              <g
                key={n.path}
                transform={`translate(${r.x0},${r.y0})`}
                {...(zoomable ? pressable(`Zoom into ${n.name}, ${summary(n)}`, () => setFocus(n.path)) : {})}
                className={
                  zoomable
                    ? "cursor-pointer outline-none focus-visible:[&>rect]:stroke-[var(--ring)] focus-visible:[&>rect]:stroke-2"
                    : undefined
                }
              >
                <title>{`${n.name}\n${summary(n)}`}</title>
                <rect
                  width={w}
                  height={h}
                  rx={3}
                  fill={tone(n)}
                  fillOpacity={d.depth === 1 && zoomable ? 0.35 : 1}
                  stroke={n.errors ? ERR : "var(--card)"}
                  strokeWidth={n.errors ? 1.5 : 1}
                />
                {w > 48 && h > 16 && (
                  <text
                    x={6}
                    y={14}
                    className={`pointer-events-none text-[11px] ${n.errors ? "fill-err" : "fill-foreground"}`}
                    fontWeight={d.depth === 1 && zoomable ? 600 : 400}
                  >
                    {clip(
                      `${n.errors ? "! " : ""}${zoomable || n.more ? `${n.name} · ${n.pages}` : n.name}`,
                      w,
                    )}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
      <Legend />
    </div>
  );
}

/** Rough fit: ~6.5px per character at 11px. */
const clip = (s: string, w: number) => {
  const max = Math.floor((w - 10) / 6.5);
  return s.length > max ? `${s.slice(0, Math.max(1, max - 1))}…` : s;
};
