import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { getDb } from "@porter-hub/db";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { ProjectFrame } from "@/components/porter/app-frame";
import { ConfirmAction } from "@/components/porter/confirm-action";
import { FORM_WIDTH, PageTitle } from "@/components/porter/frame";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { fmtAgo, fmtDate, fmtDateTime } from "@/lib/format";
import { foundrySites } from "@/lib/foundry-sites";
import { roleCan } from "@/lib/permissions";
import { access, HttpError, isStaff, listAllProjects, listInvitations, listMembers } from "@/lib/projects";
import { reportNames, reportTitle } from "@/lib/report-data";
import { listSecrets, neededSecrets } from "@/lib/secrets";
import { requireUser } from "@/lib/session";
import { listShares } from "@/lib/shares";
import { latestSnapshot, listReports } from "@/lib/snapshot-reader";
import { cn } from "@/lib/utils";
import { deleteSecret, revokeShare } from "./actions";
import { FoundryForm } from "./foundry-form";
import { InvitationRow, InviteForm, MemberRow } from "./members";
import { SecretForm } from "./secret-form";
import { ShareForm } from "./share-form";
import { SiteRepoForm } from "./site-repo-form";

export const dynamic = "force-dynamic";

export default async function Settings({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await requireUser();
  const db = getDb();
  let members: Awaited<ReturnType<typeof listMembers>> = [];
  let invitations: Awaited<ReturnType<typeof listInvitations>> = [];
  let shares: Awaited<ReturnType<typeof listShares>> = [];
  let reports: { name: string; title: string }[] = [];
  let secrets: Awaited<ReturnType<typeof listSecrets>> = [];
  let needed: Awaited<ReturnType<typeof neededSecrets>> = [];
  let tomlVersion: number | null = null;
  let canShare: boolean;
  let canMembers: boolean;
  let canSecrets: boolean;
  let canPush: boolean;
  const staff = await isStaff(db, user);
  let ctx: Awaited<ReturnType<typeof access>>;
  try {
    ctx = await access(db, user, slug, "view");
    const { role } = ctx;
    canShare = roleCan(role, "share");
    canMembers = roleCan(role, "manage_members");
    canSecrets = roleCan(role, "manage_secrets");
    canPush = roleCan(role, "push");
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
    if (canShare) {
      shares = await listShares(db, user, slug);
      const snap = await latestSnapshot(db, ctx.project.id);
      reports = snap
        ? reportNames(listReports(snap.dir)).map((name) => ({ name, title: reportTitle(name) }))
        : [];
    }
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
    ["site-repo", "Payload site repo", staff || canPush],
    ["shares", "Share links", true],
    ["secrets", "Run secrets", true],
  ];
  const owners = members.filter((m) => m.role === "owner").length;
  const row = "flex flex-wrap items-center gap-x-3 gap-y-2 border-t py-3 first:border-t-0";
  return (
    <ProjectFrame project={ctx.project} role={ctx.role} user={user} active="Settings">
      <PageTitle title="Settings" />
      {/* Section nav: a sticky left column when there's room, a sticky horizontal strip on phones. */}
      <div className="@container">
        <div className="flex flex-col gap-6 @min-[900px]:grid @min-[900px]:grid-cols-[12rem_minmax(0,1fr)] @min-[900px]:items-start @min-[900px]:gap-10">
          <nav
            aria-label="Settings sections"
            className="sticky top-14 z-[5] -mx-4 -mt-2 flex gap-1 overflow-x-auto border-b bg-background/95 px-4 py-2 backdrop-blur-sm sm:-mx-6 sm:px-6 @min-[900px]:top-[4.5rem] @min-[900px]:mx-0 @min-[900px]:mt-0 @min-[900px]:flex-col @min-[900px]:overflow-visible @min-[900px]:border-0 @min-[900px]:bg-transparent @min-[900px]:p-0 @min-[900px]:backdrop-blur-none"
          >
            {sections
              .filter(([, , on]) => on)
              .map(([id, label]) => (
                <a
                  key={id}
                  href={`#${id}`}
                  className="flex min-h-9 shrink-0 items-center rounded-md px-3 text-sm whitespace-nowrap text-muted-foreground transition-colors hover:bg-muted hover:text-foreground pointer-coarse:min-h-11"
                >
                  {label}
                </a>
              ))}
          </nav>
          <div className={cn("flex min-w-0 flex-col gap-6", FORM_WIDTH)}>
            {canMembers && (
              <Block id="members" title="Members and roles" aside="A role applies as soon as you pick it.">
                <ul className="m-0 flex list-none flex-col p-0">
                  {members.map((m) => (
                    <MemberRow
                      key={m.userId}
                      slug={slug}
                      m={m}
                      me={m.userId === user.id}
                      lastOwner={m.role === "owner" && owners === 1}
                    />
                  ))}
                </ul>
                <h3 className="m-0 mt-2 text-sm font-semibold">Invitations</h3>
                {invitations.length === 0 ? (
                  <p className="m-0 text-sm text-muted-foreground">
                    No open invitations. Invite someone by email; they choose a password when they accept.
                  </p>
                ) : (
                  <ul className="m-0 flex list-none flex-col p-0">
                    {invitations.map((i) => (
                      <InvitationRow key={i.id} slug={slug} i={i} />
                    ))}
                  </ul>
                )}
                <InviteForm slug={slug} />
              </Block>
            )}
            {staff && (
              <Block
                id="foundry"
                title="Foundry site"
                aside="Pick the Foundry site this project belongs to. It sets the project’s organisation, and Foundry’s own link then uses this project instead of making a new one."
              >
                <FoundryForm
                  slug={slug}
                  current={ctx.project.foundryRef}
                  sites={foundry?.sites ?? null}
                  taken={foundry?.taken ?? {}}
                />
              </Block>
            )}
            {(staff || canPush) && (
              <Block
                id="site-repo"
                title="Payload site repo"
                aside={
                  <>
                    Needed for schema check and load on the hub: they read the site’s collections from its
                    source code. Each run clones this repo and points <code>config_dir</code> at the folder,
                    so the schema always matches what is on the branch. Leave the branch empty for the repo’s
                    default.
                  </>
                }
              >
                {staff ? (
                  <SiteRepoForm
                    slug={slug}
                    current={{
                      repo: ctx.project.siteRepo,
                      branch: ctx.project.siteBranch,
                      dir: ctx.project.siteDir,
                    }}
                  />
                ) : (
                  // The hub's token can read every repo it was given, so only staff choose which one runs clone.
                  <p className="m-0 text-muted-foreground">
                    {ctx.project.siteRepo ? (
                      <>
                        <code className="text-xs text-foreground">
                          {ctx.project.siteRepo}
                          {ctx.project.siteBranch ? `@${ctx.project.siteBranch}` : ""}
                        </code>{" "}
                        (<code className="text-xs">{ctx.project.siteDir ?? "src"}</code>).{" "}
                      </>
                    ) : (
                      "Not set. "
                    )}
                    Only Umi staff can change it.
                  </p>
                )}
              </Block>
            )}
            <Block
              id="shares"
              title="Share links"
              aside="Let someone without an account see this project. Every link expires, and you can revoke it at any time."
            >
              {canShare ? (
                <>
                  <ShareForm slug={slug} reports={reports} />
                  {shares.length > 0 && (
                    <>
                      <h3 className="m-0 mt-2 text-sm font-semibold">Links</h3>
                      <ul className="m-0 flex list-none flex-col p-0">
                        {shares.map((l) => {
                          const active = !l.revokedAt && l.expiresAt >= now;
                          const label = `…/s/${l.fingerprint}···`;
                          return (
                            <li key={l.id} className={row}>
                              <span
                                className={cn(
                                  "flex min-w-[200px] flex-1 flex-col",
                                  !active && "text-muted-foreground",
                                )}
                              >
                                <span className="font-medium">
                                  <code className={cn("text-xs", l.revokedAt && "line-through")}>
                                    {label}
                                  </code>{" "}
                                  ·{" "}
                                  {l.report
                                    ? `One report: ${reportTitle(l.report)}`
                                    : l.scope === "report"
                                      ? "All reports"
                                      : "Read-only project"}
                                </span>
                                <span className="text-xs text-muted-foreground tabular-nums">
                                  <span title={fmtDateTime(l.createdAt)}>
                                    Created {fmtAgo(l.createdAt, now)}
                                  </span>
                                  {" · "}
                                  {l.revokedAt ? "revoked" : active ? "expires" : "expired"}{" "}
                                  {!l.revokedAt && (
                                    <span title={fmtDateTime(l.expiresAt)}>{fmtDate(l.expiresAt)}</span>
                                  )}
                                </span>
                              </span>
                              {active && (
                                <ConfirmAction
                                  label="Revoke"
                                  question={
                                    <>
                                      Revoke <code className="text-xs">{label}</code>? It stops working at
                                      once.
                                    </>
                                  }
                                  confirm="Revoke link"
                                  action={revokeShare.bind(null, slug, l.id)}
                                />
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </>
                  )}
                  <p className="m-0 text-xs text-muted-foreground">
                    A link can’t be shown again. If it’s lost, revoke it and create a new one; the old link
                    stops working immediately.
                  </p>
                </>
              ) : (
                <p className="m-0 text-muted-foreground">Only owners and developers manage share links.</p>
              )}
            </Block>
            <Block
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
                  {secrets.length > 0 && (
                    <ul className="m-0 flex list-none flex-col p-0">
                      {secrets.map((x) => (
                        <li key={x.name} className={row}>
                          <span className="flex min-w-[180px] flex-1 flex-col">
                            <code className="break-all text-xs font-semibold">{x.name}</code>
                            <span className="text-xs text-muted-foreground">
                              <span title={fmtDateTime(x.updated_at)}>Set {fmtAgo(x.updated_at, now)}</span>
                              {needed.length > 0 &&
                                !needed.some((n) => n.name === x.name) &&
                                " · not named in porter.toml"}
                            </span>
                          </span>
                          <SecretForm slug={slug} name={x.name} />
                          <ConfirmAction
                            label="Delete"
                            question={
                              <>
                                Delete <code className="text-xs">{x.name}</code>? Runs that read it will fail.
                              </>
                            }
                            confirm="Delete secret"
                            action={deleteSecret.bind(null, slug, x.name)}
                          />
                        </li>
                      ))}
                    </ul>
                  )}
                  <h3 className="m-0 mt-2 text-sm font-semibold">Add a secret</h3>
                  <SecretForm slug={slug} />
                </>
              ) : (
                <p className="m-0 text-muted-foreground">Only owners and developers manage run secrets.</p>
              )}
            </Block>
          </div>
        </div>
      </div>
    </ProjectFrame>
  );
}

/** A settings section: a card headed by an h2 (the page's h1 is "Settings"), with room above for the sticky nav. */
function Block({
  id,
  title,
  aside,
  children,
}: {
  id: string;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card
      id={id}
      aria-labelledby={`${id}-title`}
      className="min-w-0 scroll-mt-32 text-sm @min-[900px]:scroll-mt-20"
    >
      <CardHeader>
        <h2 id={`${id}-title`} className="m-0 text-base font-semibold">
          {title}
        </h2>
        {aside && <CardDescription className="text-sm">{aside}</CardDescription>}
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3">{children}</CardContent>
    </Card>
  );
}
