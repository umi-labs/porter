import { getDb } from "@porter-hub/db";
import { ProjectFrame } from "@/components/porter/app-frame";
import { PageTitle } from "@/components/porter/frame";
import { requireUser } from "@/lib/session";
import { getSetup } from "@/lib/setup";
import { orStatus, Section } from "@/lib/view-parts";
import { RawTomlForm } from "./raw-form";
import { SetupForm } from "./setup-form";

export const dynamic = "force-dynamic";

export default async function SetupPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await requireUser();
  const s = await orStatus(getSetup(getDb(), user, slug));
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
          s.version
            ? `Where the content comes from and where it goes. Saving writes porter.toml as v${s.version + 1}; v${s.version} stays as it was.`
            : "Where the content comes from and where it goes. Saving writes the project’s porter.toml as its first version, ready to run."
        }
      />
      <Section
        title="Source and destination"
        aside="The form re-writes porter.toml. Mapping, tidy rules and settings it doesn’t show are kept; comments and formatting are not. To keep them, edit porter.toml directly below."
      >
        <SetupForm
          slug={slug}
          current={s.current}
          uploads={s.uploads}
          hasSanityToken={s.hasSanityToken}
          hasPayloadKey={s.hasPayloadKey}
          hasWpLogin={s.hasWpLogin}
          tokenEnv={s.tokenEnv}
          keyEnv={s.keyEnv}
          hasComments={s.hasComments}
          version={s.version}
        />
      </Section>
      {s.toml != null && (
        <Section
          id="toml"
          title="porter.toml"
          aside={`v${s.version}'s porter.toml as text, for settings the form doesn’t cover (mapping, tidy rules, extra connector options).`}
        >
          <RawTomlForm slug={slug} toml={s.toml} version={s.version} />
        </Section>
      )}
    </ProjectFrame>
  );
}
