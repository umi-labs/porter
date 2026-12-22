"use server";
import { getDb } from "@porter-hub/db";
import { revalidatePath } from "next/cache";
import * as foundry from "@/lib/foundry";
import * as svc from "@/lib/projects";
import * as secrets from "@/lib/secrets";
import { requireUser } from "@/lib/session";
import * as shares from "@/lib/shares";
import * as siteRepo from "@/lib/site-repo";

const done = (slug: string) => revalidatePath(`/p/${slug}/settings`);
const str = (f: FormData, k: string) => String(f.get(k) ?? "");

/** Runs a change and returns its refusal as `{ error }` for the page to show inline, instead of throwing. */
async function attempt(
  slug: string,
  fn: () => Promise<unknown>,
  /** Already gone (done in another tab): not an error, the list just catches up. */
  goneIsDone = false,
): Promise<{ error?: string }> {
  try {
    await fn();
    done(slug);
    return {};
  } catch (e) {
    if (e instanceof svc.HttpError && goneIsDone && e.status === 404) {
      done(slug);
      return {};
    }
    if (e instanceof svc.HttpError) return { error: e.message };
    throw e;
  }
}

export async function invite(slug: string, _prev: unknown, f: FormData) {
  const email = str(f, "email").trim();
  const r = await attempt(slug, async () => {
    const u = await requireUser();
    await svc.access(getDb(), u, slug, "manage_members");
    const input = svc.parse(svc.schemas.invite, { email, role: str(f, "role") });
    await svc.createInvitation(getDb(), u, slug, input);
  });
  return r.error ? { ...r, email, at: Date.now() } : { sent: email, at: Date.now() };
}
export async function resend(slug: string, email: string) {
  return attempt(slug, async () => svc.resendInvitations(getDb(), await requireUser(), email, slug));
}
export async function revoke(slug: string, id: string) {
  return attempt(slug, async () => svc.revokeInvitation(getDb(), await requireUser(), slug, id), true);
}
export async function setRole(slug: string, userId: string, role: string) {
  return attempt(slug, async () => {
    const u = await requireUser();
    await svc.access(getDb(), u, slug, "manage_members");
    const input = svc.parse(svc.schemas.setRole, { role });
    await svc.setRole(getDb(), u, slug, userId, input.role);
  });
}
export async function removeMember(slug: string, userId: string) {
  return attempt(slug, async () => svc.removeMember(getDb(), await requireUser(), slug, userId));
}

export async function createShare(slug: string, _prev: unknown, f: FormData) {
  try {
    const r = await shares.createShare(getDb(), await requireUser(), slug, {
      scope: str(f, "scope"),
      report: str(f, "scope") === "single-report" ? str(f, "report") : undefined,
      days: str(f, "days"),
    });
    done(slug);
    // Returned to the form (shown once); never stored or put in a URL.
    return { token: r.token, expiresAt: r.expiresAt.toISOString() };
  } catch (e) {
    if (e instanceof svc.HttpError) return { error: e.message };
    throw e;
  }
}
export async function revokeShare(slug: string, id: string) {
  return attempt(slug, async () => shares.revokeShare(getDb(), await requireUser(), slug, id), true);
}

/** Run secrets are write-only: the value goes in once and never comes back to the page. */
export async function putSecret(slug: string, _prev: unknown, f: FormData) {
  const name = str(f, "name").trim();
  try {
    await secrets.putSecret(getDb(), await requireUser(), slug, name, { value: str(f, "value") });
    done(slug);
    return { saved: name };
  } catch (e) {
    if (e instanceof svc.HttpError) return { error: e.message };
    throw e;
  }
}
export async function deleteSecret(slug: string, name: string) {
  return attempt(slug, async () => secrets.deleteSecret(getDb(), await requireUser(), slug, name), true);
}

export async function setFoundry(slug: string, _prev: unknown, f: FormData) {
  try {
    const ref = f.get("clear") ? null : str(f, "ref");
    const r = await foundry.setFoundryRef(getDb(), await requireUser(), slug, ref);
    done(slug);
    revalidatePath("/", "layout"); // the organisation switcher
    return { saved: r.foundryRef };
  } catch (e) {
    if (e instanceof svc.HttpError) return { error: e.message };
    throw e;
  }
}

/** The Payload site repo runs clone for `config_dir`. */
export async function setSiteRepo(slug: string, _prev: unknown, f: FormData) {
  try {
    const clear = !!f.get("clear");
    const r = await siteRepo.setSiteRepo(getDb(), await requireUser(), slug, {
      repo: clear ? "" : str(f, "repo"),
      branch: str(f, "branch"),
      dir: str(f, "dir"),
    });
    done(slug);
    return {
      saved: r.repo ? `${r.repo}${r.branch ? `@${r.branch}` : ""} (${r.dir})` : null,
      warning: r.warning,
    };
  } catch (e) {
    if (e instanceof svc.HttpError) return { error: e.message, at: Date.now() };
    throw e;
  }
}

/** The site repo picker's GitHub lookups (staff only, server side; the token stays here). */
export async function siteRepoLookup(slug: string, q: Parameters<typeof siteRepo.pickerLookup>[3]) {
  try {
    return await siteRepo.pickerLookup(getDb(), await requireUser(), slug, q);
  } catch (e) {
    if (e instanceof svc.HttpError) return { ok: false as const, reason: e.message };
    throw e;
  }
}
