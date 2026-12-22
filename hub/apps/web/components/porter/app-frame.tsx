import { getDb } from "@porter-hub/db";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { shouldRemindTwoFactor } from "@/lib/accounts";
import { orgContext } from "@/lib/org-context";
import { type Role, roleCan } from "@/lib/permissions";
import { isStaff, listAllProjects, listProjects } from "@/lib/projects";
import { cn } from "@/lib/utils";
import { AppSidebar } from "./app-sidebar";
import { type Crumb, Crumbs, PAGE_WIDTH, type Tab } from "./frame";

/** Signed-in page chrome: the sidebar (projects, the current project's pages, the user menu), a slim bar with breadcrumbs, then the content column. */
export async function AppFrame({
  user,
  crumbs = [],
  project,
  role,
  tabs,
  version,
  here,
  wide,
  children,
}: {
  user: { id: string; name: string; email: string };
  crumbs?: Crumb[];
  project?: { name: string; slug: string };
  role?: string;
  tabs?: Tab[];
  /** The project version shown beside the breadcrumbs. */
  version?: number;
  /** A hub-level page highlighted in the sidebar. */
  here?: "people";
  /** Use the whole window, past PAGE_WIDTH. The page lays its own columns out to suit. */
  wide?: boolean;
  children: ReactNode;
}) {
  const [projects, staff, jar, remindTwoFactor] = await Promise.all([
    listProjects(getDb(), user),
    isStaff(getDb(), user),
    cookies(),
    shouldRemindTwoFactor(getDb(), user.id),
  ]);
  const { orgs, org, only } = await orgContext(staff ? await listAllProjects(getDb()) : projects);
  return (
    <TooltipProvider delay={500}>
      <SidebarProvider defaultOpen={jar.get("sidebar_state")?.value !== "false"}>
        <AppSidebar
          projects={projects
            .filter((p) => !only || only.includes(p.slug))
            .map((p) => ({ name: p.name, slug: p.slug }))}
          staff={staff}
          current={project}
          here={here}
          remindTwoFactor={remindTwoFactor}
          orgs={orgs}
          org={org}
          tabs={tabs}
          who={user.name || user.email}
          role={role}
        />
        <SidebarInset className="min-w-0 bg-transparent">
          <header className="sticky top-0 z-10 border-b bg-background/95 px-4 backdrop-blur-sm sm:px-6">
            <div className={cn("mx-auto flex min-h-14 w-full items-center gap-2", !wide && PAGE_WIDTH)}>
              <SidebarTrigger className="press -ml-2 size-11 pointer-fine:size-8" />
              {crumbs.length > 0 && (
                <>
                  <Separator
                    orientation="vertical"
                    className="mr-1 data-vertical:h-4 data-vertical:self-center"
                  />
                  <Crumbs crumbs={crumbs} lead={false} />
                  {version != null && (
                    <Badge
                      variant="outline"
                      className="ml-1 font-mono tabular-nums"
                      title="Latest project version"
                    >
                      v{version}
                    </Badge>
                  )}
                </>
              )}
            </div>
          </header>
          <div
            className={cn(
              "mx-auto flex w-full flex-col gap-6 px-4 pt-8 pb-16 text-sm sm:px-6",
              !wide && PAGE_WIDTH,
            )}
          >
            {children}
          </div>
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  );
}

/** The project's tabs for this role. Clients get Overview and Uploads only. */
export function projectTabs(slug: string, role: Role, active: string): Tab[] {
  const tabs: [string, string, boolean][] = [
    ["Overview", "", true],
    ["Issues", "/issues", roleCan(role, "view_raw")],
    ["Skipped", "/skipped", roleCan(role, "view_raw")],
    ["URLs", "/urls", roleCan(role, "view_raw")],
    ["Uploads", "/uploads", roleCan(role, "view")],
    ["Setup", "/setup", roleCan(role, "push")],
    [
      "Settings",
      "/settings",
      roleCan(role, "share") || roleCan(role, "manage_members") || roleCan(role, "manage_secrets"),
    ],
  ];
  return tabs
    .filter(([, , ok]) => ok)
    .map(([label, path]) => ({ label, href: `/p/${slug}${path}`, active: label === active }));
}

/** A signed-in project page: the sidebar with the role's pages, breadcrumbs, then the content. */
export function ProjectFrame({
  project,
  role,
  user,
  active,
  version,
  page,
  wide,
  children,
}: {
  project: { name: string; slug: string };
  role: Role;
  user: { id: string; name: string; email: string };
  active: string;
  version?: number;
  /** A page below a tab (a run), shown as the last breadcrumb. */
  page?: string;
  wide?: boolean;
  children: ReactNode;
}) {
  // Projects / <project> / <tab or page>: the project crumb links back to its overview from any of its pages.
  const here = page ?? (active === "Overview" ? null : active);
  const crumbs: Crumb[] = [
    { label: "Projects", href: "/" },
    here ? { label: project.name, href: `/p/${project.slug}` } : { label: project.name },
    ...(here ? [{ label: here }] : []),
  ];
  return (
    <AppFrame
      version={version}
      wide={wide}
      user={user}
      crumbs={crumbs}
      project={project}
      role={role}
      tabs={projectTabs(project.slug, role, active)}
    >
      {children}
    </AppFrame>
  );
}
