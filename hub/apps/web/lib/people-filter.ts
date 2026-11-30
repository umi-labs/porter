import type { Person } from "./people";

type Sp = Record<string, string | string[] | undefined>;
export type PeopleType = "staff" | "client" | "invited" | "deactivated";
export type PeopleFilter = {
  type?: PeopleType[];
  project?: string[];
  role?: string[];
  twoFactor?: ("on" | "off")[];
  q?: string;
};

const ROLES = ["owner", "developer", "viewer", "client"];
const one = (v: Sp[string]) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : undefined);
const list = <T extends string>(v: Sp[string], ok: (x: string) => boolean) => {
  const xs = (one(v) ?? "").split(",").filter((x) => x && ok(x));
  return xs.length ? (xs as T[]) : undefined;
};

/** The People filters from the page's search params (the filter bar's format); junk is dropped. */
export const peopleFilter = (sp: Sp): PeopleFilter => ({
  type: list<PeopleType>(sp.type, (x) => ["staff", "client", "invited", "deactivated"].includes(x)),
  project: list(sp.project, (x) => /^[a-z0-9-]{1,64}$/.test(x)),
  role: list(sp.role, (x) => ROLES.includes(x)),
  twoFactor: list<"on" | "off">(sp.twoFactor, (x) => x === "on" || x === "off"),
  q: one(sp.q),
});

const access = (p: Person) => (p.kind === "user" ? p.memberships : p.invites);
const typeOf = (p: Person): PeopleType[] =>
  p.kind === "invite"
    ? ["invited"]
    : [p.staff ? "staff" : "client", ...(p.banned ? ["deactivated" as const] : [])];

/** People matching every given filter (values within one filter are alternatives). */
export function filterPeople(people: Person[], f: PeopleFilter) {
  const q = f.q?.toLowerCase();
  return people.filter(
    (p) =>
      (!f.type || typeOf(p).some((t) => f.type?.includes(t))) &&
      (!f.project || access(p).some((m) => f.project?.includes(m.slug))) &&
      (!f.role || access(p).some((m) => f.role?.includes(m.role))) &&
      (!f.twoFactor || f.twoFactor.includes(p.kind === "user" && p.twoFactor ? "on" : "off")) &&
      (!q || p.email.toLowerCase().includes(q) || (p.kind === "user" && p.name.toLowerCase().includes(q))),
  );
}

/** How many people have each value, for the filter bar's counts. */
export function peopleCounts(people: Person[]) {
  const tally = (pick: (p: Person) => string[]) => {
    const m = new Map<string, number>();
    for (const p of people) for (const k of new Set(pick(p))) m.set(k, (m.get(k) ?? 0) + 1);
    return m;
  };
  return {
    type: tally(typeOf),
    project: tally((p) => access(p).map((m) => m.slug)),
    role: tally((p) => access(p).map((m) => m.role)),
    twoFactor: tally((p) => [p.kind === "user" && p.twoFactor ? "on" : "off"]),
  };
}
