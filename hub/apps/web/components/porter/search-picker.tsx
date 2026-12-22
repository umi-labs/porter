"use client";
import { Combobox } from "@base-ui/react/combobox";
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A searchable single-choice list: type to filter, arrows and Enter to pick. Flat sibling of FoundrySitePicker. */
export function SearchPicker<T>({
  items,
  value,
  onChange,
  label,
  detail,
  id,
  placeholder,
  empty = "Nothing matches.",
  className,
  invalid,
}: {
  items: T[];
  value: T | null;
  onChange: (v: T) => void;
  /** The text shown and filtered on; also what identifies an item. */
  label: (v: T) => string;
  detail?: (v: T) => ReactNode;
  id?: string;
  placeholder?: string;
  empty?: string;
  className?: string;
  invalid?: boolean;
}) {
  return (
    <Combobox.Root
      items={items}
      value={value}
      onValueChange={(v) => v != null && onChange(v as T)}
      itemToStringLabel={label}
      isItemEqualToValue={(a: T, b: T) => label(a) === label(b)}
    >
      <div className="relative flex min-w-0">
        <Combobox.Input
          id={id}
          placeholder={placeholder}
          aria-invalid={invalid || undefined}
          className={cn(
            "h-9 w-full min-w-0 rounded-md border bg-background px-3 pr-9 font-mono text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50 aria-invalid:border-destructive",
            className,
          )}
        />
        <Combobox.Trigger
          aria-label="Show all"
          className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-muted-foreground"
        >
          <ChevronsUpDownIcon className="size-4" />
        </Combobox.Trigger>
      </div>
      <Combobox.Portal>
        <Combobox.Positioner sideOffset={4} align="start" className="z-50">
          <Combobox.Popup className="max-h-80 w-[var(--anchor-width)] min-w-64 overflow-y-auto rounded-lg border bg-popover p-1 text-sm text-popover-foreground shadow-md transition-[opacity,scale] duration-150 data-[ending-style]:scale-[0.97] data-[ending-style]:opacity-0 data-[starting-style]:scale-[0.97] data-[starting-style]:opacity-0 motion-reduce:transition-none">
            <Combobox.Empty className="px-3 py-2 text-muted-foreground empty:hidden">{empty}</Combobox.Empty>
            <Combobox.List>
              {(v: T) => (
                <Combobox.Item
                  key={label(v)}
                  value={v}
                  className="flex min-h-9 cursor-default items-center gap-2 rounded-md px-2 outline-none select-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground pointer-fine:min-h-8"
                >
                  <span className="w-4 shrink-0">
                    <Combobox.ItemIndicator>
                      <CheckIcon className="size-4" />
                    </Combobox.ItemIndicator>
                  </span>
                  <span className="min-w-0 flex-1 truncate font-mono">{label(v)}</span>
                  {detail && <span className="shrink-0 text-xs text-muted-foreground">{detail(v)}</span>}
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
