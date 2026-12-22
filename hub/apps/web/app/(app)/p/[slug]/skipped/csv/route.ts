import { getDb } from "@porter-hub/db";
import { getAuth } from "@/lib/auth";
import { HttpError } from "@/lib/projects";
import { readSkipped, skippedCsv } from "@/lib/skipped";
import { loadProject } from "@/lib/views";

export const dynamic = "force-dynamic";

/** The latest version's skipped items as CSV, for moving them by hand. */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const s = await getAuth().api.getSession({ headers: req.headers });
  if (!s) return new Response("Sign in required", { status: 401 });
  try {
    const { snap } = await loadProject(getDb(), { id: s.user.id }, slug, "view_raw");
    const rows = snap ? readSkipped(snap.dir) : null;
    if (!snap || !rows) return new Response("No skipped list in the latest version", { status: 404 });
    return new Response(skippedCsv(rows), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${slug}-v${snap.version.number}-skipped.csv"`,
        "cache-control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof HttpError) return new Response(e.message, { status: e.status });
    throw e;
  }
}
