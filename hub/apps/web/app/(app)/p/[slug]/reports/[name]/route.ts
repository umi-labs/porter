import { getDb } from "@porter-hub/db";
import { getAuth } from "../../../../../../lib/auth";
import { HttpError } from "../../../../../../lib/projects";
import { serveReport, serveTable, wantsPage } from "../../../../../../lib/report";
import { loadProject } from "../../../../../../lib/views";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ slug: string; name: string }> }) {
  const { slug, name } = await params;
  if (wantsPage(req))
    return new Response(null, {
      status: 303,
      headers: { location: `/p/${encodeURIComponent(slug)}/report/${encodeURIComponent(name)}` },
    });
  const s = await getAuth().api.getSession({ headers: req.headers });
  if (!s) return new Response("Sign in required", { status: 401 });
  try {
    const { snap } = await loadProject(getDb(), { id: s.user.id }, slug, "view");
    if (!snap) return new Response("Not found", { status: 404 });
    const table = new URL(req.url).searchParams.get("table");
    return table != null ? await serveTable(snap.dir, name, table) : await serveReport(snap.dir, name);
  } catch (e) {
    if (e instanceof HttpError) return new Response(e.message, { status: e.status });
    throw e;
  }
}
