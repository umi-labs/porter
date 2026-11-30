"use client";
import { Combobox } from "@base-ui/react/combobox";
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";
import type { FoundryOrg } from "@/lib/foundry-sites";

export type FoundrySite = { ref: string; name: string; org: string };
type Group = { value: string; items: FoundrySite[] };

/** A searchable list of Foundry's sites, grouped by organisation. Type to filter by site or organisation. */
export function FoundrySitePicker({
  organisations,
  value,
  onChange,
  id,
  taken,
}: {
  organisations: FoundryOrg[];
  value: FoundrySite | null;
  onChange: (site: FoundrySite | null) => void;
  id?: string;
  /** Refs already linked to a Porter project: shown, but marked. */
  taken?: Record<string, string>;
}) {
  const groups: Group[] = organisations.map((o) => ({
    value: o.name,
    items: o.sites.map((s) => ({ ref: s.ref, name: s.name, org: o.name })),
  }));
  return (
    <Combobox.Root
      items={groups}
      value={value}
      onValueChange={(v) => onChange((v as FoundrySite | null) ?? null)}
      itemToStringLabel={(s: FoundrySite) => `${s.org} / ${s.name}`}
      isItemEqualToValue={(a: FoundrySite, b: FoundrySite) => a.ref === b.ref}
    >
      <div className="relative flex min-w-0 flex-[1_1_280px]">
        <Combobox.Input
          id={id}
          placeholder="Search Foundry sites…"
          className="h-9 w-full rounded-md border bg-background px-3 pr-9 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        />
        <Combobox.Trigger
          aria-label="Show all Foundry sites"
          className="press absolute inset-y-0 right-0 flex w-9 items-center justify-center text-muted-foreground"
        >
          <ChevronsUpDownIcon className="size-4" />
        </Combobox.Trigger>
      </div>
      <Combobox.Portal>
        <Combobox.Positioner sideOffset={4} align="start" className="z-50">
          <Combobox.Popup className="max-h-80 w-[var(--anchor-width)] min-w-72 overflow-y-auto rounded-lg border bg-popover p-1 text-sm text-popover-foreground shadow-md transition-[opacity,scale] duration-150 data-[ending-style]:scale-[0.97] data-[ending-style]:opacity-0 data-[starting-style]:scale-[0.97] data-[starting-style]:opacity-0 motion-reduce:transition-none">
            <Combobox.Empty className="px-3 py-2 text-muted-foreground empty:hidden">
              No Foundry sites match.
            </Combobox.Empty>
            <Combobox.List>
              {(g: Group) => (
                <Combobox.Group key={g.value} items={g.items} className="pb-1">
                  <Combobox.GroupLabel className="px-2 pt-2 pb-1 text-xs font-semibold text-muted-foreground">
                    {g.value}
                  </Combobox.GroupLabel>
                  <Combobox.Collection>
                    {(s: FoundrySite) => (
                      <Combobox.Item
                        key={s.ref}
                        value={s}
                        className="flex min-h-9 cursor-default items-center gap-2 rounded-md px-2 outline-none select-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground pointer-fine:min-h-8"
                      >
                        <span className="w-4">
                          <Combobox.ItemIndicator>
                            <CheckIcon className="size-4" />
                          </Combobox.ItemIndicator>
                        </span>
                        <span className="min-w-0 flex-1 truncate">{s.name}</span>
                        {taken?.[s.ref] ? (
                          <span className="text-xs text-muted-foreground">in Porter: {taken[s.ref]}</span>
                        ) : (
                          <span className="font-mono text-xs text-muted-foreground">{s.ref}</span>
                        )}
                      </Combobox.Item>
                    )}
                  </Combobox.Collection>
                </Combobox.Group>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
