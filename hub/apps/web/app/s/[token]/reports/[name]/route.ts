import { getDb } from "@porter-hub/db";
import { SHARE_HEADERS, serveReport, serveTable, wantsPage } from "../../../../../lib/report";
import { loadShare } from "../../../../../lib/views";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ token: string; name: string }> }) {
  const { token, name } = await params;
  // The page 404s the same way for a bad token.
  if (wantsPage(req))
    return new Response(null, {
      status: 303,
      headers: {
        ...SHARE_HEADERS,
        location: `/s/${encodeURIComponent(token)}/report/${encodeURIComponent(name)}`,
      },
    });
  const v = await loadShare(getDb(), token, "report", name);
  // Same 404 for unknown, expired, revoked and a missing snapshot or report.
  if (!v?.snap) return new Response("Not found", { status: 404, headers: SHARE_HEADERS });
  const table = new URL(req.url).searchParams.get("table");
  return table != null
    ? await serveTable(v.snap.dir, name, table, SHARE_HEADERS)
    : await serveReport(v.snap.dir, name, SHARE_HEADERS);
}
