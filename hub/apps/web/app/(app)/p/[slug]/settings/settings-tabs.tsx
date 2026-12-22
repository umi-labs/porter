"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useEffect } from "react";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { tabForHash } from "@/lib/settings-tabs";

export type SettingsTab = {
  id: string;
  label: string;
  count?: number;
  /** Something here needs doing, in a word or two. */
  alert?: string;
  panel: ReactNode;
};

/** The settings areas, one at a time. The tab lives in `?tab=`, so it can be linked to and survives a reload. */
export function SettingsTabs({ tabs }: { tabs: SettingsTab[] }) {
  const asked = useSearchParams().get("tab");
  const path = usePathname();
  const value = tabs.find((t) => t.id === asked)?.id ?? tabs[0].id;
  const router = useRouter();
  const href = (id: string) => `${path}?tab=${encodeURIComponent(id)}`;
  // Links from before there were tabs (#shares, #secrets, …). Through the router: on the first render Next isn't
  // watching window.history yet, so replaceState would change the address and not the tab.
  // biome-ignore lint/correctness/useExhaustiveDependencies: listens once per page
  useEffect(() => {
    const follow = () => {
      const id = tabForHash(window.location.hash);
      if (id) router.replace(href(id), { scroll: false });
    };
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, [path]);
  return (
    <Tabs value={value} onValueChange={(v) => window.history.replaceState(null, "", href(String(v)))}>
      <TabsList aria-label="Settings">
        {tabs.map((t) => (
          <TabsTrigger key={t.id} value={t.id}>
            {t.label}
            {t.alert ? (
              <Badge variant="outline" className="border-warn/40 bg-warn-soft text-foreground">
                {t.alert}
              </Badge>
            ) : (
              !!t.count && <span className="font-normal text-muted-foreground tabular-nums">{t.count}</span>
            )}
          </TabsTrigger>
        ))}
      </TabsList>
      {tabs.map((t) => (
        // Kept mounted, so something half typed is still there after a look at another tab.
        <TabsContent key={t.id} value={t.id} keepMounted className="@container">
          {t.panel}
        </TabsContent>
      ))}
    </Tabs>
  );
}
