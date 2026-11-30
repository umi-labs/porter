"use client";
import QRCode from "qrcode";
import { type FormEvent, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/utils";

type Setup = { uri: string; secret: string; qr: string; backupCodes: string[] };
const card = "animate-enter flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-foreground/10";

/** Turn two-factor on (password → scan → confirm a code) or off (password). Password accounts only. */
export function TwoFactorSection({ enabled }: { enabled: boolean }) {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fails, setFails] = useState(0);
  const [busy, setBusy] = useState(false);
  const fail = (m: string) => {
    setError(m);
    setFails((n) => n + 1);
  };

  const start = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const password = String(new FormData(e.currentTarget).get("password"));
    setBusy(true);
    setError(null);
    const { data, error: err } = await authClient.twoFactor.enable({ password, issuer: "Porter" });
    setBusy(false);
    if (err || !data || !("totpURI" in data)) return fail(err?.message ?? "Couldn't start setup");
    setSetup({
      uri: data.totpURI,
      secret: new URL(data.totpURI).searchParams.get("secret") ?? "",
      qr: await QRCode.toDataURL(data.totpURI, { margin: 1, width: 176 }),
      backupCodes: data.backupCodes,
    });
  };
  const confirm = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code")).replace(/\s+/g, "");
    setBusy(true);
    setError(null);
    const { error: err } = await authClient.twoFactor.verifyTotp({ code });
    setBusy(false);
    if (err) return fail(err.message ?? "That code didn't work");
    // A full reload so the layout (sidebar reminder) updates too, not just this page.
    window.location.reload();
  };
  const turnOff = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const password = String(new FormData(e.currentTarget).get("password"));
    setBusy(true);
    setError(null);
    const { error: err } = await authClient.twoFactor.disable({ password });
    setBusy(false);
    if (err) return fail(err.message ?? "Couldn't turn it off");
    window.location.reload();
  };
  const bad = !!error;
  const errorLine = error && (
    <p role="alert" className="m-0 text-sm text-destructive">
      {error}
    </p>
  );
  const shake = cn(bad && "animate-shake");

  return (
    <div id="two-factor" className={cn(card, "scroll-mt-20")}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="m-0 text-sm font-semibold">Two-factor authentication</h3>
        {enabled ? (
          <Badge variant="outline">On</Badge>
        ) : (
          <Badge variant="outline" className="border-dashed text-muted-foreground">
            Off
          </Badge>
        )}
      </div>
      <p className="m-0 text-sm text-muted-foreground">
        When you sign in with your password, Porter also asks for a code from an authenticator app.
      </p>

      {enabled ? (
        <form onSubmit={turnOff} className="flex flex-col gap-2">
          <Label htmlFor="tf-off-password">Password, to turn it off</Label>
          <Input
            key={fails}
            id="tf-off-password"
            name="password"
            type="password"
            required
            autoComplete="current-password"
            aria-invalid={bad || undefined}
            className={shake}
          />
          {errorLine}
          <Button type="submit" variant="outline" className="press self-start" disabled={busy}>
            Turn off
          </Button>
        </form>
      ) : setup ? (
        <form onSubmit={confirm} className="flex flex-col gap-3">
          <ol className="m-0 flex flex-col gap-3 pl-5 text-sm">
            <li>
              Scan this with your authenticator app (1Password, Google Authenticator, Authy…).
              <div className="mt-2 flex flex-wrap items-center gap-4">
                {/* biome-ignore lint/performance/noImgElement: a generated data: URL, not an optimisable asset */}
                <img
                  src={setup.qr}
                  alt="QR code for your authenticator app"
                  width={176}
                  height={176}
                  className="rounded-md bg-white p-1"
                />
                <span className="text-xs text-muted-foreground">
                  Can't scan? Enter this key:
                  <code className="mt-1 block break-all font-mono text-foreground">{setup.secret}</code>
                </span>
              </div>
            </li>
            <li>
              Save these backup codes somewhere safe. Each works once if you lose your phone.
              <pre className="mt-2 grid grid-cols-2 gap-x-6 rounded-md bg-muted p-3 font-mono text-xs">
                {setup.backupCodes.join("\n")}
              </pre>
            </li>
            <li className="flex flex-col gap-1.5">
              <Label htmlFor="tf-code">Enter the 6-digit code from the app</Label>
              <Input
                key={fails}
                id="tf-code"
                name="code"
                required
                inputMode="numeric"
                autoComplete="one-time-code"
                aria-invalid={bad || undefined}
                className={cn("max-w-40 font-mono tracking-widest", shake)}
              />
            </li>
          </ol>
          {errorLine}
          <Button type="submit" className="press self-start" disabled={busy}>
            {busy ? "Checking…" : "Turn on"}
          </Button>
        </form>
      ) : (
        <form onSubmit={start} className="flex flex-col gap-2">
          <Label htmlFor="tf-password">Password</Label>
          <Input
            key={fails}
            id="tf-password"
            name="password"
            type="password"
            required
            autoComplete="current-password"
            aria-invalid={bad || undefined}
            className={shake}
          />
          {errorLine}
          <Button type="submit" className="press self-start" disabled={busy}>
            {busy ? "Starting…" : "Set up two-factor"}
          </Button>
        </form>
      )}
    </div>
  );
}
