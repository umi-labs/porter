"use server";
import { getDb } from "@porter-hub/db";
import { revalidatePath } from "next/cache";
import * as accounts from "@/lib/accounts";
import { getAuth } from "@/lib/auth";
import { invitePerson, setAccess } from "@/lib/people";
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
    if (r.errors.length)
      return { error: `Not done for ${r.errors.join("; ")}${parts.length ? ` (${parts.join(", ")})` : ""}` };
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

export async function resetPassword(userId: string) {
  await accounts.sendPasswordReset(getDb(), getAuth(), await requireUser(), userId);
}
export async function deactivate(userId: string) {
  await accounts.deactivateUser(getDb(), await requireUser(), userId);
  done();
}
export async function reactivate(userId: string) {
  await accounts.reactivateUser(getDb(), await requireUser(), userId);
  done();
}
/** Projects that would be left without an owner if this person went. */
export async function orphans(userId: string) {
  await staff();
  return accounts.orphanedProjects(getDb(), userId);
}
export type DeleteState = { error?: string } | null;
export async function deleteAccount(userId: string, _prev: DeleteState, f: FormData): Promise<DeleteState> {
  try {
    await accounts.deleteUser(getDb(), await requireUser(), userId, str(f, "confirm"));
  } catch (e) {
    if (e instanceof svc.HttpError) return { error: e.message };
    throw e;
  }
  done();
  return null;
}

export type AccessState = { ok?: true; error?: string } | null;
/** Form: a `project` entry per ticked project and `role:<slug>` for each (see ProjectPicker). */
export async function saveAccess(userId: string, _prev: AccessState, f: FormData): Promise<AccessState> {
  try {
    const items = f.getAll("project").map((s) => {
      const slug = String(s);
      return { slug, role: svc.parse(svc.schemas.setRole, { role: str(f, `role:${slug}`) }).role };
    });
    const r = await setAccess(getDb(), await staff(), userId, items);
    done();
    return r.errors.length ? { error: `Saved, except: ${r.errors.join("; ")}` } : { ok: true };
  } catch (e) {
    if (e instanceof svc.HttpError) return { error: e.message };
    throw e;
  }
}
