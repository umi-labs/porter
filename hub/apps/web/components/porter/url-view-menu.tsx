"use client";
import { ChevronDownIcon } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export const URL_VIEWS = [
  { value: "", label: "Table" },
  { value: "tree", label: "Tree" },
  { value: "treemap", label: "Treemap" },
  { value: "sunburst", label: "Sunburst" },
  { value: "graph", label: "Graph" },
] as const;

/** Switches the URLs page between the table and the structure views, keeping the filters. */
export function UrlViewMenu({ base }: { base: string }) {
  const sp = useSearchParams();
  const current = sp.get("view") ?? "";
  const href = (view: string) => {
    const next = new URLSearchParams(sp.toString());
    next.delete("page");
    if (view) next.set("view", view);
    else next.delete("view");
    if (view) next.delete("group"); // grouping is a table thing
    const qs = next.toString();
    return qs ? `${base}?${qs}` : base;
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="sm" className="press h-8 gap-1.5" />}>
        View: {URL_VIEWS.find((v) => v.value === current)?.label ?? "Table"}
        <ChevronDownIcon className="size-3.5 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40">
        <DropdownMenuGroup>
          <DropdownMenuLabel>View</DropdownMenuLabel>
          {URL_VIEWS.map((v) => (
            <DropdownMenuItem
              key={v.value}
              className="min-h-9 pointer-fine:min-h-7"
              render={<Link href={href(v.value)} aria-current={v.value === current ? "page" : undefined} />}
            >
              <span className="flex-1">{v.label}</span>
              {v.value === current && <span aria-hidden="true">✓</span>}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
