import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { getDb } from "@porter-hub/db";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { ProjectFrame } from "@/components/porter/app-frame";
import { ConfirmAction } from "@/components/porter/confirm-action";
import { PageTitle } from "@/components/porter/frame";
import { Section } from "@/components/porter/section";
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
import { MEMBER_COLS, SHARE_COLS } from "./columns";
import { FoundryForm } from "./foundry-form";
import { InvitationRow, InviteForm, MemberRow } from "./members";
import { SecretForm } from "./secret-form";
import { type SettingsTab, SettingsTabs } from "./settings-tabs";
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
  const owners = members.filter((m) => m.role === "owner").length;
  const missing = needed.filter((x) => !x.set);
  const live = shares.filter((l) => !l.revokedAt && l.expiresAt >= now);
  const dead = shares.filter((l) => !live.includes(l));
  const row = "flex flex-wrap items-center gap-x-6 gap-y-2 border-t px-4 py-3";
  const tabs: (SettingsTab | false)[] = [
    canMembers && {
      id: "members",
      label: "Members",
      count: members.length,
      panel: (
        <Split
          side={
            <Section title="Invite someone" aside="They get an email and choose a password when they accept.">
              <InviteForm slug={slug} />
            </Section>
          }
        >
          <Section title="Members and roles" aside="A role applies as soon as you pick it." flush>
            <Heads cols={MEMBER_COLS} names={["Name", "Email", "Role", ""]} />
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
          </Section>
          <Section title="Open invitations" flush={invitations.length > 0}>
            {invitations.length === 0 ? (
              <p className="m-0 text-muted-foreground">
                None waiting. An invitation stays here until it’s accepted or it expires.
              </p>
            ) : (
              <ul className="m-0 flex list-none flex-col p-0">
                {invitations.map((i) => (
                  <InvitationRow key={i.id} slug={slug} i={i} />
                ))}
              </ul>
            )}
          </Section>
        </Split>
      ),
    },
    (staff || canPush) && {
      id: "site",
      label: "Site",
      panel: (
        <div className={cn("grid items-start gap-6", staff && "@min-[1000px]:grid-cols-2")}>
          {staff && (
            <Section
              title="Foundry site"
              aside="Pick the Foundry site this project belongs to. It sets the project’s organisation, and Foundry’s own link then uses this project instead of making a new one."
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
            title="Payload site repo"
            aside={
              <>
                Needed for schema check and load on the hub: they read the site’s collections from its source
                code. Each run clones this repo and points <code>config_dir</code> at the folder, so the
                schema always matches what is on the branch. Leave the branch empty for the repo’s default.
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
          </Section>
        </div>
      ),
    },
    {
      id: "shares",
      label: "Share links",
      count: live.length,
      panel: canShare ? (
        <Split
          side={
            <Section
              title="Create a link"
              aside="Let someone without an account see this project. Every link expires, and you can revoke it at any time."
            >
              <ShareForm slug={slug} reports={reports} />
            </Section>
          }
        >
          <Section
            title="Live links"
            aside="A link can’t be shown again. If it’s lost, revoke it and create a new one; the old link stops working immediately."
            flush={shares.length > 0}
          >
            {live.length > 0 ? (
              <>
                <Heads cols={SHARE_COLS} names={["Link", "Opens", "Created", "Expires", ""]} />
                <ul className="m-0 flex list-none flex-col p-0">
                  {live.map((l) => (
                    <ShareRow key={l.id} slug={slug} l={l} now={now} />
                  ))}
                </ul>
              </>
            ) : (
              <p className={cn("m-0 text-muted-foreground", shares.length > 0 && "px-4 pb-4")}>
                No live links. Create one to show this project to someone without an account.
              </p>
            )}
            {dead.length > 0 && (
              <details className="border-t">
                <summary className="cursor-pointer px-4 py-3 text-muted-foreground hover:text-foreground">
                  Expired and revoked ({dead.length})
                </summary>
                <ul className="m-0 flex list-none flex-col p-0">
                  {dead.map((l) => (
                    <ShareRow key={l.id} slug={slug} l={l} now={now} dead />
                  ))}
                </ul>
              </details>
            )}
          </Section>
        </Split>
      ) : (
        <p className="m-0 text-muted-foreground">Only owners and developers manage share links.</p>
      ),
    },
    {
      id: "secrets",
      label: "Run secrets",
      count: secrets.length,
      alert: missing.some((x) => !x.optional)
        ? `${missing.filter((x) => !x.optional).length} missing`
        : undefined,
      panel: canSecrets ? (
        <Split
          side={
            <Section title="Add a secret" aside="Named like an environment variable, in capitals.">
              <SecretForm slug={slug} />
            </Section>
          }
        >
          {missing.length > 0 && (
            <div className="flex flex-col gap-1 rounded-lg border border-warn/40 bg-warn-soft pt-3">
              <h2 className="m-0 px-4 pb-2 text-base font-semibold">
                Needed by porter.toml (v{tomlVersion}), not set
              </h2>
              <ul className="m-0 flex list-none flex-col p-0">
                {missing.map((x) => (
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
                      <div className="max-w-xl flex-[1_1_320px]">
                        <SecretForm slug={slug} name={x.name} missing />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <Section
            title="Run secrets"
            aside="Passed to hub runs as environment variables only. Write-only: values are encrypted and never shown again, including to you. Replace or delete them here."
            flush={secrets.length > 0}
          >
            {secrets.length === 0 ? (
              <p className="m-0 text-muted-foreground">None set yet.</p>
            ) : (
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
                    <div className="max-w-xl flex-[1_1_260px]">
                      <SecretForm slug={slug} name={x.name} />
                    </div>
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
          </Section>
        </Split>
      ) : (
        <p className="m-0 text-muted-foreground">Only owners and developers manage run secrets.</p>
      ),
    },
  ];
  return (
    <ProjectFrame project={ctx.project} role={ctx.role} user={user} active="Settings" wide>
      <PageTitle title="Settings" />
      <SettingsTabs tabs={tabs.filter((t) => t !== false)} />
    </ProjectFrame>
  );
}

/** What's there, with the form that adds to it in a panel of its own: beside it on a wide screen, below on a narrow one. */
function Split({ side, children }: { side: ReactNode; children: ReactNode }) {
  return (
    <div className="grid items-start gap-6 @min-[1000px]:grid-cols-[minmax(0,1fr)_minmax(340px,28rem)]">
      <div className="flex min-w-0 flex-col gap-6">{children}</div>
      {side}
    </div>
  );
}

/** Column names over a list, once the list is wide enough to have columns. */
function Heads({ cols, names }: { cols: string; names: string[] }) {
  return (
    <div className={cn("hidden border-t px-4 py-2 text-xs text-muted-foreground", cols)}>
      {names.map((n) => (
        <span key={n}>{n}</span>
      ))}
    </div>
  );
}

function ShareRow({
  slug,
  l,
  now,
  dead,
}: {
  slug: string;
  l: Awaited<ReturnType<typeof listShares>>[number];
  now: Date;
  dead?: boolean;
}) {
  const label = `…/s/${l.fingerprint}···`;
  const small = "text-muted-foreground tabular-nums";
  // Without column names (narrow), the dates say what they are.
  const what = <span className="@min-[720px]:hidden">Expires </span>;
  return (
    <li
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-4 py-3",
        SHARE_COLS,
        dead && "text-muted-foreground",
      )}
    >
      <code className={cn("text-xs", l.revokedAt && "line-through")}>{label}</code>
      <span className={cn("@max-[720px]:w-full", !dead && "font-medium")}>
        {l.report
          ? `One report: ${reportTitle(l.report)}`
          : l.scope === "report"
            ? "All reports"
            : "Read-only project"}
      </span>
      <span className={small} title={fmtDateTime(l.createdAt)}>
        <span className="@min-[720px]:hidden">Created </span>
        {fmtAgo(l.createdAt, now)}
      </span>
      <span className={small} title={fmtDateTime(l.expiresAt)}>
        {l.revokedAt ? (
          "Revoked"
        ) : dead ? (
          `Expired ${fmtDate(l.expiresAt)}`
        ) : (
          <>
            {what}
            {fmtDate(l.expiresAt)}
          </>
        )}
      </span>
      {!dead && (
        <span className="flex justify-end @max-[720px]:ml-auto">
          <ConfirmAction
            label="Revoke"
            question={
              <>
                Revoke <code className="text-xs">{label}</code>? It stops working at once.
              </>
            }
            confirm="Revoke link"
            action={revokeShare.bind(null, slug, l.id)}
          />
        </span>
      )}
    </li>
  );
}
