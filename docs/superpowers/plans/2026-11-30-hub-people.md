# Hub People, Account Actions, Overview and Account Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A staff-only `/settings/people` page (invite once to many projects, resend, change access, reset/deactivate/delete accounts), a cross-project overview at `/`, and a self-service `/account`.

**Architecture:** New service modules (`lib/people.ts`, `lib/overview.ts`) over the existing tables; staff act on any project through a staff flag on `Actor` honoured by `access()`. Better Auth's admin plugin only enforces bans; Porter's staff check gates every account action. Account self-service uses Better Auth's own client APIs plus audit hooks.

**Tech Stack:** Next.js App Router (server components + server actions), Drizzle/Postgres, Better Auth 1.7.21, vitest, shadcn-style `components/ui`.

**Spec:** `docs/superpowers/specs/2026-11-30-hub-people-design.md`

## Global Constraints

- All paths below are relative to `hub/`. Branch `hub-people`.
- Tests: `docker compose -f docker-compose.dev.yml up -d --wait db storage` then `npx vitest run <file>`. If port 55439 is taken, run a throwaway `postgres` on 55499 and prefix `TEST_ADMIN_URL=postgres://porter:porter@localhost:55499/postgres`.
- Typecheck: `pnpm typecheck 2>&1 | grep "error TS" | grep -v "\.next"` must print nothing (stale `.next-demo` errors are pre-existing).
- Lint/format: `npx biome check --write <files>`.
- Mail: only via `SendMail` from `apps/web/lib/mail.ts`; skipped when `SMTP_HOST` unset; never awaited in a request path that must not fail (`.catch(e => console.error("<kind> mail failed:", e))`).
- Invite expiry: `INVITE_DAYS = 7`. Password minimum 12 characters.
- Staff = staff-org member (`isStaff`). Non-staff hitting staff pages → `notFound()`; staff-only service calls throw `HttpError(403)`.
- Every staff/account action is written to `audit_log`; account-level ones with `project_id = null`.
- Clients never see runs, issue details, secrets, shares or downloads anywhere new.
- UI follows `~/.claude/CLAUDE.md` animation rules (entrances from `scale: 0.97` + `opacity: 0`, button `:active` scale 0.97, reduced motion respected); existing components already do most of this, reuse them.

## Review Focus

1. **Email case and whitespace** (`" Client@X.test "`): People invite, resend and account email change must lowercase/trim like `schemas.invite` does, or duplicates and missed matches appear. Test in Task 3.
2. **Staff acting on a project they aren't a member of**: every member/invite helper must work for a staff actor and still 404 for a non-staff non-member. Test in Task 1.
3. **Deactivated user with a live CLI bearer token**: deactivate must delete sessions so the CLI stops working at once. Test in Task 5.
4. **Client on the overview of a project with failed runs**: client sees the errored project in Attention but no runs and only commit/upload events. Test in Task 8.
5. **Password reset requested for a magic-link-only or Google-only user**: no mail, no credential account created. Test in Task 6.

---

### Task 1: Staff access path and nullable audit

**Files:**
- Modify: `apps/web/lib/projects.ts` (`Actor`, `audit`, `access`)
- Test: `apps/web/lib/people.test.ts` (new; shared fixture used by Tasks 1–3)

**Interfaces:**
- Produces: `type Actor = { id: string; staff?: true }`. `access()` — when no membership row and `actor.staff`, loads the project by slug and returns `{ project, role: "owner" }`. `audit(tx, actor, projectId: string | null, action, targetId, detail?)`.
- Produces: `staffActor(db: Db, actor: Actor): Promise<Actor & { staff: true }>` in `lib/projects.ts` — throws `HttpError(403, "Staff only")` unless `isStaff`.

- [ ] **Step 1: Write failing tests** in `people.test.ts` (fixture: fresh db as in `api.test.ts`; users `staff` (staff-org member, no project), `owner` (owner of `acme`), `outsider`; project `acme`):
  - `staff actor manages a project it is not a member of`: `await addMember(db, await staffActor(db, {id:"staff"}), "acme", {email:"outsider@x.test", role:"viewer"})` resolves; `listMembers` (same actor) contains `outsider@x.test`.
  - `non-staff cannot become a staff actor`: `staffActor(db, {id:"outsider"})` rejects with status 403.
  - `a plain actor without membership still gets 404`: `addMember(db, {id:"staff"}, "acme", …)` rejects with status 404.
- [ ] **Step 2: Run** `npx vitest run apps/web/lib/people.test.ts` — expect FAIL (`staffActor` not exported).
- [ ] **Step 3: Implement** the `Actor`, `access`, `audit`, `staffActor` changes above.
- [ ] **Step 4: Run** `npx vitest run apps/web/lib/people.test.ts apps/web/lib/api.test.ts` — expect PASS.
- [ ] **Step 5: Commit** `feat(hub): staff actor can manage any project`.

### Task 2: Multi-project invite mail and resend

**Files:**
- Modify: `apps/web/lib/projects.ts`
- Test: `apps/web/lib/people.test.ts`

**Interfaces:**
- Produces: `inviteMail(to: string, items: { project: string; role: Role }[], expiresAt: Date): Mail` — subject `You've been invited to <name> on Porter` for one item, `You've been invited to <n> projects on Porter` for more; body lists `- <project> (<role>)` lines, the `${BETTER_AUTH_URL}/sign-in` instruction and the expiry (current wording from `createInvitation`). `createInvitation` uses it.
- Produces: `resendInvitations(db: Db, actor: Actor, email: string, slug: string | null, send: SendMail | null): Promise<{ projects: number }>` — `slug` set: requires `manage_members` on it; `slug` null: requires `actor.staff`. Per project: newest unaccepted row for that email gets `expiresAt = now + INVITE_DAYS`, older unaccepted rows for the same project+email are deleted; audit `invitation.resend` per project; one mail via `inviteMail` after commit. 404 when nothing to resend.

- [ ] **Step 1: Failing tests:**
  - `resend refreshes the newest invite, drops older duplicates, and sends one mail`: insert two unaccepted rows for `late@x.test` on `acme` (one expired, one newer expired); `resendInvitations(db, staff, "late@x.test", null, capture)` → exactly one row remains for that project+email with `expiresAt > now + 6 days`; `sent.length === 1`; audit count `invitation.resend` = 1.
  - `resend with nothing pending is 404`.
  - `inviteMail lists every project`: `inviteMail("a@x.test", [{project:"Acme",role:"client"},{project:"Kirker",role:"viewer"}], d).text` contains `Acme (client)` and `Kirker (viewer)`; subject contains `2 projects`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `people.test.ts api.test.ts` — PASS.
- [ ] **Step 5: Commit** `feat(hub): resend invitations, multi-project invite mail`.

### Task 3: People service

**Files:**
- Create: `apps/web/lib/people.ts`
- Test: `apps/web/lib/people.test.ts`

**Interfaces:**
- Consumes: `staffActor`, `addMember`, `createInvitation(…, send = null)`, `inviteMail`, `schemas.invite` email rule.
- Produces:
  - `type Person = { kind: "user"; id: string; name: string; email: string; staff: boolean; banned: boolean; hasPassword: boolean; memberships: { slug: string; project: string; role: Role }[] } | { kind: "invite"; email: string; invites: { id: string; slug: string; project: string; role: Role; expiresAt: Date }[] }`
  - `listPeople(db: Db, actor: Actor): Promise<Person[]>` — every `user` except `%@service.porter.invalid`, plus emails with unaccepted invites (expired included, newest per project) and no account; invites first, then by name. (`banned` reads the column added in Task 5; until then return `false`.)
  - `invitePerson(db: Db, actor: Actor, rawEmail: string, items: { slug: string; role: Role }[], send: SendMail | null): Promise<{ invited: string[]; added: string[]; skipped: string[] }>` — email normalised with the `schemas.invite` email rule; existing account → `addMember` (409 → skipped); else `createInvitation(…, null)` (409 → skipped); one `inviteMail` for the invited ones.

- [ ] **Step 1: Failing tests:**
  - `lists people with memberships, staff without projects, and invite-only emails` (asserts `staff` row has `staff: true, memberships: []`; invite-only email has `kind: "invite"`).
  - `invite to two projects makes two rows and one email; repeat skips both` (second call: `skipped.length === 2`, no new mail).
  - `invite of an existing account adds memberships, no invite mail`.
  - `email is trimmed and lowercased`: `invitePerson(…, " New@X.test ", …)` → row email `new@x.test`.
  - `non-staff is refused`: rejects 403.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(hub): people service`.

### Task 4: People page UI, sidebar link, project-settings Resend

**Files:**
- Create: `apps/web/app/(app)/settings/page.tsx` (`redirect("/settings/people")`), `apps/web/app/(app)/settings/people/page.tsx`, `apps/web/app/(app)/settings/people/actions.ts`, `apps/web/app/(app)/settings/people/people-table.tsx` (client: filter + row menus), `apps/web/app/(app)/settings/people/invite-sheet.tsx` (client)
- Modify: `apps/web/components/porter/app-sidebar.tsx` (staff-only "People" item → `/settings/people`), `apps/web/app/(app)/p/[slug]/settings/page.tsx` + `actions.ts` (Resend per invitation → `resendInvitations(db, u, email, slug, smtp)`)

**Interfaces:**
- Consumes: `listPeople`, `invitePerson`, `resendInvitations`, `setRole`, `removeMember`, `revokeInvitation`, `staffActor`.
- Produces server actions: `invite(f: FormData)` (fields `email`, repeated `project` = slug, `role:<slug>`), `resend(email)`, `revoke(slug, id)`, `changeRole(slug, userId, role)`, `remove(slug, userId)`. Each: `requireUser` → `staffActor` → call → `revalidatePath("/settings/people")`. The mailer arg is `process.env.SMTP_HOST ? smtpMailer() : null`.

- [ ] **Step 1:** Build the page per spec layout (title "People", filter, "Invite person" Sheet, table Name/Email/Memberships/⋯ menu with Add to project… (same Sheet, email fixed), Change role in <project>, Remove from <project>; invite rows with "Invited" badge, menu Resend/Revoke). Non-staff → `notFound()`.
- [ ] **Step 2:** Typecheck clean; `npx biome check --write` on touched files.
- [ ] **Step 3:** Run the app (`run` skill / `pnpm -C apps/web dev` with dev db), sign in as staff, invite to two projects, resend, change role, remove; screenshot. Sign in as a client → `/settings/people` 404s.
- [ ] **Step 4: Commit** `feat(hub): People page`.

### Task 5: Deactivate, reactivate, delete (admin plugin)

**Files:**
- Modify: `packages/db/auth.ts` (add `admin()`), regenerate `packages/db/auth-schema.ts` (`pnpm auth:generate`), new migration via `pnpm -C packages/db generate` (expect columns `user.role`, `user.banned`, `user.ban_reason`, `user.ban_expires`, `session.impersonated_by`); `apps/web/lib/auth.ts` (add `admin()` to plugins); `packages/db/schema.test.ts` if it lists columns.
- Create: `apps/web/lib/accounts.ts`
- Test: `apps/web/lib/accounts.test.ts`

**Interfaces:**
- Produces: `deactivateUser(db, actor, userId)`, `reactivateUser(db, actor, userId)`, `deleteUser(db, actor, userId, confirmEmail: string)`, `orphanedProjects(db, userId): Promise<string[]>` (projects where they're the only owner). All: `staffActor` first; `HttpError(409, "You can't do that to your own account")` when `userId === actor.id`; deactivate sets `banned=true, banReason="Deactivated by <staff email>"` and deletes all their `session` rows; delete requires `confirmEmail` (case-insensitive) to match else 400; audit `user.deactivate|user.reactivate|user.delete` with `projectId=null`.

- [ ] **Step 1: Failing tests** (`accounts.test.ts`, using `createAuth({db, sendMail})` like `auth.test.ts`):
  - `deactivated user loses sessions and cannot get a new one`: create a session for `client` (magic-link flow as in `auth.test.ts`), `deactivateUser` → `session` rows for them = 0; a new magic-link verify fails.
  - `reactivate allows sign-in again`.
  - `delete requires the typed email and cascades memberships`.
  - `no action on yourself` → 409.
  - `orphanedProjects lists projects where they are the only owner`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** (plugin, migration, `accounts.ts`). **Step 4: Run** `accounts.test.ts auth.test.ts api.test.ts packages/db/schema.test.ts` — PASS.
- [ ] **Step 5: Commit** `feat(hub): deactivate, reactivate and delete accounts`.

### Task 6: Password reset

**Files:**
- Modify: `apps/web/lib/auth.ts` (`emailAndPassword.sendResetPassword` mails `Reset your Porter password` with the url; `hooks.before` on `/request-password-reset`: if the email's user has no `credential` account, return the normal success response without calling the handler), `apps/web/lib/accounts.ts` (`sendPasswordReset(db, auth, actor, userId)` — staff only, 409 when no credential account, calls `auth.api.requestPasswordReset({ body: { email, redirectTo: "/reset-password" } })`, audit `user.password_reset`)
- Create: `apps/web/app/(auth)/reset-password/page.tsx` + form (token from `?token=`, new password ≥ 12, `authClient.resetPassword`, then link to `/sign-in`)
- Test: `apps/web/lib/accounts.test.ts`

- [ ] **Step 1: Failing tests:**
  - `reset for a password account mails a link` (`sent` has subject `Reset your Porter password`).
  - `reset request for a magic-link-only user sends nothing and creates no credential account` (call `auth.api.requestPasswordReset` directly; `account` rows with providerId `credential` for that user = 0; `sent` unchanged).
  - `staff reset of a user without a password is 409`.
- [ ] **Step 2–4:** Run FAIL → implement → run PASS.
- [ ] **Step 5: Commit** `feat(hub): password reset`.

### Task 7: Account actions in the People menu

**Files:**
- Modify: `apps/web/app/(app)/settings/people/actions.ts`, `people-table.tsx`; create `apps/web/app/(app)/settings/people/delete-sheet.tsx`
- Modify: `apps/web/lib/people.ts` (`banned`, `hasPassword` from real columns)

- [ ] **Step 1:** Menu items (destructive styling, after a separator): Reset password (only `hasPassword`), Deactivate / Reactivate, Delete (Sheet: type email, lists `orphanedProjects`; staff-domain email shows "They'll get a new account if they sign in with Google again; deactivate instead."). Hidden on your own row. Deactivated rows show a "Deactivated" badge.
- [ ] **Step 2:** Typecheck + biome clean. **Step 3:** Run the app: deactivate a test client, confirm they can't sign in; reactivate; delete. **Step 4: Commit** `feat(hub): account actions on People`.

### Task 8: Overview service

**Files:**
- Create: `apps/web/lib/overview.ts`
- Test: `apps/web/lib/overview.test.ts`

**Interfaces:**
- Produces:
  - `attention(db: Db, actor: Actor): Promise<{ runs: { id: string; slug: string; project: string; state: "queued" | "running" | "failed"; at: Date }[]; projects: { slug: string; project: string; state: "errors" | "interrupted"; label: string }[] }>` — runs only on projects where the viewer's role can `view_raw`: `queued`/`running` now, `failed` with `finished_at` in the last 7 days. Projects: `listProjects` + `projectHeadline` with state `errors`/`interrupted`.
  - `recentActivity(db: Db, actor: Actor, limit = 15): Promise<{ id: string; at: Date; slug: string; project: string; actor: string | null; action: string; detail: unknown }[]>` — `audit_log` joined to the viewer's `project_member` rows, non-archived projects, newest first. Allowed actions: `version.commit`, `run.create`, `upload.ready`, `member.add`, `invitation.accept` for roles with `view_raw`; only `version.commit` and `upload.ready` for `client`. Finished/failed runs come from Attention, not the feed (my call, per spec "builder's call").

- [ ] **Step 1: Failing tests** (fixture: project `a` with `dev` developer + `cli` client; project `b` with only `dev`; a failed run on `a` 1 day ago; audit rows `version.commit`, `run.create`, `secret.put`, `upload.ready` on `a`, `version.commit` on `b`):
  - `developer sees the failed run and runs in the feed`.
  - `client sees no runs and only commit/upload events` (`attention(cli).runs` empty; feed actions ⊆ `{version.commit, upload.ready}`).
  - `secrets never appear in the feed`.
  - `projects the viewer is not on never appear` (`cli` feed has no `b`).
  - `old failed runs (8 days) are not attention`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Commit** `feat(hub): overview service`.

### Task 9: Overview page

**Files:**
- Modify: `apps/web/app/(app)/page.tsx`; create `apps/web/components/porter/activity-feed.tsx`

- [ ] **Step 1:** Above the existing list: "Needs attention" section (hidden when both lists empty; run rows link `/p/<slug>/runs/<id>` with `Chip`; project rows link `/p/<slug>` with its pill), then "Recent activity" (one line per event: `<actor> <verb> · <project> · <fmtAgo>`; verbs: `version.commit` "pushed v<detail.number ?? "">", `run.create` "started a run", `upload.ready` "uploaded <detail.name ?? "a file">", `member.add` "added a member", `invitation.accept` "joined"), then the existing "Projects" list. Empty projects state unchanged.
- [ ] **Step 2:** Typecheck + biome. **Step 3:** Run the app as staff and as a client; screenshot both. **Step 4: Commit** `feat(hub): cross-project overview`.

### Task 10: Self-service account: name, password, email

**Files:**
- Modify: `apps/web/lib/auth.ts` (`user.changeEmail.enabled = true`; `sendVerificationEmail` uses subject "Confirm your new Porter email" when `ctx?.path === "/change-email"`; `hooks.before` on `/change-email`: staff (`isStaffEmail(current, domain)`) may only move to another `@domain` address, else `APIError("FORBIDDEN")`; `hooks.after` audits `/update-user` → `user.name`, `/change-password` → `user.password`, `/verify-email` after a change → `user.email`, `/link-social` + `/oauth2/link` → `account.link`, `/unlink-account` → `account.unlink`, all `projectId=null`)
- Modify: `apps/web/app/(app)/account/page.tsx`; create `apps/web/app/(app)/account/profile-form.tsx` (client)
- Test: `apps/web/lib/auth.test.ts`

- [ ] **Step 1: Failing tests:**
  - `staff cannot change email off the staff domain` (signed-in staff → `auth.api.changeEmail({ body:{ newEmail:"me@gmail.com" }, headers })` rejects FORBIDDEN).
  - `client email change mails the new address with the confirm subject`.
  - `name change is audited` (`user.name` count 1).
  - `password change needs the current password`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** UI: Name (inline edit), Email (new address → "Check <new> to confirm"), Password section only with a credential account (current + new + confirm, `revokeOtherSessions: true`). Typecheck + biome.
- [ ] **Step 6: Commit** `feat(hub): edit name, email and password on account page`.

### Task 11: Link and unlink sign-in methods

**Files:**
- Modify: `apps/web/lib/account.ts` (`SignInWay` gains `linkable: boolean` — true only for providers switched on and, for `github`/`foundry`/`google`, only when the user's email is a staff email (`isStaffEmail`); `credential` never linkable here), `apps/web/lib/account.test.ts`
- Create: `apps/web/app/(app)/account/sign-in-ways.tsx` (client: Link → `authClient.linkSocial({ provider, callbackURL: "/account" })` for github/google, `authClient.oauth2.link({ providerId: "foundry", callbackURL: "/account" })`; Unlink → `authClient.unlinkAccount({ providerId })`, error shown inline; replace the "sign out and sign in with it" copy)
- Modify: `apps/web/lib/auth-client.ts` if `genericOAuthClient` isn't registered.

- [ ] **Step 1: Failing tests** (`account.test.ts`): `github is linkable for a staff email`, `nothing is linkable for a client email`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Run the app as staff with GitHub configured (or confirm the button posts to `/link-social` in network tab if no GitHub app locally). Typecheck + biome.
- [ ] **Step 6: Commit** `feat(hub): link and unlink sign-in methods from account`.

### Task 12: Docs and full suite

- [ ] Update `hub/DEPLOY.md` (People page, account actions, overview, account page; migration runs on deploy).
- [ ] Full suite: `npx vitest run` — all pass. Typecheck clean.
- [ ] Commit `docs(hub): people, overview and account`.
