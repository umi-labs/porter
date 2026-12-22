"use client";
import { useActionState, useEffect, useState, useTransition } from "react";
import { ConfirmAction } from "@/components/porter/confirm-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { invite, removeMember, resend, revoke, setRole } from "./actions";
import { MEMBER_COLS } from "./columns";

export const ROLES = ["owner", "developer", "viewer", "client"] as const;
const ROLE_HINT: Record<string, string> = {
  owner: "everything, including members and settings",
  developer: "runs, setup, issues and share links",
  viewer: "reads everything, changes nothing",
  client: "overview, reports and uploads only",
};
const row = "flex flex-wrap items-center gap-x-3 gap-y-2 border-t px-4 py-3";

type Member = { userId: string; name: string; email: string; role: string };

/**
 * One member. The role applies as soon as it's picked, with Undo; Remove asks first, naming them. The last
 * owner can't be demoted or removed (the server refuses too), so neither is offered.
 */
export function MemberRow({
  slug,
  m,
  me,
  lastOwner,
}: {
  slug: string;
  m: Member;
  me: boolean;
  lastOwner: boolean;
}) {
  const [role, setLocal] = useState(m.role);
  const [note, setNote] = useState<{ text: string; undo?: string; error?: boolean } | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => setLocal(m.role), [m.role]);
  const apply = (next: string, prev: string, undoing = false) =>
    start(async () => {
      setLocal(next);
      const r = await setRole(slug, m.userId, next).catch(() => ({ error: "The hub didn’t answer" }));
      if (r.error) {
        setLocal(prev);
        setNote({ text: `Couldn’t change the role: ${r.error.replace(/\.$/, "")}.`, error: true });
      } else setNote(undoing ? null : { text: `Now ${next}.`, undo: prev });
    });
  const who = me ? "yourself" : m.name || m.email;
  return (
    <li className={cn(row, MEMBER_COLS)}>
      <span className="w-full font-medium break-words">
        {m.name || m.email}
        {me && <span className="font-normal text-muted-foreground"> (you)</span>}
      </span>
      <span className="w-full break-all text-muted-foreground">{m.email}</span>
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        <NativeSelect
          value={role}
          disabled={pending || lastOwner}
          title={lastOwner ? "A project needs at least one owner" : ROLE_HINT[role]}
          aria-label={`Role for ${m.name || m.email}`}
          onChange={(e) => apply(e.target.value, role)}
        >
          {ROLES.map((r) => (
            <NativeSelectOption key={r} value={r}>
              {r}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        {note ? (
          <span
            role={note.error ? "alert" : "status"}
            className={cn("animate-enter text-sm", note.error ? "text-destructive" : "text-muted-foreground")}
          >
            {note.text}
            {note.undo && (
              <Button
                type="button"
                variant="link"
                className="ml-1 h-auto px-1 py-0"
                onClick={() => apply(note.undo as string, role, true)}
              >
                Undo
              </Button>
            )}
          </span>
        ) : (
          <span className="inline-block text-muted-foreground first-letter:uppercase">{ROLE_HINT[role]}</span>
        )}
      </span>
      <span className="flex justify-end">
        {lastOwner ? (
          <span className="text-xs text-muted-foreground">Only owner</span>
        ) : (
          <ConfirmAction
            label="Remove"
            question={me ? "Remove yourself? You’ll lose access." : `Remove ${who} from this project?`}
            confirm={me ? "Remove me" : "Remove"}
            action={() => removeMember(slug, m.userId)}
          />
        )}
      </span>
    </li>
  );
}

export function InvitationRow({
  slug,
  i,
}: {
  slug: string;
  i: { id: string; email: string; role: string; expiresAt: Date };
}) {
  const [sent, setSent] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <li className={row}>
      <span className="flex min-w-[200px] flex-1 flex-col">
        <span className="font-medium break-all">{i.email}</span>
        <span className="text-xs text-muted-foreground" title={fmtDateTime(i.expiresAt)}>
          Invited as {i.role} · expires {fmtDate(i.expiresAt)}
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-2">
        {sent && (
          <span role="status" className="animate-enter text-sm text-muted-foreground">
            {sent}
          </span>
        )}
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await resend(slug, i.email).catch(() => ({ error: "The hub didn’t answer" }));
              setSent(r.error ? `Couldn’t resend: ${r.error.replace(/\.$/, "")}.` : "Sent again.");
            })
          }
        >
          {pending ? "Sending…" : "Resend"}
        </Button>
        <ConfirmAction
          label="Revoke"
          question={`Revoke the invitation to ${i.email}?`}
          confirm="Revoke"
          action={() => revoke(slug, i.id)}
        />
      </span>
    </li>
  );
}

type InviteState = { error?: string; sent?: string; email?: string; at?: number } | null;

export function InviteForm({ slug }: { slug: string }) {
  const [state, action, pending] = useActionState<InviteState, FormData>(invite.bind(null, slug), null);
  const bad = !!state?.error;
  return (
    <form action={action} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-0 flex-[1_1_260px] flex-col gap-1.5">
          <Label htmlFor="invite-email">Email</Label>
          <Input
            id="invite-email"
            name="email"
            type="email"
            autoComplete="off"
            placeholder="name@company.com"
            required
            aria-invalid={bad || undefined}
            aria-describedby={bad ? "invite-error" : undefined}
            // A refused address comes back to fix (and shakes); a sent one clears.
            key={state?.at}
            defaultValue={state?.error ? state.email : ""}
            className={cn(bad && "animate-shake")}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="invite-role">Role</Label>
          <NativeSelect id="invite-role" name="role" defaultValue="client">
            {ROLES.map((r) => (
              <NativeSelectOption key={r} value={r}>
                {r}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <Button type="submit" disabled={pending}>
          {pending ? "Inviting…" : "Invite"}
        </Button>
      </div>
      {state?.error && (
        <p id="invite-error" role="alert" className="m-0 text-sm text-destructive">
          {state.error.replace(/\.$/, "")}. Check the address and try again.
        </p>
      )}
      {state?.sent && (
        <p role="status" className="m-0 text-sm text-muted-foreground">
          Invited {state.sent}. The invitation lasts 7 days.
        </p>
      )}
    </form>
  );
}
