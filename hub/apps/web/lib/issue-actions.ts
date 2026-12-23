import { issueResolution } from "@porter-hub/db";
import { addSkip, removeSkip } from "@porter-hub/porter/config";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "./permissions";
import { type Actor, access, audit, HttpError, parse } from "./projects";
import { commitToml } from "./setup";
import { latestSnapshot, withDb } from "./snapshot-reader";
import { refuseWhileRunning } from "./versions";

const text = (max: number, what: string) =>
  z
    .string()
    .trim()
    .min(1, `${what} is required`)
    .max(max)
    .refine((v) => !v.includes("\0"), "must not contain NUL");

const schemas = {
  skip: z.object({
    sourceIds: z.array(text(2000, "the source id")).min(1, "choose at least one item").max(500),
    reason: text(1000, "a reason"),
  }),
  unskip: z.object({ sourceId: text(2000, "the source id") }),
  resolve: z.object({
    issueId: z.uuid(),
    as: z.enum(["handled", "wont-fix"]),
    note: text(2000, "a note"),
  }),
  undo: z.object({ issueId: z.uuid() }),
};

/**
 * Adds a `[[skip]]` entry per item (by the source's own id) to porter.toml, as one new version, through the same
 * path as Setup and the raw editor: same permission (push), refused while a run is active, comments kept.
 */
export async function skipItems(db: Db, actor: Actor, slug: string, input: unknown) {
  const { project: p } = await access(db, actor, slug, "push");
  const s = parse(schemas.skip, input);
  const ids = [...new Set(s.sourceIds)];
  return commitToml(
    db,
    actor,
    p,
    (prev) => edited(prev, (t) => ids.reduce((acc, id) => addSkip(acc, id, s.reason), t)),
    {
      message: `skipped ${ids.length === 1 ? ids[0] : `${ids.length} items`} on the hub`,
      detail: { skip: ids },
    },
  );
}

/** Removes an item's `[[skip]]` entry from porter.toml, as a new version. */
export async function unskipItem(db: Db, actor: Actor, slug: string, input: unknown) {
  const { project: p } = await access(db, actor, slug, "push");
  const s = parse(schemas.unskip, input);
  return commitToml(db, actor, p, (prev) => edited(prev, (t) => removeSkip(t, s.sourceId)), {
    message: `un-skipped ${s.sourceId} on the hub`,
    detail: { unskip: s.sourceId },
  });
}

function edited(prev: string | null, f: (t: string) => string) {
  if (prev == null) throw new HttpError(409, "The project has no porter.toml yet; set it up first");
  try {
    return f(prev);
  } catch (e) {
    // addSkip/removeSkip say when only a hand edit will do; a parse error means the file itself is broken.
    const m = (e as Error).message;
    throw new HttpError(
      409,
      /raw editor/.test(m) ? m : "The latest porter.toml can't be read; fix it in Setup",
    );
  }
}

/**
 * Records "handled" or "won't fix" for an issue. Issues live in project.db inside the snapshot, which only porter
 * writes, so the hub keeps the resolution as pending and the worker applies it (`porter issues --resolve`)
 * before the next run's stages; the Issues page shows it straight away. Allowed while a run is active: it then
 * applies to the run after. A newer resolution of the same issue replaces a pending one.
 */
export async function resolveIssue(db: Db, actor: Actor, slug: string, input: unknown) {
  const { project: p } = await access(db, actor, slug, "push");
  const s = parse(schemas.resolve, input);
  const snap = await latestSnapshot(db, p.id);
  const found = snap
    ? withDb(
        snap.dir,
        (q) => q("SELECT 1 FROM issues WHERE id = ? AND deleted_at IS NULL", s.issueId).length > 0,
      )
    : null;
  if (!found) throw new HttpError(404, "No such issue in the latest version");
  await db.transaction(async (tx) => {
    await tx
      .delete(issueResolution)
      .where(
        and(
          eq(issueResolution.projectId, p.id),
          eq(issueResolution.issueId, s.issueId),
          isNull(issueResolution.appliedAt),
        ),
      );
    await tx.insert(issueResolution).values({
      projectId: p.id,
      issueId: s.issueId,
      resolution: s.as,
      note: s.note,
      createdBy: actor.id,
    });
    await audit(tx, actor, p.id, "issue.resolve", s.issueId, { as: s.as });
  });
}

/** Withdraws a resolution that no run has applied yet. Not while a run is active: it may be applying it. */
export async function undoResolution(db: Db, actor: Actor, slug: string, input: unknown) {
  const { project: p } = await access(db, actor, slug, "push");
  const s = parse(schemas.undo, input);
  await refuseWhileRunning(db, p.id);
  const gone = await db
    .delete(issueResolution)
    .where(
      and(
        eq(issueResolution.projectId, p.id),
        eq(issueResolution.issueId, s.issueId),
        isNull(issueResolution.appliedAt),
      ),
    )
    .returning({ id: issueResolution.id });
  if (!gone.length) throw new HttpError(404, "Nothing pending for that issue");
  await audit(db, actor, p.id, "issue.unresolve", s.issueId);
}

export type Pending = { resolution: "handled" | "wont-fix"; note: string };
/** Resolutions waiting for the next run, by issue id. */
export async function pendingResolutions(db: Db, projectId: string) {
  const rows = await db
    .select({
      issueId: issueResolution.issueId,
      resolution: issueResolution.resolution,
      note: issueResolution.note,
    })
    .from(issueResolution)
    .where(and(eq(issueResolution.projectId, projectId), isNull(issueResolution.appliedAt)));
  return new Map(rows.map((r) => [r.issueId, { resolution: r.resolution, note: r.note } as Pending]));
}
