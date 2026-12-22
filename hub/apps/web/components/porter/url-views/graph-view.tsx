"use client";
import { drag } from "d3-drag";
import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import { select } from "d3-selection";
import { zoom, zoomIdentity } from "d3-zoom";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { fmtNum } from "@/lib/format";
import type { UrlNode } from "@/lib/url-tree";
import { ERR, Legend, pct, summary, tableHref, tone } from "./shared";
import { useWidth } from "./use-width";

type Sim = SimulationNodeDatum & { n: UrlNode; r: number; depth: number };
type Link = SimulationLinkDatum<Sim>;

/** Above this many pages the "show pages" toggle stays off: the graph would be a hairball and slow. */
const MAX_PAGES_SHOWN = 3000;

/** Sections (and optionally pages) as a force graph you can drag and zoom; click a node for its details. */
export function GraphView({ root, base }: { root: UrlNode; base: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const svgRef = useRef<SVGSVGElement>(null);
  const [pages, setPages] = useState(false);
  const [picked, setPicked] = useState<UrlNode>(root);
  const height = Math.round(Math.min(720, Math.max(420, width * 0.65)));
  const canShowPages = root.pages <= MAX_PAGES_SHOWN;

  const { nodes, links } = useMemo(() => {
    const nodes: Sim[] = [];
    const links: Link[] = [];
    const walk = (n: UrlNode, depth: number, parent: Sim | null) => {
      const isPage = n.children.length === 0 && !n.more;
      if (isPage && !pages && depth > 0) return;
      const s: Sim = { n, depth, r: isPage ? 3 : Math.max(5, Math.min(28, 3 + Math.sqrt(n.pages) * 1.6)) };
      nodes.push(s);
      if (parent) links.push({ source: parent, target: s });
      for (const c of n.children) walk(c, depth + 1, s);
    };
    walk(root, 0, null);
    return { nodes, links };
  }, [root, pages]);

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const svg = select(el);
    svg.selectAll("*").remove();
    const g = svg.append("g");
    const z = zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.1, 6])
      .on("zoom", (e) => g.attr("transform", e.transform.toString()));
    svg.call(z).call(z.transform, zoomIdentity.translate(width / 2, height / 2).scale(0.9));

    const line = g
      .append("g")
      .attr("stroke", "var(--muted-foreground)")
      .attr("stroke-opacity", 0.35)
      .selectAll("line")
      .data(links)
      .join("line");
    const node = g
      .append("g")
      .selectAll<SVGGElement, Sim>("g")
      .data(nodes)
      .join("g")
      .style("cursor", "pointer")
      .on("click", (_e, d) => setPicked(d.n));
    node
      .append("circle")
      .attr("r", (d) => d.r)
      .attr("fill", (d) => tone(d.n))
      .attr("fill-opacity", (d) => (d.depth === 0 ? 1 : 0.8))
      .attr("stroke", (d) => (d.n.errors ? ERR : "var(--card)"))
      .attr("stroke-width", (d) => (d.n.errors ? 2.5 : 1.5));
    node.append("title").text((d) => `${d.n.name}\n${summary(d.n)}`);
    // Label only the biggest sections, so labels don't pile up; the rest have a tooltip and the side panel.
    const labelled = new Set(
      [...nodes]
        .filter((d) => d.n.children.length > 0)
        .sort((a, b) => b.n.pages - a.n.pages)
        .slice(0, 24),
    );
    node
      .filter((d) => labelled.has(d))
      .append("text")
      .attr("x", (d) => d.r + 4)
      .attr("y", 4)
      .attr("class", (d) =>
        d.n.errors ? "fill-err text-[11px] font-semibold" : "fill-foreground text-[11px]",
      )
      // A halo in the card colour keeps labels readable over lines and neighbours.
      .attr("stroke", "var(--card)")
      .attr("stroke-width", 3)
      .attr("paint-order", "stroke")
      .style("pointer-events", "none")
      .text(
        (d) => `${d.n.errors ? "! " : ""}${d.n.name.length > 20 ? `${d.n.name.slice(0, 19)}…` : d.n.name}`,
      );

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const sim = forceSimulation(nodes)
      .force(
        "link",
        forceLink(links)
          .distance(
            (l) =>
              (l.source as Sim).r + (l.target as Sim).r + ((l.target as Sim).n.children.length ? 40 : 10),
          )
          .strength(0.7),
      )
      .force(
        "charge",
        forceManyBody<Sim>().strength((d) => (d.n.children.length ? -60 - d.r * 14 : -8)),
      )
      .force(
        "collide",
        forceCollide<Sim>((d) => d.r + (d.n.children.length ? 10 : 1.5)),
      )
      .force("x", forceX(0).strength(0.04))
      .force("y", forceY(0).strength(0.04));
    const draw = () => {
      line
        .attr("x1", (l) => (l.source as Sim).x ?? 0)
        .attr("y1", (l) => (l.source as Sim).y ?? 0)
        .attr("x2", (l) => (l.target as Sim).x ?? 0)
        .attr("y2", (l) => (l.target as Sim).y ?? 0);
      node.attr("transform", (d) => `translate(${d.x ?? 0},${d.y ?? 0})`);
    };
    // Once settled, frame the whole graph (with room for labels) instead of leaving parts off-screen.
    let fitted = false;
    const fit = () => {
      if (fitted || nodes.length === 0) return;
      fitted = true;
      const xs = nodes.map((d) => d.x ?? 0);
      const ys = nodes.map((d) => d.y ?? 0);
      const pad = 60;
      const [x0, x1, y0, y1] = [
        Math.min(...xs) - pad,
        Math.max(...xs) + pad * 2,
        Math.min(...ys) - pad,
        Math.max(...ys) + pad,
      ];
      const k = Math.min(2, 0.95 * Math.min(width / (x1 - x0), height / (y1 - y0)));
      const t = zoomIdentity
        .translate(width / 2 - (k * (x0 + x1)) / 2, height / 2 - (k * (y0 + y1)) / 2)
        .scale(k);
      svg.call(z.transform, t);
    };
    if (reduce) {
      // No animated settling: lay it out, then draw once.
      sim.stop();
      for (let i = 0; i < 300; i++) sim.tick();
      draw();
      fit();
    } else sim.on("tick", draw).on("end", fit);

    node.call(
      drag<SVGGElement, Sim>()
        .on("start", (e, d) => {
          if (!e.active) sim.alphaTarget(0.3).restart();
          d.fx = d.x;
          d.fy = d.y;
        })
        .on("drag", (e, d) => {
          d.fx = e.x;
          d.fy = e.y;
          if (reduce) {
            d.x = e.x;
            d.y = e.y;
            draw();
          }
        })
        .on("end", (e, d) => {
          if (!e.active) sim.alphaTarget(0);
          d.fx = null;
          d.fy = null;
        }),
    );
    return () => {
      sim.stop();
    };
  }, [nodes, links, width, height]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={pages}
            disabled={!canShowPages}
            onChange={(e) => setPages(e.target.checked)}
            className="size-4 accent-[var(--primary)]"
          />
          Show pages
        </label>
        {!canShowPages && (
          <span className="text-xs text-muted-foreground">
            Too many pages to draw ({fmtNum(root.pages)}); sections only.
          </span>
        )}
        <span className="text-xs text-muted-foreground">Drag nodes, scroll to zoom, click for details.</span>
      </div>
      <div className="flex flex-col gap-3 lg:flex-row">
        <div
          ref={ref}
          className="animate-enter min-w-0 flex-1 overflow-hidden rounded-lg bg-card ring-1 ring-foreground/10"
        >
          <svg
            ref={svgRef}
            width={width}
            height={height}
            role="img"
            aria-label={`Graph of ${root.name}`}
            className="block touch-none"
          />
        </div>
        <aside className="flex w-full shrink-0 flex-col gap-2 rounded-lg bg-card p-4 text-sm ring-1 ring-foreground/10 lg:w-64">
          <h3 className="m-0 truncate text-sm font-semibold" title={picked.path}>
            {picked.name}
          </h3>
          <p className="m-0 break-all text-xs text-muted-foreground">{picked.path}</p>
          <dl className="m-0 grid grid-cols-2 gap-1 text-xs">
            <dt className="text-muted-foreground">Pages</dt>
            <dd className="m-0 tabular-nums">{fmtNum(picked.pages)}</dd>
            <dt className="text-muted-foreground">Mapped</dt>
            <dd className="m-0 tabular-nums">
              {fmtNum(picked.mapped)} ({pct(picked)}%)
            </dd>
            <dt className="text-muted-foreground">Open errors</dt>
            <dd className={`m-0 tabular-nums ${picked.errors ? "font-medium text-err" : ""}`}>
              {fmtNum(picked.errors)}
            </dd>
            {picked.broken > 0 && (
              <>
                <dt className="text-muted-foreground">Errored on old site</dt>
                <dd className="m-0 tabular-nums">{fmtNum(picked.broken)}</dd>
              </>
            )}
            {picked.status != null && (
              <>
                <dt className="text-muted-foreground">Old site status</dt>
                <dd className="m-0 tabular-nums">{picked.status}</dd>
              </>
            )}
          </dl>
          {picked.url && (
            <Button
              variant="outline"
              size="sm"
              className="press self-start"
              nativeButton={false}
              render={<a href={tableHref(base, picked.url)} />}
            >
              Open in table
            </Button>
          )}
        </aside>
      </div>
      <Legend />
    </div>
  );
}
