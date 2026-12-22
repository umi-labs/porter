import { getDb } from "@porter-hub/db";
import { SHARE_HEADERS, serveReport } from "../../../../../lib/report";
import { loadShare } from "../../../../../lib/views";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ token: string; name: string }> }) {
  const { token, name } = await params;
  // A browser opening a JSON report gets the readable page (which 404s the same way); ?raw gets the file.
  const url = new URL(req.url);
  if (
    name.endsWith(".json") &&
    !url.searchParams.has("raw") &&
    (req.headers.get("accept") ?? "").includes("text/html")
  )
    return new Response(null, {
      status: 303,
      headers: { ...SHARE_HEADERS, location: `/s/${token}/report/${name}` },
    });
  const v = await loadShare(getDb(), token, "report");
  // Same 404 for unknown, expired, revoked and a missing snapshot or report.
  if (!v?.snap) return new Response("Not found", { status: 404, headers: SHARE_HEADERS });
  return await serveReport(v.snap.dir, name, SHARE_HEADERS);
}
