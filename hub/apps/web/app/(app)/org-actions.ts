"use server";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { ORG_COOKIE } from "@/lib/orgs";

/** Remembers the chosen organisation (empty: All) for this browser. */
export async function setOrg(slug: string) {
  (await cookies()).set(ORG_COOKIE, slug, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
    httpOnly: true,
  });
  revalidatePath("/", "layout");
}
