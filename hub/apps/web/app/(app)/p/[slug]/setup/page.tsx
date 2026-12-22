import { getDb } from "@porter-hub/db";
import { ProjectFrame } from "@/components/porter/app-frame";
import { PageTitle } from "@/components/porter/frame";
import { fmtAgo, fmtDateTime } from "@/lib/format";
import { requireUser } from "@/lib/session";
import { getSetup } from "@/lib/setup";
import { orStatus } from "@/lib/view-parts";
import { SetupEditor } from "./setup-form";

export const dynamic = "force-dynamic";

export default async function SetupPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await requireUser();
  const s = await orStatus(getSetup(getDb(), user, slug));
  const latest = s.versionNote;
  return (
    <ProjectFrame
      project={s.project}
      role={s.role}
      user={user}
      active="Setup"
      version={s.version ?? undefined}
    >
      <PageTitle
        title="Setup"
        sub={
          <span className="block max-w-[75ch]">
            Where the content comes from and where it goes.{" "}
            {s.version && latest ? (
              <>
                Latest is v{s.version}
                {latest.message ? ` (${latest.message})` : ""},{" "}
                <span title={fmtDateTime(latest.createdAt)}>{fmtAgo(latest.createdAt)}</span>.
              </>
            ) : (
              "Saving writes the project’s porter.toml as its first version, ready to run."
            )}
          </span>
        }
      />
      <SetupEditor
        // A new version re-reads everything from it.
        key={s.version ?? 0}
        slug={slug}
        projectName={s.project.name}
        toml={s.toml}
        current={s.current}
        uploads={s.uploads}
        hasSanityToken={s.hasSanityToken}
        hasPayloadKey={s.hasPayloadKey}
        hasWpLogin={s.hasWpLogin}
        tokenEnv={s.tokenEnv}
        keyEnv={s.keyEnv}
        hasComments={s.hasComments}
        version={s.version}
        justSaved={!!latest && Date.now() - new Date(latest.createdAt).getTime() < 20_000}
      />
    </ProjectFrame>
  );
}
