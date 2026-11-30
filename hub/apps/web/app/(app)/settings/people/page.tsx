import { getDb } from "@porter-hub/db";
import { notFound } from "next/navigation";
import { AppFrame } from "@/components/porter/app-frame";
import { PageTitle } from "@/components/porter/frame";
import { orgContext } from "@/lib/org-context";
import { touches } from "@/lib/orgs";
import { listPeople } from "@/lib/people";
import { isStaff, listAllProjects } from "@/lib/projects";
import { requireUser } from "@/lib/session";
import { PeopleTable } from "./people-table";

export const dynamic = "force-dynamic";

export default async function People() {
  const user = await requireUser();
  const db = getDb();
  if (!(await isStaff(db, user))) notFound();
  const [everyone, all] = await Promise.all([listPeople(db, user), listAllProjects(db)]);
  const { only } = await orgContext(all);
  const scope = only ? new Set(only) : null;
  const people = scope ? everyone.filter((p) => touches(p, scope)) : everyone;
  const projects = scope ? all.filter((p) => scope.has(p.slug)) : all;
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
      />
    </AppFrame>
  );
}
