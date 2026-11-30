"use client";

import Link from "next/link";
import { type FormEvent, useState } from "react";
import { AuthCard } from "@/components/porter/auth-card";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/utils";

/** The page a reset email links to: choose a new password, then sign in with it. */
export function ResetForm({ token, invalid }: { token: string; invalid: boolean }) {
  const [message, setMessage] = useState("");
  const [done, setDone] = useState(false);
  const [failures, setFailures] = useState(0);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const password = String(f.get("password"));
    if (password !== String(f.get("confirm"))) {
      setMessage("The two passwords don't match.");
      setFailures((n) => n + 1);
      return;
    }
    const { error } = await authClient.resetPassword({ newPassword: password, token });
    if (error) {
      setMessage(error.message ?? "That didn't work. Ask for a new link.");
      setFailures((n) => n + 1);
    } else setDone(true);
  }

  if (invalid)
    return (
      <AuthCard title="This link has expired" description="Reset links last an hour and work once.">
        <Button
          size="lg"
          className="press h-10 w-full"
          nativeButton={false}
          render={<Link href="/sign-in" />}
        >
          Back to sign in
        </Button>
      </AuthCard>
    );
  if (done)
    return (
      <AuthCard title="Password changed" description="Sign in with your new password.">
        <Button
          size="lg"
          className="press h-10 w-full"
          nativeButton={false}
          render={<Link href="/sign-in" />}
        >
          Sign in
        </Button>
      </AuthCard>
    );
  const bad = failures > 0 && !!message;
  return (
    <AuthCard title="Choose a new password" description="At least 12 characters.">
      <form onSubmit={submit}>
        <FieldGroup className="gap-3">
          <Field data-invalid={bad || undefined}>
            <FieldLabel htmlFor="password">New password</FieldLabel>
            <Input
              key={failures}
              id="password"
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={12}
              required
              aria-invalid={bad || undefined}
              className={cn("h-9", bad && "animate-shake")}
            />
          </Field>
          <Field data-invalid={bad || undefined}>
            <FieldLabel htmlFor="confirm">Confirm it</FieldLabel>
            <Input
              id="confirm"
              name="confirm"
              type="password"
              autoComplete="new-password"
              minLength={12}
              required
              aria-invalid={bad || undefined}
              className="h-9"
            />
          </Field>
          {message && (
            <p role="alert" className="m-0 text-sm text-destructive">
              {message}
            </p>
          )}
          <Button type="submit" size="lg" className="press h-10">
            Save password
          </Button>
        </FieldGroup>
      </form>
    </AuthCard>
  );
}
