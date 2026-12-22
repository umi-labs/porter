"use client";

import Link from "next/link";
import { type FormEvent, useState } from "react";
import { AuthCard } from "@/components/porter/auth-card";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/utils";

/** The second step of a password sign-in: a code from the authenticator app, or a backup code. */
export function TwoFactorForm() {
  const [backup, setBackup] = useState(false);
  const [message, setMessage] = useState("");
  const [failures, setFailures] = useState(0);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const code = String(f.get("code")).replace(/\s+/g, "");
    setBusy(true);
    const { error } = backup
      ? await authClient.twoFactor.verifyBackupCode({ code })
      : await authClient.twoFactor.verifyTotp({ code, trustDevice: f.get("trust") === "on" });
    setBusy(false);
    if (error) {
      setMessage(error.message ?? "That code didn't work.");
      setFailures((n) => n + 1);
    } else window.location.href = "/";
  }

  const bad = failures > 0 && !!message;
  return (
    <AuthCard
      title="Enter your code"
      description={
        backup
          ? "Use one of the backup codes you saved."
          : "Open your authenticator app and enter the 6-digit code."
      }
    >
      <form onSubmit={submit}>
        <FieldGroup className="gap-3">
          <Field data-invalid={bad || undefined}>
            <FieldLabel htmlFor="code">{backup ? "Backup code" : "Code"}</FieldLabel>
            <Input
              key={`${backup}-${failures}`}
              id="code"
              name="code"
              required
              autoFocus
              autoComplete="one-time-code"
              inputMode={backup ? "text" : "numeric"}
              aria-invalid={bad || undefined}
              className={cn("font-mono tracking-widest", bad && "animate-shake")}
            />
          </Field>
          {!backup && (
            <label className="flex min-h-8 cursor-pointer items-center gap-2.5 self-start text-sm text-muted-foreground hover:text-foreground pointer-coarse:min-h-11">
              <input type="checkbox" name="trust" className="size-4 accent-[var(--primary)]" />
              Trust this browser for 30 days
            </label>
          )}
          {message && (
            <p role="alert" className="m-0 text-sm text-destructive">
              {message}
            </p>
          )}
          <Button type="submit" size="lg" disabled={busy}>
            {busy ? "Checking…" : "Continue"}
          </Button>
        </FieldGroup>
      </form>
      <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm">
        <button
          type="button"
          className="inline-flex min-h-8 items-center rounded-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline pointer-coarse:min-h-11"
          onClick={() => {
            setBackup((b) => !b);
            setMessage("");
          }}
        >
          {backup ? "Use the app code instead" : "Use a backup code"}
        </button>
        <Link
          href="/sign-in"
          className="inline-flex min-h-8 items-center rounded-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline pointer-coarse:min-h-11"
        >
          Back to sign in
        </Link>
      </div>
    </AuthCard>
  );
}
