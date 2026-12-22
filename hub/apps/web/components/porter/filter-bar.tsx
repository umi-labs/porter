"use client";
import { ChevronDownIcon, ListFilterIcon, PlusIcon, XIcon } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { fmtNum } from "@/lib/format";
import { cn } from "@/lib/utils";

export type FilterOption = { value: string; label: string; count?: number };
export type FilterField =
  | { key: string; label: string; type: "enum"; options: FilterOption[]; single?: boolean; fallback?: string }
  | { key: string; label: string; type: "text"; placeholder?: string };

/**
 * A reui-style filter bar driven by the page's search params: one pill per active filter (field · is · values · ×),
 * "Filter" to add one, and an optional "Group by". Enum values are comma lists (`?kind=a,b`); text is a plain param.
 * Every change resets to page 1.
 */
export function FilterBar({
  fields,
  group,
  end,
  shallow,
}: {
  fields: FilterField[];
  group?: { options: { value: string; label: string }[] };
  /** Extra controls on the right (e.g. the URL view switcher). */
  end?: ReactNode;
  /** The rows are already in the browser: change the address without asking the server for the page again. */
  shallow?: boolean;
}) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const [pending, start] = useTransition();
  const [adding, setAdding] = useState<string | null>(null);

  const go = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(sp.toString());
    next.delete("page");
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    const qs = next.toString();
    const to = qs ? `${path}?${qs}` : path;
    if (shallow) window.history.replaceState(null, "", to);
    else start(() => router.push(to, { scroll: false }));
  };
  const listOf = (k: string) => (sp.get(k) ?? "").split(",").filter(Boolean);
  const active = fields.filter((f) =>
    f.type === "text" ? sp.get(f.key) || adding === f.key : listOf(f.key).length,
  );
  const inactive = fields.filter((f) => !active.includes(f));
  const groupValue = sp.get("group") ?? "";
  const groupLabel = group?.options.find((o) => o.value === groupValue)?.label;

  const toggle = (f: Extract<FilterField, { type: "enum" }>, value: string) => {
    if (f.single) return go({ [f.key]: value === f.fallback ? null : value });
    const cur = listOf(f.key);
    const next = cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value];
    go({ [f.key]: next.join(",") || null });
  };
  const optionItems = (f: Extract<FilterField, { type: "enum" }>) =>
    f.options.map((o) => (
      <DropdownMenuCheckboxItem
        key={o.value}
        checked={f.single ? (sp.get(f.key) ?? f.fallback) === o.value : listOf(f.key).includes(o.value)}
        onCheckedChange={() => toggle(f, o.value)}
        className="min-h-9 pointer-fine:min-h-7"
      >
        <span className="flex-1">{o.label}</span>
        {o.count != null && (
          <span className="ml-4 text-xs text-muted-foreground tabular-nums">{fmtNum(o.count)}</span>
        )}
      </DropdownMenuCheckboxItem>
    ));

  return (
    <div className="flex flex-wrap items-center gap-2" aria-busy={pending}>
      {active.map((f) => (
        <div
          key={f.key}
          className="animate-enter flex h-8 items-stretch overflow-hidden rounded-md border bg-background text-xs"
        >
          <span className="flex items-center gap-1.5 border-r px-2.5 font-medium">
            <ListFilterIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
            {f.label}
          </span>
          <span className="flex items-center border-r px-2 text-muted-foreground">
            {f.type === "text" ? "contains" : f.single || listOf(f.key).length === 1 ? "is" : "is any of"}
          </span>
          {f.type === "enum" ? (
            <DropdownMenu>
              <DropdownMenuTrigger className="press flex items-center gap-1 border-r px-2.5 hover:bg-muted">
                <span className="max-w-60 truncate">
                  {f.single
                    ? f.options.find((o) => o.value === sp.get(f.key))?.label
                    : listOf(f.key)
                        .map((v) => f.options.find((o) => o.value === v)?.label ?? v)
                        .join(", ")}
                </span>
                <ChevronDownIcon className="size-3.5 text-muted-foreground" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-56">
                {optionItems(f)}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <form
              className="flex items-center border-r"
              onSubmit={(e) => {
                e.preventDefault();
                const v = String(new FormData(e.currentTarget).get("v") ?? "").trim();
                setAdding(null);
                go({ [f.key]: v || null });
              }}
            >
              <input
                name="v"
                // biome-ignore lint/a11y/noAutofocus: focus goes to the filter the person just added
                autoFocus={adding === f.key}
                defaultValue={sp.get(f.key) ?? ""}
                placeholder={f.placeholder}
                aria-label={`${f.label} contains`}
                className="h-full w-44 bg-transparent px-2.5 outline-none placeholder:text-muted-foreground"
                onBlur={(e) => {
                  const v = e.currentTarget.value.trim();
                  if (v !== (sp.get(f.key) ?? "")) go({ [f.key]: v || null });
                  if (!v) setAdding(null);
                }}
              />
            </form>
          )}
          <button
            type="button"
            aria-label={`Remove ${f.label} filter`}
            className="press flex items-center px-2 text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={() => {
              if (adding === f.key) setAdding(null);
              go({ [f.key]: null });
            }}
          >
            <XIcon className="size-3.5" />
          </button>
        </div>
      ))}

      {inactive.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" size="sm" className="press h-8 gap-1.5" />}>
            <PlusIcon className="size-3.5" /> Filter
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-52">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Filter by</DropdownMenuLabel>
              {inactive.map((f) =>
                f.type === "enum" ? (
                  <DropdownMenuSub key={f.key}>
                    <DropdownMenuSubTrigger className="min-h-9 pointer-fine:min-h-7">
                      {f.label}
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="min-w-56">{optionItems(f)}</DropdownMenuSubContent>
                  </DropdownMenuSub>
                ) : (
                  <DropdownMenuCheckboxItem
                    key={f.key}
                    checked={false}
                    onCheckedChange={() => setAdding(f.key)}
                    className="min-h-9 pointer-fine:min-h-7"
                  >
                    {f.label} contains…
                  </DropdownMenuCheckboxItem>
                ),
              )}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      {active.length > 0 && (
        <Button
          variant="ghost"
          size="sm"
          className="press h-8 text-muted-foreground"
          onClick={() => {
            setAdding(null);
            go(Object.fromEntries(fields.map((f) => [f.key, null])));
          }}
        >
          Clear
        </Button>
      )}

      <div className="ml-auto flex flex-wrap items-center gap-2">
        {group && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="outline"
                  size="sm"
                  className={cn("press h-8 gap-1.5", groupLabel && "border-primary/40")}
                />
              }
            >
              Group{groupLabel ? `: ${groupLabel}` : ""}
              <ChevronDownIcon className="size-3.5 text-muted-foreground" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-44">
              <DropdownMenuGroup>
                <DropdownMenuLabel>Group by</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={groupValue}
                  onValueChange={(v) => go({ group: String(v) || null })}
                >
                  <DropdownMenuRadioItem value="" closeOnClick className="min-h-9 pointer-fine:min-h-7">
                    None
                  </DropdownMenuRadioItem>
                  <DropdownMenuSeparator />
                  {group.options.map((o) => (
                    <DropdownMenuRadioItem
                      key={o.value}
                      value={o.value}
                      closeOnClick
                      className="min-h-9 pointer-fine:min-h-7"
                    >
                      {o.label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {end}
      </div>
    </div>
  );
}
