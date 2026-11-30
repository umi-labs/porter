import { describe, expect, test } from "vitest";
import type { Person } from "./people";
import { filterPeople, peopleFilter } from "./people-filter";

const user = (over: Partial<Extract<Person, { kind: "user" }>>): Person => ({
  kind: "user",
  id: over.email ?? "x",
  name: "X",
  email: "x@x.test",
  staff: false,
  banned: false,
  twoFactor: false,
  hasPassword: false,
  memberships: [],
  ...over,
});
const people: Person[] = [
  user({
    name: "Ann Staff",
    email: "ann@umi.test",
    staff: true,
    twoFactor: true,
    memberships: [{ slug: "k", project: "K", role: "owner" }],
  }),
  user({
    name: "Cal Client",
    email: "cal@client.test",
    memberships: [{ slug: "t", project: "T", role: "client" }],
  }),
  user({ name: "Dee Gone", email: "dee@client.test", banned: true }),
  {
    kind: "invite",
    email: "new@client.test",
    invites: [{ id: "i", slug: "k", project: "K", role: "client", expiresAt: new Date() }],
  },
];
const emails = (f: Parameters<typeof filterPeople>[1]) => filterPeople(people, f).map((p) => p.email);

describe("people filters", () => {
  test("type: staff, client, invited, deactivated", () => {
    expect(emails({ type: ["staff"] })).toEqual(["ann@umi.test"]);
    expect(emails({ type: ["invited", "deactivated"] })).toEqual(["dee@client.test", "new@client.test"]);
    expect(emails({ type: ["client"] })).toEqual(["cal@client.test", "dee@client.test"]);
  });
  test("project and role look at memberships and invitations", () => {
    expect(emails({ project: ["k"] })).toEqual(["ann@umi.test", "new@client.test"]);
    expect(emails({ role: ["client"] })).toEqual(["cal@client.test", "new@client.test"]);
  });
  test("2FA and text", () => {
    expect(emails({ twoFactor: ["on"] })).toEqual(["ann@umi.test"]);
    expect(emails({ q: "CAL" })).toEqual(["cal@client.test"]);
  });
  test("params parse into a filter, junk dropped", () => {
    expect(peopleFilter({ type: "staff,bogus", role: "owner", q: " x " })).toEqual({
      type: ["staff"],
      role: ["owner"],
      project: undefined,
      twoFactor: undefined,
      q: "x",
    });
  });
});
