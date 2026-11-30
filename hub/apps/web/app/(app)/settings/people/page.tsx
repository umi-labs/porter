import { getDb } from "@porter-hub/db";
import { notFound } from "next/navigation";
import { AppFrame } from "@/components/porter/app-frame";
import type { FilterField } from "@/components/porter/filter-bar";
import { PageTitle } from "@/components/porter/frame";
import { orgContext } from "@/lib/org-context";
import { touches } from "@/lib/orgs";
import { listPeople } from "@/lib/people";
import { filterPeople, peopleCounts, peopleFilter } from "@/lib/people-filter";
import { isStaff, listAllProjects } from "@/lib/projects";
import { requireUser } from "@/lib/session";
import { PeopleTable } from "./people-table";

export const dynamic = "force-dynamic";

export default async function People({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const db = getDb();
  if (!(await isStaff(db, user))) notFound();
  const [everyone, all] = await Promise.all([listPeople(db, user), listAllProjects(db)]);
  const { only } = await orgContext(all);
  const scope = only ? new Set(only) : null;
  const inOrg = scope ? everyone.filter((p) => touches(p, scope)) : everyone;
  const projects = scope ? all.filter((p) => scope.has(p.slug)) : all;
  const people = filterPeople(inOrg, peopleFilter(await searchParams));
  const n = peopleCounts(inOrg);
  const opt = (m: Map<string, number>, value: string, label: string) => ({
    value,
    label,
    count: m.get(value) ?? 0,
  });
  const filters: FilterField[] = [
    {
      key: "type",
      label: "Type",
      type: "enum",
      options: [
        opt(n.type, "staff", "Staff"),
        opt(n.type, "client", "Client"),
        opt(n.type, "invited", "Invited"),
        opt(n.type, "deactivated", "Deactivated"),
      ],
    },
    {
      key: "project",
      label: "Project",
      type: "enum",
      options: projects.map((p) => opt(n.project, p.slug, p.name)),
    },
    {
      key: "role",
      label: "Role",
      type: "enum",
      options: ["owner", "developer", "viewer", "client"].map((r) => opt(n.role, r, r)),
    },
    {
      key: "twoFactor",
      label: "2FA",
      type: "enum",
      options: [opt(n.twoFactor, "on", "On"), opt(n.twoFactor, "off", "Off")],
    },
    { key: "q", label: "Name or email", type: "text", placeholder: "name or email…" },
  ];
  return (
    <AppFrame user={user} here="people">
      <PageTitle
        title="People"
        sub="Everyone with access to the hub. Invite someone once and give them several projects."
      />
      <PeopleTable
        people={people}
        projects={projects}
        me={user.id}
        staffDomain={(process.env.STAFF_EMAIL_DOMAIN ?? "").toLowerCase()}
        filters={filters}
        total={inOrg.length}
      />
    </AppFrame>
  );
}
