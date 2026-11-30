import { describe, expect, test } from "vitest";
import { OTHER, orgLabel, orgOf, orgsOf, pickOrg, touches } from "./orgs";

describe("orgs from Foundry refs", () => {
  test("a project's org is the first part of its Foundry ref; unlinked projects are Other", () => {
    expect(orgOf("kirker/website")).toBe("kirker");
    expect(orgOf(null)).toBe(OTHER);
  });
  test("labels title-case the slug", () => {
    expect(orgLabel("hotel-football")).toBe("Hotel Football");
    expect(orgLabel(OTHER)).toBe("Other");
  });
  test("orgsOf lists each org once, A–Z, Other last, with their project slugs", () => {
    const orgs = orgsOf([
      { slug: "t1", foundryRef: "turquoise/site" },
      { slug: "x", foundryRef: null },
      { slug: "k1", foundryRef: "kirker/website" },
      { slug: "k2", foundryRef: "kirker/shop" },
    ]);
    expect(orgs.map((o) => o.label)).toEqual(["Kirker", "Turquoise", "Other"]);
    expect(orgs[0].projects).toEqual(["k1", "k2"]);
  });
  test("pickOrg keeps a visible choice and falls back to All (null) otherwise", () => {
    const orgs = orgsOf([{ slug: "k1", foundryRef: "kirker/website" }]);
    expect(pickOrg("kirker", orgs)?.slug).toBe("kirker");
    expect(pickOrg("acolyte", orgs)).toBeNull();
    expect(pickOrg(undefined, orgs)).toBeNull();
  });
});

test("a person shows under an org when they have access to, or an invite for, one of its projects", () => {
  const only = new Set(["k1"]);
  expect(touches({ kind: "user", memberships: [{ slug: "k1" }] }, only)).toBe(true);
  expect(touches({ kind: "user", memberships: [{ slug: "t1" }] }, only)).toBe(false);
  expect(touches({ kind: "invite", invites: [{ slug: "k1" }] }, only)).toBe(true);
});
