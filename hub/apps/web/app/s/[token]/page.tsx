import { getDb } from "@porter-hub/db";
import { ChevronRightIcon } from "lucide-react";
import { notFound } from "next/navigation";
import { FORM_WIDTH, PageTitle } from "@/components/porter/frame";
import { buttonVariants } from "@/components/ui/button";
import { REPORT_INFO, reportTitle } from "@/lib/report-data";
import { shareAllows } from "@/lib/shares";
import { listReports } from "@/lib/snapshot-reader";
import { Empty, NoSnapshot, Overview, Section } from "@/lib/view-parts";
import { loadShare } from "@/lib/views";

export const dynamic = "force-dynamic";

export default async function Shared({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const v = await loadShare(getDb(), token, "index");
  if (!v) notFound();
  const base = `/s/${token}`;
  const full = shareAllows(v.scope, "overview");
  return (
    <>
      <PageTitle
        title={v.project.name}
        sub={
          full
            ? "Read-only project: overview, issues, URLs and reports."
            : "Reports only. No sign-in, no editing."
        }
      />
      {!v.snap ? (
        <NoSnapshot />
      ) : !full ? (
        <Section title={`Reports from v${v.snap.version.number}`} className={FORM_WIDTH}>
          {listReports(v.snap.dir).length === 0 ? (
            <Empty title="No reports in this version" />
          ) : (
            <ul className="m-0 flex list-none flex-col p-0">
              {listReports(v.snap.dir).map((r) => (
                <li key={r} className="border-t first:border-t-0">
                  <a
                    // JSON reports open as a readable page; others (HTML) as they are.
                    href={
                      r.endsWith(".json")
                        ? `${base}/report/${encodeURIComponent(r)}`
                        : `${base}/reports/${encodeURIComponent(r)}`
                    }
                    className="group flex min-h-14 items-center gap-3 rounded-sm py-2"
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="font-medium text-foreground group-hover:text-primary group-hover:underline underline-offset-4">
                        {reportTitle(r)}
                      </span>
                      {REPORT_INFO[r]?.about && (
                        <span className="text-sm text-muted-foreground">{REPORT_INFO[r].about}</span>
                      )}
                    </span>
                    <code className="text-xs text-muted-foreground max-sm:hidden">{r}</code>
                    <ChevronRightIcon className="size-4 text-muted-foreground" aria-hidden="true" />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </Section>
      ) : (
        <>
          <nav aria-label="Shared project" className="flex gap-2">
            <a href={`${base}/issues`} className={buttonVariants({ variant: "outline" })}>
              Issues
            </a>
            <a href={`${base}/urls`} className={buttonVariants({ variant: "outline" })}>
              URLs
            </a>
          </nav>
          <Overview
            snap={v.snap}
            reportBase={`${base}/reports`}
            audience="share"
            issuesHref={`${base}/issues`}
          />
        </>
      )}
    </>
  );
}
