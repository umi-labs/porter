import { getDb } from "@porter-hub/db";
import { ProjectFrame } from "@/components/porter/app-frame";
import { PageTitle } from "@/components/porter/frame";
import { GraphView } from "@/components/porter/url-views/graph-view";
import { SunburstView } from "@/components/porter/url-views/sunburst-view";
import { TreeView } from "@/components/porter/url-views/tree-view";
import { TreemapView } from "@/components/porter/url-views/treemap-view";
import { requireUser } from "@/lib/session";
import { pageNum, urlFilter, urlRows } from "@/lib/snapshot-reader";
import { buildUrlTree } from "@/lib/url-tree";
import { FilterChips, NoSnapshot, orStatus, UrlsView } from "@/lib/view-parts";
import { loadProject } from "@/lib/views";

export const dynamic = "force-dynamic";

const VIEWS = [
  { value: undefined, text: "Table" },
  { value: "tree", text: "Tree" },
  { value: "treemap", text: "Treemap" },
  { value: "sunburst", text: "Sunburst" },
  { value: "graph", text: "Graph" },
] as const;
type View = (typeof VIEWS)[number]["value"];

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
  const view = VIEWS.find((v) => v.value && v.value === sp.view)?.value as View;
  const user = await requireUser();
  const { project, role, snap } = await orStatus(loadProject(getDb(), user, slug, "view_raw"));
  const base = `/p/${slug}/urls`;
  const rows = snap && view ? urlRows(snap.dir) : null;
  const tree = rows ? buildUrlTree(rows) : null;
  return (
    <ProjectFrame project={project} role={role} user={user} active="URLs">
      <PageTitle title="URLs" sub="Every old URL and what it maps to on the new site." />
      {snap ? (
        <>
          <FilterChips
            label="View"
            current={view}
            href={(v) => (v ? `${base}?view=${v}` : base)}
            options={VIEWS.map((v) => ({ value: v.value, text: v.text }))}
          />
          {!view && <UrlsView snap={snap} page={page} filter={urlFilter(sp)} base={base} />}
          {view && !tree && <NoSnapshot />}
          {tree && tree.pages === 0 && (
            <p className="m-0 text-muted-foreground">No URLs in this version yet.</p>
          )}
          {tree && tree.pages > 0 && view === "tree" && <TreeView root={tree} base={base} />}
          {tree && tree.pages > 0 && view === "treemap" && <TreemapView root={tree} />}
          {tree && tree.pages > 0 && view === "sunburst" && <SunburstView root={tree} />}
          {tree && tree.pages > 0 && view === "graph" && <GraphView root={tree} base={base} />}
        </>
      ) : (
        <NoSnapshot />
      )}
    </ProjectFrame>
  );
}
