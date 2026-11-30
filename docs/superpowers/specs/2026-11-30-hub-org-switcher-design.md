# Organisation switcher (from Foundry)

**Why:** people on several clients' projects want to look at one client at a time, like Foundry's switcher.

**Decided (user):** organisations come from Foundry only, read-only. A project's organisation is the `<org>` part
of its Foundry ref (`kirker/website` → Kirker). Projects not linked to Foundry are grouped as **Other**.

- **Name:** the org slug title-cased (`hotel-football` → "Hotel Football"); Foundry sends no display name.
- **Switcher:** sidebar header under the Porter mark, as in Foundry: avatar initial, current org ("All
  organisations" / "Every client you can see"), dropdown with "All organisations", each org A–Z, then "Other".
  Only shown when the viewer can see more than one organisation (most clients see one and never get it).
- **Remembered** in a cookie (`porter_org`), per browser. An org the viewer can't see falls back to All.
- **Scopes:** the sidebar project list, the overview (attention, activity, project list) and People (people with
  a membership or invite on that org's projects; staff with none still show under All).
- **Not scoped:** a project's own pages (you're already inside one project).
- **Non-goals:** creating/renaming orgs in Porter, org-level permissions (access stays per project).

Tests: org derivation and labels; overview activity filtered to the org's projects; People filtered.
