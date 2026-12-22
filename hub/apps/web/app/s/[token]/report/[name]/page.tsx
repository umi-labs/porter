import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { getDb } from "@porter-hub/db";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/porter/frame";
import { ReportView } from "@/components/porter/report-view";
import { REPORT_INFO, reportTitle } from "@/lib/report-data";
import { listReports } from "@/lib/snapshot-reader";
import { loadShare } from "@/lib/views";

export const dynamic = "force-dynamic";

/** A shared JSON report, laid out for reading. The raw file stays at /s/<token>/reports/<name>?raw. */
export default async function SharedReport({ params }: { params: Promise<{ token: string; name: string }> }) {
  const { token, name: enc } = await params;
  const name = decodeURIComponent(enc);
  const v = await loadShare(getDb(), token, "report");
  // Same 404 for unknown, expired, revoked and a missing snapshot or report.
  const hit = v?.snap ? listReports(v.snap.dir).find((n) => n === name) : undefined;
  if (!v?.snap || !hit || hit.endsWith(".html")) notFound();
  let data: unknown = null;
  try {
    data = JSON.parse(await readFile(join(v.snap.dir, "reports", hit), "utf8"));
  } catch {}
  return (
    <>
      <PageTitle
        title={reportTitle(name)}
        sub={`${REPORT_INFO[name]?.about ?? "A report porter wrote."} From v${v.snap.version.number}.`}
      />
      <ReportView name={name} data={data} rawHref={`/s/${token}/reports/${encodeURIComponent(name)}?raw=1`} />
    </>
  );
}
