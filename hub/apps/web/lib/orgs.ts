/** Organisations come from Foundry: a project's org is the `<org>` of its Foundry ref. Unlinked projects: Other. */
export const OTHER = "other";
export const ORG_COOKIE = "porter_org";

export type Org = { slug: string; label: string; projects: string[] };

export const orgOf = (foundryRef: string | null | undefined) => foundryRef?.split("/")[0] || OTHER;

export const orgLabel = (slug: string) =>
  slug === OTHER
    ? "Other"
    : slug
        .split(/[-_]+/)
        .filter(Boolean)
        .map((w) => w[0].toUpperCase() + w.slice(1))
        .join(" ");

/** The orgs these projects fall into, A–Z with Other last, each with its project slugs. */
export function orgsOf(projects: { slug: string; foundryRef: string | null }[]): Org[] {
  const by = new Map<string, Org>();
  for (const p of projects) {
    const slug = orgOf(p.foundryRef);
    const o = by.get(slug) ?? { slug, label: orgLabel(slug), projects: [] };
    o.projects.push(p.slug);
    by.set(slug, o);
  }
  return [...by.values()].sort((a, b) =>
    a.slug === OTHER ? 1 : b.slug === OTHER ? -1 : a.label.localeCompare(b.label),
  );
}

/** The remembered org if the viewer can still see it; otherwise null (All organisations). */
export const pickOrg = (chosen: string | undefined, orgs: Org[]) =>
  orgs.find((o) => o.slug === chosen) ?? null;

/** Whether a People row belongs under an org: access to, or an invitation for, one of its projects. */
export const touches = (
  p: { kind: "user"; memberships: { slug: string }[] } | { kind: "invite"; invites: { slug: string }[] },
  only: Set<string>,
) => (p.kind === "user" ? p.memberships : p.invites).some((m) => only.has(m.slug));
