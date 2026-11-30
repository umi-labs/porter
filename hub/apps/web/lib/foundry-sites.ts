import { z } from "zod";

const Sites = z.object({
  organisations: z.array(
    z.object({
      slug: z.string(),
      name: z.string(),
      sites: z.array(z.object({ ref: z.string(), slug: z.string(), name: z.string() })),
    }),
  ),
});
export type FoundryOrg = z.infer<typeof Sites>["organisations"][number];
export type FoundrySites = { ok: true; organisations: FoundryOrg[] } | { ok: false; error: string };

/**
 * Foundry's sites for this hub's Porter connection, by organisation, for the "Foundry site" picker. Uses the
 * notifications connection Foundry set up (FOUNDRY_WEBHOOK_URL carries `?c=<connection id>`, with
 * FOUNDRY_WEBHOOK_TOKEN). Null when that isn't configured, so the page can fall back to typing the ref.
 */
export async function foundrySites(
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<FoundrySites | null> {
  const hook = env.FOUNDRY_WEBHOOK_URL;
  const token = env.FOUNDRY_WEBHOOK_TOKEN;
  if (!hook || !token) return null;
  let url: URL;
  try {
    const h = new URL(hook);
    url = new URL("/api/porter/sites", h.origin);
    url.searchParams.set("c", h.searchParams.get("c") ?? "");
  } catch {
    return { ok: false, error: "FOUNDRY_WEBHOOK_URL isn't a valid URL" };
  }
  try {
    const res = await fetchImpl(url, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
    });
    if (!res.ok) return { ok: false, error: `Foundry answered ${res.status}` };
    const parsed = Sites.safeParse(await res.json());
    if (!parsed.success) return { ok: false, error: "Foundry sent something unexpected" };
    return { ok: true, organisations: parsed.data.organisations };
  } catch (e) {
    return { ok: false, error: `Couldn't reach Foundry (${e instanceof Error ? e.message : "error"})` };
  }
}
