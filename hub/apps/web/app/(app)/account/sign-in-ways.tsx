"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item";
import type { SignInWay } from "@/lib/account";
import { authClient } from "@/lib/auth-client";
import { fmtAgo } from "@/lib/format";

/** Sign-in methods: link one while signed in, or unlink one (never the last). */
export function SignInWays({ ways }: { ways: SignInWay[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const linkedCount = ways.filter((w) => w.linkedAt).length;

  const link = async (provider: string) => {
    setBusy(provider);
    setError(null);
    const { error: e } = await authClient.linkSocial({ provider, callbackURL: "/account" });
    if (e) {
      setError(e.message ?? "Couldn't link that account");
      setBusy(null);
    }
  };
  const unlink = async (accountId: string, id: string) => {
    setBusy(id);
    setError(null);
    const { error: e } = await authClient.unlinkAccount({ accountId });
    setBusy(null);
    if (e) setError(e.message ?? "Couldn't unlink that account");
    else router.refresh();
  };

  return (
    <>
      <ItemGroup className="animate-enter overflow-hidden rounded-lg bg-card ring-1 ring-foreground/10">
        {ways.map((w) => (
          <Item key={w.id} size="sm" className="rounded-none border-0 border-t px-4 py-3 first:border-t-0">
            <ItemContent className="min-w-0">
              <ItemTitle className="text-sm font-semibold">{w.label}</ItemTitle>
              {w.linkedAt && <ItemDescription>Linked {fmtAgo(w.linkedAt)}</ItemDescription>}
            </ItemContent>
            <ItemActions>
              {w.linkedAt ? (
                <>
                  <Badge variant="outline">Linked</Badge>
                  {w.id !== "credential" && w.accountId && linkedCount > 1 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="press"
                      disabled={busy === w.id}
                      onClick={() => unlink(w.accountId as string, w.id)}
                    >
                      Unlink
                    </Button>
                  )}
                </>
              ) : w.linkable ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="press"
                  disabled={busy === w.id}
                  onClick={() => link(w.id)}
                >
                  Link
                </Button>
              ) : (
                <Badge variant="outline" className="border-dashed text-muted-foreground">
                  Not linked
                </Badge>
              )}
            </ItemActions>
          </Item>
        ))}
      </ItemGroup>
      {error && (
        <p role="alert" className="m-0 text-sm text-destructive">
          {error}
        </p>
      )}
    </>
  );
}
