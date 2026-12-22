import { getDb } from "@porter-hub/db";
import { AppFrame } from "@/components/porter/app-frame";
import { FORM_WIDTH, PageTitle } from "@/components/porter/frame";
import { signInWays } from "@/lib/account";
import { hasPassword, twoFactorEnabled } from "@/lib/accounts";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { ProfileForm } from "./profile-form";
import { SignInWays } from "./sign-in-ways";
import { TwoFactorSection } from "./two-factor-section";

export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const user = await requireUser();
  const [ways, password, twoFactorOn] = await Promise.all([
    signInWays(getDb(), user.id),
    hasPassword(getDb(), user.id),
    twoFactorEnabled(getDb(), user.id),
  ]);
  return (
    <AppFrame user={user}>
      <PageTitle title="Account" sub={`${user.name} · ${user.email}`} />
      <section className={cn("flex flex-col gap-3", FORM_WIDTH)}>
        <h2 className="m-0 text-base font-semibold">Profile</h2>
        <ProfileForm name={user.name} email={user.email} hasPassword={password} />
        {password && <TwoFactorSection enabled={twoFactorOn} />}
      </section>
      <section className={cn("flex flex-col gap-3", FORM_WIDTH)}>
        <div>
          <h2 className="m-0 text-base font-semibold">Linked accounts</h2>
          <p className="m-0 mt-1 text-sm text-muted-foreground">
            Ways you can sign in. Linking uses the same email, {user.email}.
          </p>
        </div>
        <SignInWays ways={ways} />
        <p className="text-xs text-muted-foreground">You can also sign in with a link sent to your email.</p>
      </section>
    </AppFrame>
  );
}
