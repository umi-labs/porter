import { getDb } from "@porter-hub/db";
import { getAuth } from "../../../../../../lib/auth";
import { HttpError } from "../../../../../../lib/projects";
import { serveReport } from "../../../../../../lib/report";
import { loadProject } from "../../../../../../lib/views";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ slug: string; name: string }> }) {
  const { slug, name } = await params;
  // A browser opening a JSON report gets the readable page; ?raw (downloads, scripts) gets the file.
  const url = new URL(req.url);
  if (
    name.endsWith(".json") &&
    !url.searchParams.has("raw") &&
    (req.headers.get("accept") ?? "").includes("text/html")
  )
    return Response.redirect(new URL(`/p/${slug}/report/${name}`, url), 303);
  const s = await getAuth().api.getSession({ headers: req.headers });
  if (!s) return new Response("Sign in required", { status: 401 });
  try {
    const { snap } = await loadProject(getDb(), { id: s.user.id }, slug, "view");
    return snap ? await serveReport(snap.dir, name) : new Response("Not found", { status: 404 });
  } catch (e) {
    if (e instanceof HttpError) return new Response(e.message, { status: e.status });
    throw e;
  }
}
