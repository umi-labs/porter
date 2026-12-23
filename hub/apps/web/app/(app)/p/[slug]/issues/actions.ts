"use server";
import { getDb } from "@porter-hub/db";
import { revalidatePath } from "next/cache";
import { resolveIssue, skipItems, undoResolution, unskipItem } from "@/lib/issue-actions";
import { HttpError } from "@/lib/projects";
import { requireUser } from "@/lib/session";

export type ActionState = { ok?: true; saved?: number; error?: string } | null;

async function run(slug: string, f: () => Promise<{ number: number } | unknown>): Promise<ActionState> {
  try {
    const r = await f();
    revalidatePath(`/p/${slug}`, "layout");
    return { ok: true, ...(r && typeof r === "object" && "number" in r ? { saved: Number(r.number) } : {}) };
  } catch (e) {
    if (e instanceof HttpError) return { error: e.message };
    throw e;
  }
}
const s = (f: FormData, k: string) => String(f.get(k) ?? "");

/** Adds `[[skip]]` for each `sourceId` in the form to porter.toml (one new version). */
export async function skip(slug: string, _prev: ActionState, f: FormData) {
  const user = await requireUser();
  return run(slug, () =>
    skipItems(getDb(), user, slug, { sourceIds: f.getAll("sourceId").map(String), reason: s(f, "reason") }),
  );
}

/** Removes the item's `[[skip]]` entry (a new version). */
export async function unskip(slug: string, _prev: ActionState, f: FormData) {
  const user = await requireUser();
  return run(slug, () => unskipItem(getDb(), user, slug, { sourceId: s(f, "sourceId") }));
}

/** Marks an issue handled or won't fix; applied by the next run. */
export async function resolve(slug: string, _prev: ActionState, f: FormData) {
  const user = await requireUser();
  return run(slug, () =>
    resolveIssue(getDb(), user, slug, { issueId: s(f, "issueId"), as: s(f, "as"), note: s(f, "note") }),
  );
}

/** Withdraws a resolution no run has applied yet. */
export async function undo(slug: string, _prev: ActionState, f: FormData) {
  const user = await requireUser();
  return run(slug, () => undoResolution(getDb(), user, slug, { issueId: s(f, "issueId") }));
}
