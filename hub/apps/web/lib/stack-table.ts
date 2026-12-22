import { cn } from "./utils";

// No server imports: client tables use this too.

/**
 * Classes for a table that is a table from 640px up and a stack of rows below it (no sideways scrolling on a
 * phone). Cells marked `data-wide` take a whole line when stacked; `data-label` cells are hidden when stacked.
 */
export const STACK_TABLE = cn(
  "w-full table-fixed border-collapse text-sm",
  "[&_th]:h-9 [&_th]:px-4 [&_th]:text-left [&_th]:align-middle [&_th]:text-xs [&_th]:font-medium [&_th]:text-muted-foreground",
  "[&_td]:px-4 [&_td]:py-2 [&_td]:align-top [&_tbody_tr]:border-t [&_thead]:bg-muted/50",
  "max-sm:block max-sm:[&_thead]:hidden max-sm:[&_tbody]:block",
  "max-sm:[&_tbody_tr]:flex max-sm:[&_tbody_tr]:flex-wrap max-sm:[&_tbody_tr]:items-baseline max-sm:[&_tbody_tr]:gap-x-3 max-sm:[&_tbody_tr]:gap-y-1 max-sm:[&_tbody_tr]:px-4 max-sm:[&_tbody_tr]:py-2.5",
  "max-sm:[&_td]:block max-sm:[&_td]:p-0 max-sm:[&_td[data-wide]]:basis-full max-sm:[&_td[data-hide]]:hidden",
);
