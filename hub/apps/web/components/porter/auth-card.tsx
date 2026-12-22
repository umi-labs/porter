import type { ReactNode } from "react";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { LogoMark } from "./frame";

/** The centred card every sign-in style page uses: the Porter mark, then the card titled by the page's h1. */
export function AuthCard({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-[420px] flex-col justify-center gap-6 px-4 py-10">
      <span className="flex items-center gap-2 self-center text-base font-semibold">
        <LogoMark />
        Porter
      </span>
      <Card className="animate-enter text-sm">
        <CardHeader>
          <h1 className="m-0 font-heading text-lg font-semibold tracking-tight">{title}</h1>
          {description && <CardDescription className="text-sm">{description}</CardDescription>}
        </CardHeader>
        <CardContent className="flex flex-col gap-5">{children}</CardContent>
      </Card>
    </main>
  );
}
