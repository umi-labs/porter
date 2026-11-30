import { randomUUID } from "node:crypto";
import {
  account,
  auditLog,
  type connect,
  ensureStaffOrg,
  getDb,
  invitation,
  member,
  organization as org,
  projectInvitation,
  projectMember,
  schema,
  staffOrgSlug,
  user,
} from "@porter-hub/db";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import {
  admin,
  bearer,
  deviceAuthorization,
  genericOAuth,
  magicLink,
  organization,
  twoFactor,
} from "better-auth/plugins";
import type { BetterAuthPlugin } from "better-auth/types";
import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { createElement } from "react";
import { html, NewEmailEmail, ResetPasswordEmail, SignInEmail, VerifyEmail } from "@/emails/templates";
import { type Mail, smtpMailer } from "./mail";

export type { Mail };

type Db = ReturnType<typeof connect>["db"];
type GoogleOverrides = { clientId?: string; clientSecret?: string; verifyIdToken?: () => Promise<boolean> };

/** The CLI's device-authorization client id. */
export const CLI_CLIENT_ID = "porter-cli";

/** True only for exactly `local@<domain>` (case-insensitive): no lookalikes, no subdomains. */
export function isStaffEmail(email: string, domain: string) {
  const at = email.indexOf("@");
  return (
    !!domain &&
    at > 0 &&
    at === email.lastIndexOf("@") &&
    email.slice(at + 1).toLowerCase() === domain.toLowerCase()
  );
}

/** Whether the account with this email has a password (a credential sign-in method). */
async function hasCredential(db: Db, email: string) {
  const [a] = await db
    .select({ id: account.id })
    .from(account)
    .innerJoin(user, eq(user.id, account.userId))
    .where(and(lower(user.email, email), eq(account.providerId, "credential")))
    .limit(1);
  return !!a;
}

const lower = (
  col: typeof projectInvitation.email | typeof invitation.email | typeof user.email,
  v: string,
) => sql`lower(${col}) = ${v.toLowerCase()}`;

const pendingProjectInvite = (email: string) =>
  and(
    lower(projectInvitation.email, email),
    isNull(projectInvitation.acceptedAt),
    gt(projectInvitation.expiresAt, new Date()),
  );

/** Magic links go only to invited emails and existing client users. */
async function mayGetMagicLink(db: Db, email: string) {
  const [invited, client] = await Promise.all([
    db
      .select({ id: projectInvitation.id })
      .from(projectInvitation)
      .where(pendingProjectInvite(email))
      .limit(1),
    db
      .select({ id: user.id })
      .from(user)
      .innerJoin(projectMember, eq(projectMember.userId, user.id))
      .where(and(lower(user.email, email), eq(projectMember.role, "client")))
      .limit(1),
  ]);
  // Two-factor guards password sign-in only; a magic link would skip the code, so those accounts get none.
  const [twoFactorOn] = await db
    .select({ id: user.id })
    .from(user)
    .where(and(lower(user.email, email), eq(user.twoFactorEnabled, true)))
    .limit(1);
  return !twoFactorOn && invited.length + client.length > 0;
}

// The one staff org (org membership there = staff); shared with the worker's invite-staff script.
export { ensureStaffOrg, staffOrgSlug };

type GithubEmail = { email: string; verified: boolean; primary: boolean };

/**
 * GitHub sign-in's user: the account's verified staff-domain email (its primary one first), not the
 * public profile email, which is often personal. No verified staff email: refused.
 */
export async function githubStaffUser(accessToken: string, domain: string, fetchImpl: typeof fetch = fetch) {
  const get = async (path: string) => {
    const r = await fetchImpl(`https://api.github.com${path}`, {
      headers: {
        authorization: `Bearer ${accessToken}`,
        "user-agent": "porter-hub",
        accept: "application/vnd.github+json",
      },
    });
    return r.ok ? r.json() : null;
  };
  const [profile, emails] = await Promise.all([get("/user"), get("/user/emails")]);
  if (!profile) return null;
  const staff = ((emails ?? []) as GithubEmail[])
    .filter((e) => e.verified && isStaffEmail(e.email, domain))
    .sort((a, b) => Number(b.primary) - Number(a.primary))[0];
  if (!staff)
    throw new APIError("FORBIDDEN", {
      message: "GitHub sign-in needs a verified Umi email on your GitHub account",
    });
  // No user.id: Better Auth takes the account id from the profile (accountSubject).
  return {
    user: {
      name: profile.name || profile.login || "",
      email: staff.email,
      image: profile.avatar_url,
      emailVerified: true,
    },
    data: profile,
  };
}

/** Providers whose verified staff-domain users become staff: Google and Foundry hub. */
const STAFF_PROVIDERS = ["google", "foundry"];

/** Adds a verified staff-domain user who signed in with Google or Foundry hub to the staff org, once. */
async function provisionGoogleStaff(db: Db, userId: string, domain: string) {
  const [u] = await db.select().from(user).where(eq(user.id, userId));
  if (!u?.emailVerified || !isStaffEmail(u.email, domain)) return;
  const [google] = await db
    .select({ id: account.id })
    .from(account)
    .where(and(eq(account.userId, userId), inArray(account.providerId, STAFF_PROVIDERS)))
    .limit(1);
  if (!google) return;
  const orgId = await ensureStaffOrg(db);
  // The unique (org, user) index makes this safe against two simultaneous first sign-ins.
  await db
    .insert(member)
    .values({ id: randomUUID(), organizationId: orgId, userId, role: "member", createdAt: new Date() })
    .onConflictDoNothing({ target: [member.organizationId, member.userId] });
}

/** Status of a staff invitation whose id was used to sign up (Better Auth itself only knows pending/accepted/...). */
const SIGNED_UP = "signed-up";

/**
 * The password route for staff: once its email is verified, the account that signed up with a staff-org invitation
 * (invite-staff) becomes a staff-org member on sign-in, as Better Auth's accept-invitation would. Only that invitation
 * counts: a merely pending invitation for the same email is not accepted this way.
 */
async function acceptStaffInvite(db: Db, userId: string) {
  const [u] = await db.select().from(user).where(eq(user.id, userId));
  if (!u?.emailVerified) return;
  await db.transaction(async (tx) => {
    const accepted = await tx
      .update(invitation)
      .set({ status: "accepted" })
      .where(
        and(
          inArray(
            invitation.organizationId,
            tx.select({ id: org.id }).from(org).where(eq(org.slug, staffOrgSlug())),
          ),
          lower(invitation.email, u.email),
          eq(invitation.status, SIGNED_UP),
          gt(invitation.expiresAt, new Date()),
        ),
      )
      .returning();
    if (!accepted.length) return;
    await tx
      .insert(member)
      .values({
        id: randomUUID(),
        organizationId: accepted[0].organizationId,
        userId,
        role: accepted[0].role ?? "member",
        createdAt: new Date(),
      })
      .onConflictDoNothing({ target: [member.organizationId, member.userId] });
  });
}

/** Staff-org member, or an owner/developer on some project. */
async function canApproveDevice(db: Db, userId: string) {
  const [staff, dev] = await Promise.all([
    db
      .select({ id: member.id })
      .from(member)
      .innerJoin(org, eq(org.id, member.organizationId))
      .where(and(eq(member.userId, userId), eq(org.slug, staffOrgSlug())))
      .limit(1),
    db
      .select({ id: projectMember.userId })
      .from(projectMember)
      .where(and(eq(projectMember.userId, userId), inArray(projectMember.role, ["owner", "developer"])))
      .limit(1),
  ]);
  return staff.length + dev.length > 0;
}

/** Turns a verified user's pending project invitations into project roles. */
async function acceptProjectInvites(db: Db, userId: string) {
  const [u] = await db.select().from(user).where(eq(user.id, userId));
  if (!u?.emailVerified) return;
  await db.transaction(async (tx) => {
    const accepted = await tx
      .update(projectInvitation)
      .set({ acceptedAt: new Date() })
      .where(pendingProjectInvite(u.email))
      .returning();
    if (accepted.length === 0) return;
    const added = await tx
      .insert(projectMember)
      .values(accepted.map((i) => ({ projectId: i.projectId, userId: u.id, role: i.role })))
      .onConflictDoNothing()
      .returning({ projectId: projectMember.projectId });
    const inserted = new Set(added.map((a) => a.projectId));
    await tx.insert(auditLog).values(
      accepted.map((i) => ({
        projectId: i.projectId,
        actorId: u.id,
        action: "invitation.accept",
        targetType: "invitation",
        targetId: i.id,
        // alreadyMember: the user already had a role, which was kept.
        detail: { role: i.role, alreadyMember: !inserted.has(i.projectId) },
      })),
    );
  });
}

export function createAuth(
  deps: { db?: Db; sendMail?: (m: Mail) => Promise<void>; google?: GoogleOverrides } = {},
) {
  const env = process.env;
  if (env.NODE_ENV === "production") {
    for (const k of ["BETTER_AUTH_SECRET", "BETTER_AUTH_URL"]) {
      if (!env[k]) throw new Error(`${k} must be set in production`);
    }
    if ((env.BETTER_AUTH_SECRET ?? "").length < 32) {
      throw new Error("BETTER_AUTH_SECRET must be at least 32 characters in production");
    }
  }
  const db = deps.db ?? getDb();
  const sendMail = deps.sendMail ?? smtpMailer();
  const domain = (env.STAFF_EMAIL_DOMAIN ?? "").toLowerCase();

  const google = { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, ...deps.google };
  if (google.clientId && !domain) throw new Error("STAFF_EMAIL_DOMAIN must be set when Google sign-in is on");
  // Sign in with Foundry hub (OpenID Connect), for staff only; on when all three are set.
  const foundry = {
    issuer: (env.FOUNDRY_OIDC_ISSUER ?? "").replace(/\/$/, ""),
    clientId: env.FOUNDRY_OIDC_CLIENT_ID ?? "",
    clientSecret: env.FOUNDRY_OIDC_CLIENT_SECRET ?? "",
  };
  const foundryOn = !!(foundry.issuer && foundry.clientId && foundry.clientSecret);
  if (foundryOn && !domain) throw new Error("STAFF_EMAIL_DOMAIN must be set when Foundry sign-in is on");
  // Sign in with GitHub, for existing staff accounts only (it never creates one: a verified email on
  // GitHub can outlive the job). On when both are set.
  const github = { clientId: env.GITHUB_CLIENT_ID ?? "", clientSecret: env.GITHUB_CLIENT_SECRET ?? "" };
  const githubOn = !!(github.clientId && github.clientSecret);
  if (githubOn && !domain) throw new Error("STAFF_EMAIL_DOMAIN must be set when GitHub sign-in is on");

  const staffDeviceApproval = {
    id: "porter-staff-device-approval",
    hooks: {
      before: [
        {
          matcher: (ctx) => ctx.path === "/device/approve",
          handler: createAuthMiddleware(async (ctx) => {
            // Through auth.api so a bearer token counts too (sibling hooks see the raw request).
            const s = await auth.api.getSession({ headers: ctx.headers ?? new Headers() });
            // Fails closed: no session, or not staff/developer, is refused before the handler runs.
            if (!s || !(await canApproveDevice(db, s.user.id))) {
              throw new APIError("FORBIDDEN", {
                message: "Only staff and developers can approve CLI sign-ins",
              });
            }
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;

  // Staff stay staff: their email can only move to another staff-domain address. A plugin hook (like the one
  // above) so the session lookup sees bearer tokens too.
  const staffEmailStaysStaff = {
    id: "porter-staff-email-stays-staff",
    hooks: {
      before: [
        {
          matcher: (ctx) => ctx.path === "/change-email",
          handler: createAuthMiddleware(async (ctx) => {
            const s = await auth.api.getSession({ headers: ctx.headers ?? new Headers() });
            const to = String(ctx.body?.newEmail ?? "");
            if (s && isStaffEmail(s.user.email, domain) && !isStaffEmail(to, domain)) {
              throw new APIError("FORBIDDEN", { message: `Staff email must stay on @${domain}` });
            }
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;

  const auth = betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    database: drizzleAdapter(db, { provider: "pg", schema }),
    advanced: { useSecureCookies: env.NODE_ENV === "production" },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      requireEmailVerification: true,
      // Only ever reached for accounts that already have a password (see the /request-password-reset hook).
      sendResetPassword: async ({ user: u, url }) => {
        const page = await html(createElement(ResetPasswordEmail, { url }));
        sendMail({
          to: u.email,
          subject: "Reset your Porter password",
          text: `Choose a new password: ${url}\n\nThe link expires in 1 hour. If you didn't ask for this, ignore it.`,
          html: page,
        }).catch((e) => console.error("password reset mail failed:", e));
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendVerificationEmail: async ({ user: u, url }) => {
        // An email change mails the *new* address through here too; the stored email is still the old one.
        const [stored] = await db.select({ email: user.email }).from(user).where(eq(user.id, u.id));
        const change = !!stored && stored.email.toLowerCase() !== u.email.toLowerCase();
        await sendMail({
          to: u.email,
          html: await html(createElement(change ? NewEmailEmail : VerifyEmail, { url })),
          subject: change ? "Confirm your new Porter email" : "Verify your Porter email",
          text: change
            ? `Confirm this is your new Porter email: ${url}\n\nYour email changes once you open the link.`
            : `Verify your email: ${url}`,
        });
      },
    },
    user: {
      // Verified users confirm from the new address (the mail above); nothing changes until they open it.
      changeEmail: { enabled: true },
    },
    socialProviders: {
      ...(google.clientId
        ? {
            google: {
              ...google,
              clientId: google.clientId,
              clientSecret: google.clientSecret ?? "",
              // Google enforces the Workspace domain (hd claim); we check the email itself too.
              // Keep `domain` lowercased: Google emits hd in lowercase and the comparison is exact.
              hd: domain,
              mapProfileToUser: (p) => {
                if (p.email_verified !== true || !isStaffEmail(p.email, domain)) {
                  throw new APIError("FORBIDDEN", { message: "Google sign-in is for staff accounts only" });
                }
                return {};
              },
            },
          }
        : {}),
      ...(githubOn
        ? {
            github: {
              ...github,
              disableSignUp: true,
              getUserInfo: (token) => githubStaffUser(token.accessToken ?? "", domain),
            },
          }
        : {}),
    },
    hooks: {
      // Password sign-up is for staff: it needs the id of a pending staff-org invitation for exactly this email.
      // The id is the secret (invite-staff prints it); knowing an invited address is not enough.
      before: createAuthMiddleware(async (ctx) => {
        // Better Auth's reset would *create* a password for an account without one, so only accounts that
        // already have a password get a reset. Same response either way (no account enumeration).
        if (ctx.path === "/request-password-reset") {
          if (!(await hasCredential(db, String(ctx.body?.email ?? ""))))
            return ctx.json({
              status: true,
              message: "If this email exists in our system, check your email for the reset link",
            });
          return;
        }
        if (ctx.path !== "/sign-up/email") return;
        const email = String(ctx.body?.email ?? "");
        const id = String(ctx.body?.invitationId ?? "");
        const [inv] = id
          ? await db
              .select({ id: invitation.id })
              .from(invitation)
              .innerJoin(org, eq(org.id, invitation.organizationId))
              .where(
                and(
                  eq(invitation.id, id),
                  eq(org.slug, staffOrgSlug()),
                  lower(invitation.email, email),
                  eq(invitation.status, "pending"),
                  gt(invitation.expiresAt, new Date()),
                ),
              )
              .limit(1)
          : [];
        if (!inv) throw new APIError("FORBIDDEN", { message: "Sign-up is by staff invitation only" });
      }),
      // Account changes people make themselves go in the audit log (no project).
      after: createAuthMiddleware(async (ctx) => {
        const action = {
          "/update-user": "user.name",
          "/change-password": "user.password",
          "/change-email": "user.email",
          "/unlink-account": "account.unlink",
        }[ctx.path];
        if (!action || ctx.context.returned instanceof Error) return;
        if (action === "user.name" && ctx.body?.name === undefined) return;
        const id = ctx.context.session?.user.id;
        if (!id) return;
        const detail =
          action === "user.email"
            ? { to: String(ctx.body?.newEmail ?? "").toLowerCase() }
            : action === "account.unlink"
              ? { accountId: String(ctx.body?.accountId ?? "") }
              : {};
        await db
          .insert(auditLog)
          .values({ projectId: null, actorId: id, action, targetType: "user", targetId: id, detail });
      }),
    },
    databaseHooks: {
      account: {
        create: {
          // A sign-in method added while signed in is a link (sign-ups and first sign-ins have no session).
          after: async (acc, ctx) => {
            const by = ctx?.context.session?.user.id;
            if (!by || by !== acc.userId) return;
            await db.insert(auditLog).values({
              projectId: null,
              actorId: by,
              action: "account.link",
              targetType: "user",
              targetId: by,
              detail: { provider: acc.providerId },
            });
          },
        },
      },
      user: {
        create: {
          // A magic link only ever creates a user who still has a pending project invitation.
          before: async (u, ctx) => {
            if (ctx?.path !== "/magic-link/verify") return;
            const [inv] = await db
              .select({ id: projectInvitation.id })
              .from(projectInvitation)
              .where(pendingProjectInvite(u.email))
              .limit(1);
            if (!inv) return false;
          },
          // A password sign-up binds its invitation to the account it created; only that one is accepted at sign-in.
          after: async (u, ctx) => {
            if (ctx?.path !== "/sign-up/email") return;
            await db
              .update(invitation)
              .set({ status: SIGNED_UP })
              .where(
                and(
                  eq(invitation.id, String(ctx.body?.invitationId ?? "")),
                  lower(invitation.email, u.email),
                  eq(invitation.status, "pending"),
                ),
              );
          },
        },
      },
      session: {
        create: {
          after: async (s) => {
            await provisionGoogleStaff(db, s.userId, domain);
            await acceptStaffInvite(db, s.userId);
            await acceptProjectInvites(db, s.userId);
          },
        },
      },
    },
    plugins: [
      // One staff org, created server-side (ensureStaffOrg); nobody creates orgs over HTTP.
      organization({ allowUserToCreateOrganization: false, requireEmailVerificationOnInvitation: true }),
      magicLink({
        sendMagicLink: async ({ email, url }) => {
          // Same response whether or not anyone is invited (no account enumeration); the mail is not
          // awaited so the response time does not tell either. The HTML is rendered first, for everyone, so
          // that doesn't tell either.
          const page = await html(createElement(SignInEmail, { url }));
          if (!(await mayGetMagicLink(db, email))) return;
          sendMail({
            to: email,
            subject: "Sign in to Porter",
            text: `Sign in: ${url}\n\nThe link expires in 5 minutes.`,
            html: page,
          }).catch((e) => console.error("magic link mail failed:", e));
        },
      }),
      deviceAuthorization({ validateClient: (id) => id === CLI_CLIENT_ID, verificationUri: "/device" }),
      bearer(),
      // Only for its ban enforcement (a banned user gets no new session by any route). Its /admin/* endpoints
      // stay inert: nobody has user.role "admin"; staff manage accounts through lib/accounts.ts.
      admin(),
      // Optional authenticator-app codes (and backup codes) for password sign-in.
      twoFactor({ issuer: "Porter" }),
      staffDeviceApproval,
      staffEmailStaysStaff,
      ...(foundryOn
        ? [
            genericOAuth({
              config: [
                {
                  providerId: "foundry",
                  discoveryUrl: `${foundry.issuer}/.well-known/openid-configuration`,
                  clientId: foundry.clientId,
                  clientSecret: foundry.clientSecret,
                  scopes: ["openid", "email", "profile"],
                  pkce: true,
                  mapProfileToUser: (p) => {
                    if (p.emailVerified !== true || !p.email || !isStaffEmail(p.email, domain)) {
                      throw new APIError("FORBIDDEN", {
                        message: "Foundry sign-in is for staff accounts only",
                      });
                    }
                    return {};
                  },
                },
              ],
            }),
          ]
        : []),
    ],
  });
  return auth;
}

let instance: ReturnType<typeof createAuth> | undefined;
/** The app's auth, built from env on first use. */
export const getAuth = () => {
  instance ??= createAuth();
  return instance;
};
