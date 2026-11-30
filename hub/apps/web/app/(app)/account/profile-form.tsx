"use client";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/utils";

type Msg = { ok?: string; error?: string } | null;
const card = "animate-enter flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-foreground/10";

function Note({ msg }: { msg: Msg }) {
  if (!msg) return null;
  return msg.error ? (
    <p role="alert" className="m-0 text-sm text-destructive">
      {msg.error}
    </p>
  ) : (
    <p role="status" className="m-0 text-sm text-muted-foreground">
      {msg.ok}
    </p>
  );
}

/** Name, email and (for password accounts) password, each saved on its own. */
export function ProfileForm({
  name,
  email,
  hasPassword,
}: {
  name: string;
  email: string;
  hasPassword: boolean;
}) {
  const router = useRouter();
  const [nameMsg, setNameMsg] = useState<Msg>(null);
  const [emailMsg, setEmailMsg] = useState<Msg>(null);
  const [pwMsg, setPwMsg] = useState<Msg>(null);
  const [pwFails, setPwFails] = useState(0);
  // Which field the last password error was about: the current one (wrong) or the new ones (mismatch).
  const [pwField, setPwField] = useState<"current" | "new">("new");
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (key: string, fn: () => Promise<Msg>, set: (m: Msg) => void) => {
    setBusy(key);
    set(null);
    try {
      set(await fn());
    } finally {
      setBusy(null);
    }
  };

  const saveName = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const next = String(new FormData(e.currentTarget).get("name")).trim();
    run(
      "name",
      async () => {
        const { error } = await authClient.updateUser({ name: next });
        if (error) return { error: error.message ?? "Couldn't save your name" };
        router.refresh();
        return { ok: "Saved." };
      },
      setNameMsg,
    );
  };
  const saveEmail = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const newEmail = String(new FormData(e.currentTarget).get("email")).trim();
    run(
      "email",
      async () => {
        const { error } = await authClient.changeEmail({ newEmail, callbackURL: "/account" });
        return error
          ? { error: error.message ?? "Couldn't change your email" }
          : { ok: `Check ${newEmail} and open the link to confirm. Your email stays ${email} until then.` };
      },
      setEmailMsg,
    );
  };
  const savePassword = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const next = String(f.get("new"));
    run(
      "pw",
      async () => {
        if (next !== String(f.get("confirm"))) {
          setPwField("new");
          setPwFails((n) => n + 1);
          return { error: "The two new passwords don't match." };
        }
        const { error } = await authClient.changePassword({
          currentPassword: String(f.get("current")),
          newPassword: next,
          revokeOtherSessions: true,
        });
        if (error) {
          setPwField(error.code === "INVALID_PASSWORD" ? "current" : "new");
          setPwFails((n) => n + 1);
          return { error: error.message ?? "Couldn't change your password" };
        }
        form.reset();
        return { ok: "Password changed. You've been signed out everywhere else." };
      },
      setPwMsg,
    );
  };
  const badCurrent = !!pwMsg?.error && pwField === "current";
  const badNew = !!pwMsg?.error && pwField === "new";

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={saveName} className={card}>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="name">Name</Label>
          <Input id="name" name="name" defaultValue={name} required maxLength={100} autoComplete="name" />
        </div>
        <Note msg={nameMsg} />
        <Button type="submit" variant="outline" className="press self-start" disabled={busy === "name"}>
          Save name
        </Button>
      </form>

      <form onSubmit={saveEmail} className={card}>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="email">Email</Label>
          <Input id="email" name="email" type="email" defaultValue={email} required autoComplete="email" />
          <p className="m-0 text-xs text-muted-foreground">
            We'll send a link to the new address to confirm it.
          </p>
        </div>
        <Note msg={emailMsg} />
        <Button type="submit" variant="outline" className="press self-start" disabled={busy === "email"}>
          Change email
        </Button>
      </form>

      {hasPassword && (
        <form onSubmit={savePassword} className={card}>
          <input type="text" name="username" autoComplete="username" defaultValue={email} hidden readOnly />
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="current">Current password</Label>
            <Input
              key={`c${badCurrent ? pwFails : 0}`}
              id="current"
              name="current"
              type="password"
              required
              autoComplete="current-password"
              aria-invalid={badCurrent || undefined}
              className={cn(badCurrent && "animate-shake")}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="new">New password</Label>
            <Input
              key={`n${badNew ? pwFails : 0}`}
              id="new"
              name="new"
              type="password"
              minLength={12}
              required
              autoComplete="new-password"
              aria-invalid={badNew || undefined}
              className={cn(badNew && "animate-shake")}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="confirm">Confirm new password</Label>
            <Input
              id="confirm"
              name="confirm"
              type="password"
              minLength={12}
              required
              autoComplete="new-password"
              aria-invalid={badNew || undefined}
            />
          </div>
          <Note msg={pwMsg} />
          <Button type="submit" variant="outline" className="press self-start" disabled={busy === "pw"}>
            Change password
          </Button>
        </form>
      )}
    </div>
  );
}
