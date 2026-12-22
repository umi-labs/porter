import { getDb } from "@porter-hub/db";
import { notFound } from "next/navigation";
import { ProjectFrame } from "@/components/porter/app-frame";
import { PageTitle } from "@/components/porter/frame";
import { ReportView } from "@/components/porter/report-view";
import { loadReport } from "@/lib/report";
import { REPORT_INFO, reportTitle } from "@/lib/report-data";
import { requireUser } from "@/lib/session";
import { orStatus } from "@/lib/view-parts";
import { loadProject } from "@/lib/views";

export const dynamic = "force-dynamic";

/** A report from the latest version, laid out for reading. The raw file stays at /p/<slug>/reports/<name>?raw. */
export default async function Report({ params }: { params: Promise<{ slug: string; name: string }> }) {
  const { slug, name: enc } = await params;
  const user = await requireUser();
  const { project, role, snap } = await orStatus(loadProject(getDb(), user, slug, "view"));
  const report = snap ? await loadReport(snap.dir, decodeURIComponent(enc)) : null;
  if (!snap || !report) notFound();
  const { name } = report;
  return (
    <ProjectFrame
      project={project}
      role={role}
      user={user}
      active="Overview"
      page={reportTitle(name)}
      version={snap.version.number}
    >
      <PageTitle
        title={reportTitle(name)}
        sub={`${REPORT_INFO[name]?.about ?? "A report porter wrote."} From v${snap.version.number}.`}
      />
      <ReportView report={report} rawHref={`/p/${slug}/reports/${encodeURIComponent(name)}?raw=1`} />
    </ProjectFrame>
  );
}
