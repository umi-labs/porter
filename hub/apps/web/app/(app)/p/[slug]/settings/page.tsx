import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { getDb } from "@porter-hub/db";
import { notFound } from "next/navigation";
import { ProjectFrame } from "@/components/porter/app-frame";
import { PageTitle } from "@/components/porter/frame";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Separator } from "@/components/ui/separator";
import { TableCell, TableRow } from "@/components/ui/table";
import { fmtDate } from "@/lib/format";
import { foundrySites } from "@/lib/foundry-sites";
import { roleCan } from "@/lib/permissions";
import { access, HttpError, isStaff, listAllProjects, listInvitations, listMembers } from "@/lib/projects";
import { listSecrets, neededSecrets } from "@/lib/secrets";
import { requireUser } from "@/lib/session";
import { listShares } from "@/lib/shares";
import { latestSnapshot } from "@/lib/snapshot-reader";
import { DataTable, Section } from "@/lib/view-parts";
import { deleteSecret, invite, removeMember, resend, revoke, revokeShare, setRole } from "./actions";
import { FoundryForm } from "./foundry-form";
import { SecretForm } from "./secret-form";
import { ShareForm } from "./share-form";

export const dynamic = "force-dynamic";
const ROLES = ["owner", "developer", "viewer", "client"];

export default async function Settings({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await requireUser();
  const db = getDb();
  let members: Awaited<ReturnType<typeof listMembers>> = [];
  let invitations: Awaited<ReturnType<typeof listInvitations>> = [];
  let shares: Awaited<ReturnType<typeof listShares>> = [];
  let secrets: Awaited<ReturnType<typeof listSecrets>> = [];
  let needed: Awaited<ReturnType<typeof neededSecrets>> = [];
  let tomlVersion: number | null = null;
  let canShare: boolean;
  let canMembers: boolean;
  let canSecrets: boolean;
  const staff = await isStaff(db, user);
  let ctx: Awaited<ReturnType<typeof access>>;
  try {
    ctx = await access(db, user, slug, "view");
    const { role } = ctx;
    canShare = roleCan(role, "share");
    canMembers = roleCan(role, "manage_members");
    canSecrets = roleCan(role, "manage_secrets");
    if (!canShare && !canMembers && !canSecrets && !staff) notFound();
    if (canSecrets) {
      secrets = await listSecrets(db, user, slug);
      const snap = await latestSnapshot(db, ctx.project.id);
      tomlVersion = snap?.version.number ?? null;
      const toml = snap ? await readFile(join(snap.dir, "porter.toml"), "utf8").catch(() => null) : null;
      needed = await neededSecrets(db, ctx.project.id, toml);
    }
    if (canMembers)
      [members, invitations] = await Promise.all([
        listMembers(db, user, slug),
        listInvitations(db, user, slug),
      ]);
    if (canShare) shares = await listShares(db, user, slug);
  } catch (e) {
    if (e instanceof HttpError) notFound(); // 404 and 403 look the same here
    throw e;
  }
  // Staff link projects to Foundry sites: offer Foundry's list, marking sites already linked elsewhere.
  const foundry = staff
    ? {
        sites: await foundrySites(),
        taken: Object.fromEntries(
          (await listAllProjects(db))
            .filter((p) => p.foundryRef)
            .map((p) => [p.foundryRef as string, p.name]),
        ),
      }
    : null;
  const now = new Date();
  const sections: [string, string, boolean][] = [
    ["members", "Members and roles", canMembers],
    ["foundry", "Foundry site", staff],
    ["shares", "Share links", true],
    ["secrets", "Run secrets", true],
  ];
  const row = "flex flex-wrap items-center gap-2.5 border-t py-2.5 first:border-t-0";
  return (
    <ProjectFrame project={ctx.project} role={ctx.role} user={user} active="Settings">
      <PageTitle title="Settings" />
      <div className="flex flex-wrap gap-7">
        <nav aria-label="Settings" className="flex max-w-[200px] flex-[1_1_180px] flex-col gap-0.5">
          {sections
            .filter(([, , on]) => on)
            .map(([id, label]) => (
              <a
                key={id}
                href={`#${id}`}
                className="flex min-h-11 items-center rounded-md px-3 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                {label}
              </a>
            ))}
        </nav>
        <div className="flex min-w-0 flex-[999_1_640px] flex-col gap-5">
          {canMembers && (
            <Section id="members" title="Members and roles">
              <ul className="m-0 flex list-none flex-col p-0">
                {members.map((m) => (
                  <li key={m.userId} className={row}>
                    <span className="min-w-[180px] flex-1 break-words">
                      {m.name} <span className="text-muted-foreground">&lt;{m.email}&gt;</span>
                    </span>
                    <form action={setRole.bind(null, slug, m.userId)} className="flex items-center gap-2">
                      <NativeSelect name="role" defaultValue={m.role} aria-label={`Role for ${m.email}`}>
                        {ROLES.map((r) => (
                          <NativeSelectOption key={r}>{r}</NativeSelectOption>
                        ))}
                      </NativeSelect>
                      <Button type="submit" variant="outline" className="press">
                        Change role
                      </Button>
                    </form>
                    <form action={removeMember.bind(null, slug, m.userId)}>
                      <Button type="submit" variant="destructive" className="press">
                        Remove
                      </Button>
                    </form>
                  </li>
                ))}
              </ul>
              <Separator />
              <h3 className="m-0 text-sm font-semibold">Invitations</h3>
              {invitations.length === 0 ? (
                <p className="m-0 text-xs text-muted-foreground">No open invitations.</p>
              ) : (
                <ul className="m-0 flex list-none flex-col p-0">
                  {invitations.map((i) => (
                    <li key={i.id} className={row}>
                      <span className="min-w-[180px] flex-1 break-words">
                        {i.email}{" "}
                        <span className="text-muted-foreground">
                          ({i.role}), expires {fmtDate(i.expiresAt)}
                        </span>
                      </span>
                      <form action={resend.bind(null, slug, i.email)}>
                        <Button type="submit" variant="outline" className="press">
                          Resend
                        </Button>
                      </form>
                      <form action={revoke.bind(null, slug, i.id)}>
                        <Button type="submit" variant="destructive" className="press">
                          Revoke
                        </Button>
                      </form>
                    </li>
                  ))}
                </ul>
              )}
              <form action={invite.bind(null, slug)} className="flex flex-wrap items-end gap-2">
                <div className="flex min-w-0 flex-[1_1_240px] flex-col gap-1.5">
                  <Label htmlFor="invite-email">Email</Label>
                  <Input id="invite-email" name="email" type="email" required />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="invite-role">Role</Label>
                  <NativeSelect id="invite-role" name="role" defaultValue="client">
                    {ROLES.map((r) => (
                      <NativeSelectOption key={r}>{r}</NativeSelectOption>
                    ))}
                  </NativeSelect>
                </div>
                <Button type="submit" className="press">
                  Invite
                </Button>
              </form>
            </Section>
          )}
          {staff && (
            <Section
              id="foundry"
              title="Foundry site"
              aside="Pick the Foundry site this project belongs to. It sets the project's organisation, and Foundry's own link then uses this project instead of making a new one."
            >
              <FoundryForm
                slug={slug}
                current={ctx.project.foundryRef}
                sites={foundry?.sites ?? null}
                taken={foundry?.taken ?? {}}
              />
            </Section>
          )}
          <Section
            id="shares"
            title="Share links"
            aside="Let someone without an account see this project. Every link expires, and you can revoke it at any time."
          >
            {canShare ? (
              <>
                <ShareForm slug={slug} />
                {shares.length > 0 && (
                  <DataTable head={["Fingerprint", "Scope", "Created", "Expires", ""]}>
                    {shares.map((l) => {
                      const active = !l.revokedAt && l.expiresAt >= now;
                      return (
                        <TableRow key={l.id} className={active ? "" : "text-muted-foreground"}>
                          <TableCell className={`font-mono text-xs ${l.revokedAt ? "line-through" : ""}`}>
                            …/s/{l.fingerprint}···
                          </TableCell>
                          <TableCell>{l.scope === "report" ? "Reports only" : "Read-only project"}</TableCell>
                          <TableCell>{fmtDate(l.createdAt)}</TableCell>
                          <TableCell>{fmtDate(l.expiresAt)}</TableCell>
                          <TableCell className="text-right">
                            {active ? (
                              <form action={revokeShare.bind(null, slug, l.id)}>
                                <Button type="submit" variant="destructive" className="press">
                                  Revoke
                                </Button>
                              </form>
                            ) : (
                              <span className="text-xs">{l.revokedAt ? "Revoked" : "Expired"}</span>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </DataTable>
                )}
                <p className="m-0 text-xs text-muted-foreground">
                  A link can’t be shown again. If it’s lost, revoke it and create a new one; the old link
                  stops working immediately.
                </p>
              </>
            ) : (
              <p className="m-0 text-muted-foreground">You can’t manage share links.</p>
            )}
          </Section>
          <Section
            id="secrets"
            title="Run secrets"
            aside="Passed to hub runs as environment variables only. Write-only: values are encrypted and never shown again, including to you. Replace or delete them here."
          >
            {canSecrets ? (
              <>
                {needed.some((x) => !x.set) && (
                  <div className="flex flex-col gap-1 rounded-lg border border-warn/40 bg-warn-soft p-3">
                    <h3 className="m-0 text-sm font-semibold">
                      Needed by porter.toml (v{tomlVersion}), not set
                    </h3>
                    <ul className="m-0 flex list-none flex-col p-0">
                      {needed
                        .filter((x) => !x.set)
                        .map((x) => (
                          <li key={x.name} className={row}>
                            <span className="flex min-w-[180px] flex-1 flex-col">
                              <code className="break-all text-xs font-semibold">{x.name}</code>
                              <span className="text-xs text-muted-foreground">
                                {x.optional ? "Optional · " : ""}named at {x.where}
                              </span>
                            </span>
                            {x.problem ? (
                              <span className="text-xs text-err">
                                {x.problem}. Name another env var in porter.toml (Setup → porter.toml).
                              </span>
                            ) : (
                              <div className="flex-[1_1_320px]">
                                <SecretForm slug={slug} name={x.name} missing />
                              </div>
                            )}
                          </li>
                        ))}
                    </ul>
                  </div>
                )}
                <ul className="m-0 flex list-none flex-col p-0">
                  {secrets.map((x) => (
                    <li key={x.name} className={row}>
                      <code className="min-w-[180px] flex-1 break-all text-xs">{x.name}</code>
                      <span className="text-xs text-muted-foreground">
                        Set {fmtDate(x.updated_at)}
                        {needed.length > 0 &&
                          !needed.some((n) => n.name === x.name) &&
                          " · not named in porter.toml"}
                      </span>
                      <SecretForm slug={slug} name={x.name} />
                      <form action={deleteSecret.bind(null, slug, x.name)}>
                        <Button type="submit" variant="destructive" className="press">
                          Delete
                        </Button>
                      </form>
                    </li>
                  ))}
                </ul>
                {secrets.length > 0 && <Separator />}
                <SecretForm slug={slug} />
              </>
            ) : (
              <p className="m-0 text-muted-foreground">You can’t manage run secrets.</p>
            )}
          </Section>
        </div>
      </div>
    </ProjectFrame>
  );
}
