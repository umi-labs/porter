# Hub People page and invite resend

## Why
People are managed per project (each project's Settings → Members). Someone on several projects has to be
invited once per project, and a lost invite email can't be sent again.

## Goals
- `/settings/people`: one staff-only place to see everyone, invite once to several projects, and change access.
- Resend for pending invitations (here and in project Settings).

## Non-goals
- No schema change: a multi-project invite is still one `project_invitation` row per project.
- No account actions (reset password, deactivate, delete), no people with zero projects.
- Project Settings → Members stays, unchanged apart from a Resend button.

## Approaches
1. **Staff-only hub page over the existing tables (picked).** New queries and screens only. Staff can grant
   any project, wider than today's owner-only rule, accepted because staff run the hub.
2. Owner-scoped hub page: each owner sees only projects they own. Rejected: more filtering, partial lists.
3. New person-level invitation table. Rejected: schema change and a new acceptance path for no user gain.

## Design
- **Route** `app/(app)/settings/people/page.tsx`. Non-staff → 404 (`isStaff`). Sidebar gets a "Settings" link
  for staff (same `staff` flag as "All projects").
- **Layout** (after the reference screenshot): title "People", a filter input (client-side, name/email), an
  "Invite person" button. Table: Name (avatar initials), Email, Memberships (badge per project:
  `Project · role`), row ⋯ menu.
  - Member row menu: Add to project…, Change role in <project> (per project), Remove from <project>.
  - Pending invitations appear as rows with an "Invited" badge; chips show invited projects; menu: Resend, Revoke.
- **Invite person** opens a Sheet: email, then each project with a checkbox and role select (default client).
  Creates one invitation per ticked project (skipping ones already a member/pending) and sends **one** email
  listing every project. "Add to project…" reuses the same Sheet with the email fixed.
- **Resend**: sets `expires_at` to now + 7 days on the person's pending rows and resends the email. Audited
  as `invitation.resend`.
- **Service** (`lib/people.ts`): `listPeople`, `invitePerson(email, [{slug, role}])`, `resendInvitation`,
  reusing `createInvitation`/`setRole`/`removeMember` with a mail-free path so a batch sends one email.
  Staff check up front; per-project calls run as the staff actor (staff may manage any project here).

## Left to the builder
Exact copy, empty states, ordering (pending first, then name), how the mail-free path is exposed.

## Tests
People grouped per person; multi-project invite = N rows, 1 email; resend refreshes expiry and mails;
non-staff 404 / refused.
