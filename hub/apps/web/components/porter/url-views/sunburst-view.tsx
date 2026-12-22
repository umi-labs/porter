"use client";
import { partition } from "d3-hierarchy";
import { useMemo, useState } from "react";
import { fmtNum } from "@/lib/format";
import type { UrlNode } from "@/lib/url-tree";
import { weighted } from "./hierarchy";
import { Breadcrumb, ERR, find, Legend, pressable, summary, tone, trail } from "./shared";
import { useWidth } from "./use-width";

const RINGS = 3;

/** Rings out from the focused section, arcs sized by page count; click an arc to zoom in, the centre to go up. */
export function SunburstView({ root }: { root: UrlNode }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [focus, setFocus] = useState(root.path);
  const size = Math.min(width, 820);
  const radius = size / 2;
  const node = find(root, focus) ?? root;
  const arcs = useMemo(() => {
    const h = weighted(node);
    // Only the angles come from the layout; each ring is one level (depth), set below.
    partition<UrlNode>().size([2 * Math.PI, 1])(h);
    // Outer rings show sections only; single pages (and "+N more") only once you've zoomed into their folder.
    return h
      .descendants()
      .filter((d) => d.depth > 0 && d.depth <= RINGS && (d.depth === 1 || d.data.children.length > 0));
  }, [node]);
  const ring = radius / (RINGS + 1);
  const up = trail(root, node.path).at(-2);
  return (
    <div className="flex flex-col gap-3">
      <Breadcrumb root={root} focus={node.path} onFocus={setFocus} />
      <div
        ref={ref}
        className="animate-enter flex justify-center rounded-lg bg-card p-2 ring-1 ring-foreground/10"
      >
        <svg
          width={size}
          height={size}
          viewBox={`${-radius} ${-radius} ${size} ${size}`}
          role="img"
          aria-label={`Sunburst of ${node.name}`}
        >
          {arcs.map((d) => {
            const p = d as typeof d & { x0: number; x1: number };
            const n = d.data;
            const r0 = d.depth * ring;
            const r1 = (d.depth + 1) * ring - 1;
            // Slivers under ~1.5px at the outer edge are dust, not information.
            if ((p.x1 - p.x0) * r1 < 1.5) return null;
            const mid = (p.x0 + p.x1) / 2;
            const rm = (r0 + r1) / 2;
            // Label only arcs whose middle can hold the (clipped) name, so neighbours never overlap.
            const text = n.name.length > 14 ? `${n.name.slice(0, 13)}…` : n.name;
            const label =
              n.children.length > 0 && (p.x1 - p.x0) * rm > text.length * 6.2 + 10 && r1 - r0 > 14;
            return (
              <g key={n.path}>
                <path
                  d={arcPath(p.x0, p.x1, r0, r1)}
                  fill={tone(n)}
                  fillRule="evenodd"
                  fillOpacity={1 - (d.depth - 1) * 0.15}
                  stroke={n.errors ? ERR : "var(--card)"}
                  strokeWidth={n.errors ? 1.5 : (p.x1 - p.x0) * r1 > 6 ? 1 : 0}
                  className={
                    n.children.length
                      ? "cursor-pointer outline-none focus-visible:stroke-[var(--ring)]"
                      : undefined
                  }
                  {...(n.children.length
                    ? pressable(`Zoom into ${n.name}, ${summary(n)}`, () => setFocus(n.path))
                    : {})}
                >
                  <title>{`${n.name}\n${summary(n)}`}</title>
                </path>
                {label && (
                  <text
                    x={(rm * Math.sin(mid)).toFixed(2)}
                    y={(-rm * Math.cos(mid)).toFixed(2)}
                    dy="0.35em"
                    textAnchor="middle"
                    className="pointer-events-none fill-foreground text-[10px]"
                  >
                    {text}
                  </text>
                )}
              </g>
            );
          })}
          <circle
            r={ring - 2}
            fill="var(--muted)"
            className={up ? "cursor-pointer outline-none focus-visible:stroke-[var(--ring)]" : undefined}
            {...(up ? pressable(`Back to ${up.name}`, () => setFocus(up.path)) : {})}
          >
            <title>{up ? `Back to ${up.name}` : node.name}</title>
          </circle>
          <text
            textAnchor="middle"
            dy="-0.2em"
            className="pointer-events-none fill-foreground text-xs font-semibold"
          >
            {node.name.length > 18 ? `${node.name.slice(0, 17)}…` : node.name}
          </text>
          <text
            textAnchor="middle"
            dy="1.2em"
            className="pointer-events-none fill-muted-foreground text-[11px]"
          >
            {fmtNum(node.pages)} pages
          </text>
        </svg>
      </div>
      <Legend />
    </div>
  );
}

/** An annular sector from angle a0 to a1 (radians, 0 at 12 o'clock) between radii r0 and r1. */
function arcPath(a0: number, a1: number, r0: number, r1: number) {
  // Rounded so the server and the browser print identical paths (their trig differs in the last digits).
  const pt = (a: number, r: number) => `${(r * Math.sin(a)).toFixed(2)},${(-r * Math.cos(a)).toFixed(2)}`;
  const large = a1 - a0 > Math.PI ? 1 : 0;
  if (a1 - a0 >= 2 * Math.PI - 1e-6) {
    // A full ring: two half arcs (one arc can't start and end at the same point).
    const m = a0 + Math.PI;
    return `M${pt(a0, r1)}A${r1},${r1} 0 1 1 ${pt(m, r1)}A${r1},${r1} 0 1 1 ${pt(a0, r1)}M${pt(a0, r0)}A${r0},${r0} 0 1 0 ${pt(m, r0)}A${r0},${r0} 0 1 0 ${pt(a0, r0)}Z`;
  }
  return `M${pt(a0, r1)}A${r1},${r1} 0 ${large} 1 ${pt(a1, r1)}L${pt(a1, r0)}A${r0},${r0} 0 ${large} 0 ${pt(a0, r0)}Z`;
}
