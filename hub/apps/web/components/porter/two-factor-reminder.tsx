"use client";
import { ShieldCheckIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const KEY = "porter:2fa-reminder-dismissed";
/** Set once the card has been seen this session, so it only animates in the first time, not on every page. */
const SEEN = "porter:2fa-reminder-seen";
const SNOOZE_MS = 30 * 86_400_000;

/** A small sidebar card nudging password accounts to turn on two-factor. Dismissed per browser for 30 days. */
export function TwoFactorReminder() {
  // Starts hidden and decides after mount, so a dismissed card never flashes in.
  const [show, setShow] = useState(false);
  const [enter, setEnter] = useState(false);
  useEffect(() => {
    try {
      const at = Number(localStorage.getItem(KEY) ?? 0);
      setShow(!at || Date.now() - at > SNOOZE_MS);
      setEnter(!sessionStorage.getItem(SEEN));
      sessionStorage.setItem(SEEN, "1");
    } catch {
      setShow(true);
    }
  }, []);
  if (!show) return null;
  const dismiss = () => {
    setShow(false);
    try {
      localStorage.setItem(KEY, String(Date.now()));
    } catch {}
  };
  return (
    <div
      className={cn(
        "relative flex flex-col gap-2 rounded-lg bg-card p-3 text-sm ring-1 ring-foreground/10 group-data-[collapsible=icon]:hidden",
        enter && "animate-enter",
      )}
    >
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss for now"
        className="press absolute top-1.5 right-1.5 flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-11"
      >
        <XIcon className="size-3.5" />
      </button>
      <p className="m-0 flex items-center gap-1.5 pr-6 font-semibold">
        <ShieldCheckIcon className="size-4 text-primary" aria-hidden="true" />
        Turn on two-factor
      </p>
      <p className="m-0 text-xs text-muted-foreground">
        Add a code from your phone when you sign in with your password.
      </p>
      <Button
        size="sm"
        className="press w-full"
        nativeButton={false}
        render={<Link href="/account#two-factor" />}
      >
        Set it up
      </Button>
    </div>
  );
}
