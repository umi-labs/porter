# URL structure views and optional 2FA

Porter hub, branch `hub-url-views` (on top of `hub-people`). Short design, approved in conversation.

## E. URL structure views

**Why:** the URLs page is a 2,000-row table; nobody can see the old site's shape or where the unmapped bulk is.

**What:** the URLs page (`/p/<slug>/urls`, `view_raw` roles) gets tabs, via `?view=`:
Table (today, default) | Tree | Treemap | Sunburst | Graph.

- **Data:** server reads every route once (`url`, old `http_status`, mapped = has `target`) from the latest
  snapshot and builds one folder tree from URL paths (`lib/url-tree.ts`, pure). Each folder: `pages`, `mapped`,
  `broken` (old status ≥ 400) over its whole subtree. Hosts become the top level when a site spans several.
  Leaves past a cap per folder (200) collapse into one "+N more" node, so very large sites stay fast.
- **Colour (my call, user didn't pick a purpose):** mapping progress: green all mapped, amber some, red none;
  broken old statuses flagged. One legend for all views.
- **Tree:** native `<details>` folders with "18/24 mapped" counts and a progress bar; page rows link to the table
  filtered by that URL.
- **Treemap / sunburst:** `d3-hierarchy` layouts rendered as SVG by React; area/arc by page count; click a section
  to zoom into it, breadcrumb back out.
- **Graph:** Turquoise-style `d3-force` graph (drag nodes, scroll/drag to zoom, details panel on click). Sections
  only by default; toggle "Show pages" to add leaves.
- **Deps:** `d3-hierarchy`, `d3-force`, `d3-zoom`, `d3-selection`, `d3-drag` (+ types). No hand-rolled layouts.
- **Non-goals:** link graph between pages (Porter doesn't record links), editing mappings from these views.

## F. Optional 2FA

**Why:** password accounts have no second factor; Google/GitHub users get theirs from the provider.

- Better Auth `twoFactor` plugin (TOTP + backup codes). Migration adds its table and `user.two_factor_enabled`.
- It only applies to email-and-password sign-in, and turning it on needs the password, so it's offered to
  **password accounts only** (staff on Google and clients on magic links have nothing to set up).
- **Account → Two-factor authentication:** enable (password) → QR code + manual key + backup codes → confirm
  with a code. Disable (password).
- **Sign-in:** after a correct password, a code step at `/two-factor` (authenticator code or a backup code).
- **Sidebar reminder** (like the reference "Subscribe to our newsletter" card): password accounts without 2FA
  see a small card at the bottom of the sidebar: "Turn on two-factor", one line, a button to
  `/account#two-factor`, and a dismiss ×. Dismissal is per browser (localStorage) and comes back after 30 days.
- **People:** a "2FA" badge on people who have it on.
- **Not:** forcing 2FA on anyone (optional by decision), SMS/email codes, passkeys.

## Tests

- `url-tree`: grouping by path, counts roll up, hosts, leaf cap "+N more", trailing slashes and query strings.
- 2FA: enabling needs the password; sign-in with 2FA on stops at the code step; a valid TOTP completes it;
  People shows `twoFactor: true`.
