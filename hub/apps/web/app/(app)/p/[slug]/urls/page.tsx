import { getDb } from "@porter-hub/db";
import { ProjectFrame } from "@/components/porter/app-frame";
import { FilterBar } from "@/components/porter/filter-bar";
import { PageTitle } from "@/components/porter/frame";
import { UrlViewMenu } from "@/components/porter/url-view-menu";
import { GraphView } from "@/components/porter/url-views/graph-view";
import { SunburstView } from "@/components/porter/url-views/sunburst-view";
import { TreeView } from "@/components/porter/url-views/tree-view";
import { TreemapView } from "@/components/porter/url-views/treemap-view";
import { Card } from "@/components/ui/card";
import { requireUser } from "@/lib/session";
import { pageNum, urlFilter, urlRows, urlsPage } from "@/lib/snapshot-reader";
import { buildUrlTree } from "@/lib/url-tree";
import { NoSnapshot, orStatus, UrlsView, urlFilterFields } from "@/lib/view-parts";
import { loadProject } from "@/lib/views";

export const dynamic = "force-dynamic";

const VIEWS = ["tree", "treemap", "sunburst", "graph"] as const;

export default async function Urls({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const page = pageNum(sp.page);
  const view = VIEWS.find((v) => v === sp.view);
  const filter = urlFilter(sp);
  const user = await requireUser();
  const { project, role, snap } = await orStatus(loadProject(getDb(), user, slug, "view_raw"));
  const base = `/p/${slug}/urls`;
  const menu = <UrlViewMenu base={base} />;
  // The structure views draw the same filtered URLs as the table.
  const counts = snap && view ? urlsPage(snap.dir, 1, { ...filter, group: undefined }) : null;
  const rows = snap && view ? urlRows(snap.dir, filter) : null;
  const tree = rows ? buildUrlTree(rows) : null;
  return (
    <ProjectFrame project={project} role={role} user={user} active="URLs" version={snap?.version.number}>
      <PageTitle
        title="URLs"
        sub="Every old URL, where it goes on the new site, and whether it needs a redirect."
      />
      {!snap ? (
        <NoSnapshot />
      ) : !view ? (
        <UrlsView snap={snap} page={page} filter={filter} base={base} end={menu} />
      ) : (
        <>
          <Card className="gap-0 p-3">
            {counts ? <FilterBar fields={urlFilterFields(counts)} end={menu} /> : menu}
          </Card>
          {!tree && <NoSnapshot />}
          {tree && tree.pages === 0 && <p className="m-0 text-muted-foreground">No URLs match.</p>}
          {tree && tree.pages > 0 && view === "tree" && <TreeView root={tree} base={base} />}
          {tree && tree.pages > 0 && view === "treemap" && <TreemapView root={tree} />}
          {tree && tree.pages > 0 && view === "sunburst" && <SunburstView root={tree} />}
          {tree && tree.pages > 0 && view === "graph" && <GraphView root={tree} base={base} />}
        </>
      )}
    </ProjectFrame>
  );
}
