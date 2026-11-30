"use server";
import { getDb } from "@porter-hub/db";
import { redirect } from "next/navigation";
import { linkFoundry } from "@/lib/foundry";
import * as svc from "@/lib/projects";
import { requireUser } from "@/lib/session";

/** Staff only (createProject checks). The new project opens on its setup, to pick the source. */
export async function createProject(_prev: unknown, f: FormData) {
  let slug: string;
  try {
    const slugIn = String(f.get("slug") ?? "").trim();
    const input = svc.parse(svc.schemas.createProject, {
      name: String(f.get("name") ?? ""),
      slug: slugIn || undefined,
    });
    slug = (await svc.createProject(getDb(), await requireUser(), input)).slug;
  } catch (e) {
    if (e instanceof svc.HttpError) return { error: e.message };
    throw e;
  }
  redirect(`/p/${slug}/setup`);
}

/**
 * Staff: a project for a Foundry site, linked to it (its organisation comes with it). A site already linked
 * just opens its project. Same path as Foundry's own "Migrate content with Porter".
 */
export async function createFromFoundry(_prev: unknown, f: FormData) {
  let slug: string;
  try {
    const r = await linkFoundry(getDb(), await requireUser(), {
      ref: String(f.get("ref") ?? ""),
      name: String(f.get("name") ?? ""),
    });
    slug = r.slug;
    if (!r.created) redirect(`/p/${slug}`);
  } catch (e) {
    if (e instanceof svc.HttpError) return { error: e.message };
    throw e;
  }
  redirect(`/p/${slug}/setup`);
}
