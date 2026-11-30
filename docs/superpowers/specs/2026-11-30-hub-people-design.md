# Hub People, account actions, cross-project overview, and self-service account

Porter hub (`hub/apps/web`, Next.js App Router, Drizzle/Postgres, Better Auth 1.7.21). Three parts, built in
this order: **A** People page + invite resend, **B** account actions, **C** cross-project overview,
**D** self-service account page.

## Why
People are managed per project (each project's Settings → Members, owners only). Someone on several projects is
invited once per project, a lost invite email can't be resent, accounts can't be switched off from the hub, and
someone on several projects has no single place to see what's happening across them.

## Goals
- One staff-only place (`/settings/people`) to see everyone, invite once to several projects, change access,
  resend invites, and reset/deactivate/delete accounts.
- `/` becomes an overview for everyone: what needs attention across *their* projects, then recent activity,
  then the project list.
- `/account` lets anyone link/unlink GitHub or Foundry while signed in, and change their name, email and password.

## Non-goals
- No change to how invitations are stored or accepted: a multi-project invite is one `project_invitation` row
  per project; acceptance on first verified sign-in is unchanged.
- No person-level invitation table.
- Project Settings → Members stays (owner shortcut); it only gains a Resend button.
- No notifications/email digests for the overview.

## Anti-goals
- Clients must never see more on the overview than they can see today (no runs, no issue details, no raw data).
- No second definition of "staff" (no Better Auth `user.role = admin` kept in sync with the staff org).

## Constraints (from the code)
- Staff = member of the staff org (`isStaff`). Staff membership grants nothing on projects by itself.
- Roles per project: owner / developer / viewer / client (`lib/permissions.ts`). Clients: `view`, `upload`
  only; runs are shown only with `view_raw`.
- Mail: `lib/mail.ts` (`smtpMailer`, `SendMail`); `createInvitation(db, actor, slug, input, send)` already
  emails the invitee after commit, fire-and-forget, skipped without `SMTP_HOST`.
- Activity already recorded in `audit_log` (`project_id`, `actor_id`, `action`, `detail`, `created_at`,
  indexed on `(project_id, created_at)`): `version.commit`, `run.create`, `run.cancel`, `upload.ready`,
  `upload.failed`, `member.*`, `invitation.*`, `share.*`, `secret.*`, `project.create`, …
- `run` has `state`, `created_at`, `finished_at`. Project status pill: `projectHeadline(latest.summary)` in
  `lib/headline.ts` (states incl. `errors`, `interrupted`).
- UI kit in `components/ui`: table, badge, avatar, dropdown-menu, sheet (no dialog), checkbox, native-select,
  input, empty, item. Staff-only sidebar items use the existing `staff` flag in `components/porter/app-sidebar.tsx`.
- Better Auth schema is generated: `pnpm auth:generate` (config `packages/db/auth.ts`) → `auth-schema.ts`, then a
  Drizzle migration in `packages/db/migrations`.

## Approaches

### People / permissions
1. **Staff-only hub page over existing tables (picked).** New queries + screens; staff may grant access to any
   project here (wider than owner-only, accepted: staff run the hub).
2. Owner-scoped hub page (each owner sees only projects they own). Rejected: more filtering, partial lists.
3. New person-level invitation table. Rejected: schema change and new acceptance path for no user gain.

### Account actions
1. **Better Auth admin plugin for enforcement, Porter's staff check for permission (picked, my call).** Plugin adds
   `user.banned/banReason/banExpires/role` and `session.impersonatedBy`, and refuses sign-in for banned users.
   Porter's own staff-gated server actions set/clear `banned` and delete sessions. Plugin's `/admin/*` endpoints
   stay inert (nobody has `role = admin`).
2. Full admin plugin incl. its endpoints. Rejected: needs `user.role = admin` synced with staff-org membership.
3. Hand-rolled `deactivated_at` + own sign-in check. Rejected: more security-sensitive code for no gain.

### Overview (user picked)
**Attention section first, short recent-activity feed below**, then the existing project list. Alternatives
considered: attention-only (less context), feed-only (noisy, problems get buried).

## Design

### A. People page + resend
- **Route** `app/(app)/settings/people/page.tsx`; non-staff → `notFound()`. Sidebar: "Settings" → People link,
  staff only. (`/settings` redirects to `/settings/people`.)
- **Layout** (reference screenshot from the user): title "People" + one-line description; filter input
  (client-side over name/email); "Invite person" button. Table columns: Name (avatar initials), Email,
  Memberships (badge per project `Project · role`), row ⋯ menu.
  - Member row menu: Add to project…, Change role in <project> (one per membership), Remove from <project>,
    then (part B, destructive styling) Reset password, Deactivate / Reactivate, Delete.
  - Pending invitations: rows with an "Invited" badge; chips show invited projects + role; menu: Resend, Revoke.
  - **Every `user` row is listed** (builder check): staff get a "Staff" badge; anyone with no memberships shows
    "No projects", so ex-clients and ex-staff can still be deactivated or deleted. Service-key bots
    (`@service.porter.invalid`) are excluded.
- **Invite person** (Sheet): email, then every non-archived project with a checkbox + role select (default
  `client`). Creates one invitation per ticked project, skipping projects where the email is already a member
  or already invited; sends **one** email listing every project + role. If the email already belongs to an
  account, it adds memberships directly (`addMember`) instead of inviting, and sends no invite mail.
  `createInvitation` throws 409 on an existing member / unexpired pending invite, so the batch pre-checks (or
  catches 409) per project; "already invited" means an unexpired, unaccepted row (same rule as `createInvitation`).
  "Add to project…" opens the same Sheet with the email fixed.
- **Resend** (People + project Settings): per project, refreshes only the **newest** unaccepted invitation for that
  email (`expires_at` = now + 7 days) and deletes older unaccepted rows for the same project+email, so no
  duplicates come back. People: all their projects; project Settings: that one. One email. Audited
  `invitation.resend`.
- **Service** `lib/people.ts`: `listPeople(db, actor)`, `invitePerson(db, actor, email, [{slug, role}], send)`,
  `resendInvitations(db, actor, email, slug?, send)`. Each starts with a staff check (403 → page 404). Reuses
  `createInvitation(…, send = null)` / `addMember` / `setRole` / `removeMember` so the batch sends one mail.
  Those helpers call `access(…, "manage_members")`, which a staff actor without a project role fails, so the
  People service needs a staff bypass: builder's call on how (e.g. a `staffOverride` parameter on `access`, or
  lower-level functions that skip `access` and are only called after the staff check).
- Server actions in `app/(app)/settings/people/actions.ts`, mirroring `p/[slug]/settings/actions.ts`.

### B. Account actions (People row menu, staff only)
- **Reset password**: shown only when the user has a credential (password) account. Better Auth's reset
  *creates* a credential account if none exists, and `sendResetPassword` opens the public
  `/request-password-reset` endpoint, so a `before` hook on `/request-password-reset` silently does nothing
  (same response) unless that email's user already has a `credential` account. No one gains a password this way. Uses Better Auth's built-in
  password reset: configure `emailAndPassword.sendResetPassword` to mail the link; add `/reset-password` page
  (token from query, new password ≥ 12 chars, same as sign-up). Staff action triggers the reset email for that
  user (`auth.api.requestPasswordReset`).
- **Deactivate**: `banned = true`, `banReason = "Deactivated by <staff email>"`, delete all their sessions.
  **Reactivate** clears it. Sign-in is refused by the admin plugin. Staff accounts: this is the real off switch.
- **Delete**: Sheet asking to type the email to confirm; deletes the `user` row (memberships, sessions, accounts
  cascade). Note shown for staff-domain emails: "They'll get a new account if they sign in with Google again;
  deactivate instead."
- Last owner (builder check, my call): allowed, because staff can fix ownership from People, but the confirm
  lists projects that would be left with no active owner.
- Guardrails: no action on yourself; every action audited (`user.deactivate`, `user.reactivate`, `user.delete`,
  `user.password_reset`) with `project_id = null`.
- Audit entries with no project: `audit()` in `lib/projects.ts` takes a project id string; widen it to accept
  `null` (column is nullable).
- Schema: add `admin()` to both `packages/db/auth.ts` and `apps/web/lib/auth.ts`, regenerate `auth-schema.ts`,
  add a Drizzle migration. Existing users get `banned = false`.
- Device-code / bearer (CLI) sessions are also deleted on deactivate, so the CLI is cut off too.

### C. Overview at `/`
- **Attention** (top; hidden when empty): across the viewer's projects.
  - Runs `queued`/`running` now, and runs that ended `failed` in the last 7 days: only on projects where the
    viewer has `view_raw`. Links to the run.
  - Projects whose latest version's `projectHeadline` is `errors` or `interrupted`: all roles (clients already
    see this pill on the list today). Links to the project.
- **Recent activity** (below; last 15 events, link "older" not needed): from `audit_log` for the viewer's
  projects, newest first, one line each: "<actor> <verb> <object> · <project> · <ago>".
  - Developer/viewer/owner see: `version.commit`, `run.create`, run finished/failed (from `run.finished_at`
    or an audit action, builder's call), `upload.ready`, `member.add`, `invitation.accept`.
  - Clients see only `version.commit` and `upload.ready` on their projects.
  - Secrets, shares, downloads never appear in the feed.
- **Projects** list as today, below. The empty state for no projects is unchanged.
- Service `lib/overview.ts`: `attention(db, actor)`, `recentActivity(db, actor, limit)`; role filtering in SQL by
  joining `project_member` for the viewer.

### D. Self-service account (`/account`)
Today `/account` lists sign-in ways read-only (`lib/account.ts` `signInWays`) and says "sign out and sign in with
it" to link. Change it to, all via Better Auth's own client APIs:
- In practice linking is **staff only**: GitHub (`githubStaffUser`) and Foundry (`mapProfileToUser`) refuse
  non-staff-domain emails, so clients see no Link buttons (only show providers they could link).
- **Link**: a "Link" button on each not-linked provider: GitHub via `authClient.linkSocial({ provider: "github" })`,
  Foundry via `authClient.oAuth2.link({ providerId: "foundry" })` (genericOAuth). Callback returns to `/account`.
  The provider's email must match the user's email (Better Auth default; do **not** set `allowDifferentEmails`),
  which keeps the existing staff rule (verified `@STAFF_EMAIL_DOMAIN` email). No `trustedProviders` needed:
  all three report `emailVerified: true`.
  Google linking: same button if Google is on (staff only in practice).
- **Unlink**: per linked provider, `authClient.unlinkAccount`; Better Auth refuses removing the last way in.
  Magic link isn't an account row and always remains for clients, so builder's call whether the last-row rule
  needs loosening (my call: keep Better Auth's default).
- **Name**: inline edit → `authClient.updateUser({ name })`.
- **Password**: shown only with a `credential` account: current + new (≥ 12) → `authClient.changePassword` with
  `revokeOtherSessions: true`. People without a password don't get "set a password" (non-goal; staff use
  Google/GitHub, clients magic links).
- **Email**: enable `user.changeEmail`. In 1.7.21 the mail to the **new** address goes through
  `emailVerification.sendVerificationEmail`; branch on `ctx.path`/the url so it reads "Confirm your new Porter
  email" instead of the sign-up wording; the change applies only after that link is clicked. My call: staff (`@STAFF_EMAIL_DOMAIN`)
  can only change to another `@STAFF_EMAIL_DOMAIN` address (enforced server-side in a `before` hook on
  `/change-email`), so nobody can leave staff by changing email. Pending project invitations stay keyed to the old
  email (memberships are by user id, so existing access is unaffected).
- All changes audited (`account.link`, `account.unlink`, `user.name`, `user.email`, `user.password`) with
  `project_id = null`.

## Left to the builder
Copy, empty states, row ordering (pending first, then name), how the staff bypass is shaped, exact verbs in the
feed, whether run-finished events come from `run` rows or a new audit action.

## Tests
- People: grouped per person; staff without projects listed; multi-project invite = N rows + 1 email; existing
  account → memberships, no invite mail; resend refreshes expiry + mails; non-staff refused.
- Account: deactivated user can't sign in and their sessions are gone; reactivate restores; delete cascades; no
  self-action; reset mails a link and the page sets a new password.
- Account: link returns to /account with the provider listed; mismatched email refused; unlink of last way
  refused; staff email change off-domain refused; password change needs current password.
- Overview: client sees no runs and only commit/upload events; developer sees runs; attention lists failed run and
  errored project; projects the viewer isn't on never appear.
