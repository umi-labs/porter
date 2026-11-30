"use client";
import { ChevronsUpDownIcon } from "lucide-react";
import { useTransition } from "react";
import { setOrg } from "@/app/(app)/org-actions";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import type { Org } from "@/lib/orgs";

/** Pick one client (from Foundry) or all of them; scopes the sidebar, overview and People. */
export function OrgSwitcher({ orgs, current }: { orgs: Org[]; current: Org | null }) {
  const [pending, start] = useTransition();
  const label = current?.label ?? "All organisations";
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<SidebarMenuButton size="lg" className="press" aria-busy={pending} tooltip={label} />}
          >
            <Avatar className="size-8 rounded-md">
              <AvatarFallback className="rounded-md bg-primary text-xs text-primary-foreground">
                {label[0]}
              </AvatarFallback>
            </Avatar>
            <span className="grid min-w-0 flex-1 text-left leading-tight">
              <span className="truncate text-sm font-medium">{label}</span>
              <span className="truncate text-xs text-muted-foreground">
                {current
                  ? `${current.projects.length} project${current.projects.length === 1 ? "" : "s"}`
                  : "Every client you can see"}
              </span>
            </span>
            <ChevronsUpDownIcon className="ml-auto" />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="right" align="start" className="min-w-60">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Organisation</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={current?.slug ?? ""}
                onValueChange={(v) => start(() => setOrg(String(v)))}
              >
                <DropdownMenuRadioItem value="" closeOnClick className="min-h-11 pointer-fine:min-h-8">
                  All organisations
                </DropdownMenuRadioItem>
                {orgs.map((o) => (
                  <DropdownMenuRadioItem
                    key={o.slug}
                    value={o.slug}
                    closeOnClick
                    className="min-h-11 pointer-fine:min-h-8"
                  >
                    {o.label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
