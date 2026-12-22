import type { ReactNode } from "react";

/** A whole-page message (not found, no access, something broke): what happened, then the ways out. */
export function StatusPage({
  code,
  title,
  children,
  actions,
}: {
  code: string;
  title: string;
  children: ReactNode;
  actions: ReactNode;
}) {
  return (
    <section className="flex min-h-[50dvh] items-center justify-center py-12">
      <div className="animate-enter flex max-w-md flex-col items-start gap-4">
        <p className="m-0 font-mono text-sm text-muted-foreground tabular-nums">{code}</p>
        <h1 className="m-0 text-2xl font-semibold tracking-tight text-balance">{title}</h1>
        <div className="text-sm text-pretty text-muted-foreground">{children}</div>
        <div className="flex flex-wrap gap-2 pt-2">{actions}</div>
      </div>
    </section>
  );
}
