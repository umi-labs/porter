import { getDb } from "@porter-hub/db";
import { notFound } from "next/navigation";
import { AppFrame } from "@/components/porter/app-frame";
import { PageTitle } from "@/components/porter/frame";
import { listPeople } from "@/lib/people";
import { isStaff, listAllProjects } from "@/lib/projects";
import { requireUser } from "@/lib/session";
import { PeopleTable } from "./people-table";

export const dynamic = "force-dynamic";

export default async function People() {
  const user = await requireUser();
  const db = getDb();
  if (!(await isStaff(db, user))) notFound();
  const [people, projects] = await Promise.all([listPeople(db, user), listAllProjects(db)]);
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
