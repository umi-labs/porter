import { account, type connect, user } from "@porter-hub/db";
import { eq } from "drizzle-orm";
import { isStaffEmail } from "./auth";

type Db = ReturnType<typeof connect>["db"];

const LABELS: Record<string, string> = {
  credential: "Email and password",
  google: "Google",
  foundry: "Foundry hub",
  github: "GitHub",
};

/** `linkable`: not linked yet, and this person could link it now (the providers only accept staff emails). */
export type SignInWay = {
  id: string;
  label: string;
  linkedAt: Date | null;
  linkable: boolean;
  /** The linked account *row* id, which Better Auth's unlinkAccount({ accountId }) expects; null when not linked. */
  accountId: string | null;
};

/**
 * How a user can sign in: every account row they have, plus each sign-in provider this hub has
 * switched on that they haven't linked yet (linkedAt null). Signing in with one of those using the
 * same staff email links it.
 */
export async function signInWays(
  db: Db,
  userId: string,
  env: Record<string, string | undefined> = process.env,
): Promise<SignInWay[]> {
  const rows = await db
    .select({ id: account.providerId, linkedAt: account.createdAt, accountId: account.id })
    .from(account)
    .where(eq(account.userId, userId))
    .orderBy(account.createdAt);
  const on = [
    env.GOOGLE_CLIENT_ID && "google",
    env.FOUNDRY_OIDC_ISSUER && env.FOUNDRY_OIDC_CLIENT_ID && env.FOUNDRY_OIDC_CLIENT_SECRET && "foundry",
    env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET && "github",
  ].filter((p): p is string => !!p);
  const linked = new Set(rows.map((r) => r.id));
  const [u] = await db.select({ email: user.email }).from(user).where(eq(user.id, userId));
  const staff = !!u && isStaffEmail(u.email, env.STAFF_EMAIL_DOMAIN ?? "");
  return [
    ...rows.map((r) => ({ ...r, label: LABELS[r.id] ?? r.id, linkable: false })),
    ...on
      .filter((p) => !linked.has(p))
      .map((id) => ({ id, label: LABELS[id], linkedAt: null, linkable: staff, accountId: null })),
  ];
}
