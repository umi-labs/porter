import type { ReactNode } from "react";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

// No server imports: the report page (a client component) uses this too.

/**
 * The hub's card: a title, an optional muted line and an optional action, then the body. `flush` drops the body's
 * side and bottom padding so rows can run edge to edge with hairline dividers (no cards inside cards).
 */
export function Section({
  title,
  aside,
  action,
  children,
  className,
  id,
  flush,
}: {
  title: ReactNode;
  aside?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
  flush?: boolean;
}) {
  return (
    <Card id={id} className={cn("min-w-0 scroll-mt-6 text-sm", flush && "pb-0", className)}>
      <CardHeader>
        <CardTitle className="text-base font-semibold">{title}</CardTitle>
        {aside && <CardDescription className="text-sm">{aside}</CardDescription>}
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      <CardContent className={cn("flex min-w-0 flex-col", flush ? "gap-0 px-0" : "gap-3")}>
        {children}
      </CardContent>
    </Card>
  );
}
