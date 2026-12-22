import { getDb } from "@porter-hub/db";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/porter/frame";
import { ReportView } from "@/components/porter/report-view";
import { loadReport } from "@/lib/report";
import { REPORT_INFO, reportTitle } from "@/lib/report-data";
import { loadShare } from "@/lib/views";

export const dynamic = "force-dynamic";

/** A shared report, laid out for reading. The raw file stays at /s/<token>/reports/<name>?raw. */
export default async function SharedReport({ params }: { params: Promise<{ token: string; name: string }> }) {
  const { token, name: enc } = await params;
  const v = await loadShare(getDb(), token, "report");
  // Same 404 for unknown, expired, revoked and a missing snapshot or report.
  const report = v?.snap ? await loadReport(v.snap.dir, decodeURIComponent(enc)) : null;
  if (!v?.snap || !report) notFound();
  const { name } = report;
  return (
    <>
      <PageTitle
        title={reportTitle(name)}
        sub={`${REPORT_INFO[name]?.about ?? "A report porter wrote."} From v${v.snap.version.number}.`}
      />
      <ReportView report={report} rawHref={`/s/${token}/reports/${encodeURIComponent(name)}?raw=1`} />
    </>
  );
}
