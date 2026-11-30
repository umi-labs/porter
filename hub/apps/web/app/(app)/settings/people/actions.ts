"use server";
import { getDb } from "@porter-hub/db";
import { revalidatePath } from "next/cache";
import { invitePerson } from "@/lib/people";
import type { Role } from "@/lib/permissions";
import * as svc from "@/lib/projects";
import { requireUser } from "@/lib/session";

const staff = async () => svc.staffActor(getDb(), await requireUser());
const done = () => revalidatePath("/settings/people");
const str = (f: FormData, k: string) => String(f.get(k) ?? "");

export type InviteState = { ok?: string; error?: string } | null;

/** Form: `email`, a `project` entry per ticked project (its slug), and `role:<slug>` for each. */
export async function invite(_prev: InviteState, f: FormData): Promise<InviteState> {
  try {
    const items = f.getAll("project").map((s) => {
      const slug = String(s);
      return { slug, role: svc.parse(svc.schemas.setRole, { role: str(f, `role:${slug}`) }).role };
    });
    if (items.length === 0) return { error: "Pick at least one project" };
    const r = await invitePerson(getDb(), await staff(), str(f, "email"), items);
    done();
    const parts = [
      r.invited.length && `invited to ${r.invited.length}`,
      r.added.length && `added to ${r.added.length}`,
      r.skipped.length && `${r.skipped.length} already had access or an invitation`,
    ].filter(Boolean);
    return { ok: `Done: ${parts.join(", ")}.` };
  } catch (e) {
    if (e instanceof svc.HttpError) return { error: e.message };
    throw e;
  }
}

export async function resend(email: string) {
  await svc.resendInvitations(getDb(), await staff(), email, null);
  done();
}
export async function revoke(slug: string, id: string) {
  await svc.revokeInvitation(getDb(), await staff(), slug, id);
  done();
}
export async function changeRole(slug: string, userId: string, role: Role) {
  await svc.setRole(getDb(), await staff(), slug, userId, role);
  done();
}
export async function remove(slug: string, userId: string) {
  await svc.removeMember(getDb(), await staff(), slug, userId);
  done();
}
