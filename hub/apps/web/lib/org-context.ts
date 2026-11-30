import { cookies } from "next/headers";
import { ORG_COOKIE, orgsOf, pickOrg } from "./orgs";

/**
 * The organisations the viewer can switch between (from the projects they can see) and the one they picked
 * (null: All). Staff see every live project's org, since they manage all of them from People.
 */
export async function orgContext(projects: { slug: string; foundryRef: string | null }[]) {
  const orgs = orgsOf(projects);
  const org = pickOrg((await cookies()).get(ORG_COOKIE)?.value, orgs);
  return { orgs, org, only: org ? org.projects : undefined };
}
