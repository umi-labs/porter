import { run } from "@porter-hub/db";
import { desc, inArray } from "drizzle-orm";
import type { State } from "@/components/porter/chip";
import { projectHeadline } from "./headline";
import type { Db } from "./permissions";

export type LastRun = {
  id: string;
  state: string;
  exitCode: number | null;
  apply: boolean;
  stages: string[];
  createdAt: Date;
};

/** The latest hub run of each project, by project id. */
export async function lastRuns(db: Db, projectIds: string[]) {
  if (!projectIds.length) return new Map<string, LastRun>();
  const rows = await db
    .selectDistinctOn([run.projectId], {
      projectId: run.projectId,
      id: run.id,
      state: run.state,
      exitCode: run.exitCode,
      apply: run.apply,
      stages: run.stages,
      createdAt: run.createdAt,
    })
    .from(run)
    .where(inArray(run.projectId, projectIds))
    .orderBy(run.projectId, desc(run.createdAt));
  return new Map(rows.map((r) => [r.projectId, r as LastRun]));
}

export type HomeNext = { label: string; href: string; urgent?: boolean } | null;

/**
 * The projects table's "next" column and sort weight, from the latest version's stored status and the last run.
 * Lower weight sorts first: live and failed runs, then errors, then the rest.
 */
export function homeRow(
  slug: string,
  latest: { status: unknown } | null,
  last: LastRun | undefined,
): { headline: { state: State; label: string } | null; errors: number; next: HomeNext; weight: number } {
  const p = `/p/${slug}`;
  const headline = projectHeadline(latest?.status ?? null);
  const s = latest?.status as { open_issues?: { error?: unknown } } | null | undefined;
  const errors = typeof s?.open_issues?.error === "number" ? s.open_issues.error : 0;
  if (last && (last.state === "queued" || last.state === "running"))
    return { headline, errors, next: { label: "Watch the run", href: `${p}/runs/${last.id}` }, weight: 0 };
  if (last?.state === "failed")
    return {
      headline,
      errors,
      next: { label: "See why the run failed", href: `${p}/runs/${last.id}`, urgent: true },
      weight: 1,
    };
  if (!latest) return { headline, errors, next: { label: "Set it up", href: p }, weight: 4 };
  if (errors > 0)
    return {
      headline,
      errors,
      next: {
        label: `Fix ${errors === 1 ? "the error" : "errors"}`,
        href: `${p}/issues?severity=error`,
        urgent: true,
      },
      weight: 2,
    };
  if (headline?.state === "interrupted")
    return { headline, errors, next: { label: "Resume the run", href: `${p}#runs` }, weight: 2 };
  if (headline?.state === "dry-run")
    return { headline, errors, next: { label: "Review, then apply", href: p }, weight: 3 };
  if (headline?.label === "Loaded · not verified")
    return { headline, errors, next: { label: "Run verify", href: `${p}#runs` }, weight: 3 };
  if (headline?.label === "Loaded · verified") return { headline, errors, next: null, weight: 5 };
  return { headline, errors, next: { label: "Run it", href: `${p}#runs` }, weight: 3 };
}
