"use client";
import { useEffect, useRef, useState } from "react";
import type { TreeNode } from "@/lib/report-html";

/** A tree of paths that folds. A branch is only drawn once opened: a site can have thousands. */
export function ReportTree({ nodes }: { nodes: TreeNode[] }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0 font-mono text-xs [&_ul]:mt-1 [&_ul]:ml-1.5 [&_ul]:border-l [&_ul]:pl-4">
      {nodes.map((n, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a static list read once from a file
        <li key={i} className="[overflow-wrap:anywhere]">
          {n.children.length === 0 ? n.label : <Branch node={n} />}
        </li>
      ))}
    </ul>
  );
}

function Branch({ node }: { node: TreeNode }) {
  const [open, setOpen] = useState(false);
  const el = useRef<HTMLDetailsElement>(null);
  // Opened before the page was ready: the browser unfolds it, but no toggle event reaches React.
  useEffect(() => setOpen(el.current?.open ?? false), []);
  return (
    <details ref={el} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {node.label} <span className="text-muted-foreground tabular-nums">{node.count}</span>
      </summary>
      {open && <ReportTree nodes={node.children} />}
    </details>
  );
}
