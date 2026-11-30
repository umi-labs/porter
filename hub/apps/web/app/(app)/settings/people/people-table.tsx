"use client";
import { EllipsisIcon, PlusIcon } from "lucide-react";
import { useState, useTransition } from "react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Person } from "@/lib/people";
import { AccessSheet } from "./access-sheet";
import { deactivate, reactivate, resend, resetPassword, revoke } from "./actions";
import { DeleteSheet } from "./delete-sheet";
import { InviteSheet } from "./invite-sheet";

const initials = (s: string) =>
  s
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");

export function PeopleTable({
  people,
  projects,
  me,
  staffDomain,
}: {
  people: Person[];
  projects: { slug: string; name: string }[];
  me: string;
  staffDomain: string;
}) {
  const [q, setQ] = useState("");
  const [sheet, setSheet] = useState<{ email?: string; n: number } | null>(null);
  const [opens, setOpens] = useState(0);
  const openSheet = (email?: string) => {
    setOpens((n) => n + 1);
    setSheet({ email, n: opens + 1 });
  };
  const [pending, start] = useTransition();
  const [managing, setManaging] = useState<Extract<Person, { kind: "user" }> | null>(null);
  const [deleting, setDeleting] = useState<{ id: string; email: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = (fn: () => Promise<unknown>) =>
    start(async () => {
      setError(null);
      setNotice(null);
      try {
        await fn();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Something went wrong");
      }
    });
  const needle = q.trim().toLowerCase();
  const shown = people.filter(
    (p) =>
      !needle || p.email.includes(needle) || (p.kind === "user" && p.name.toLowerCase().includes(needle)),
  );

  return (
    <div className="animate-enter flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Input
          type="search"
          placeholder="Filter…"
          aria-label="Filter people"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="h-9 max-w-56"
        />
        <Button className="press" onClick={() => openSheet()}>
          <PlusIcon /> Invite person
        </Button>
      </div>
      {notice && (
        <p role="status" className="m-0 text-sm">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="m-0 text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="overflow-x-auto rounded-lg bg-card ring-1 ring-foreground/10" aria-busy={pending}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Memberships</TableHead>
              <TableHead className="w-10">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 && (
              <TableRow>
                <TableCell colSpan={4} className="py-6 text-center text-muted-foreground">
                  {people.length ? "Nobody matches that filter." : "No people yet."}
                </TableCell>
              </TableRow>
            )}
            {shown.map((p) =>
              p.kind === "invite" ? (
                <TableRow key={`i:${p.email}`}>
                  <TableCell>
                    <span className="flex items-center gap-2">
                      <Avatar className="size-7">
                        <AvatarFallback className="text-[10px]">{initials(p.email)}</AvatarFallback>
                      </Avatar>
                      <Badge variant="outline" className="border-dashed">
                        Invited
                      </Badge>
                    </span>
                  </TableCell>
                  <TableCell className="break-all">{p.email}</TableCell>
                  <TableCell>
                    <Chips
                      items={p.invites.map((i) => ({
                        key: i.slug,
                        label: `${i.project} · ${i.role}`,
                        faded: i.expiresAt < new Date(),
                      }))}
                    />
                  </TableCell>
                  <TableCell>
                    <RowMenu label={p.email}>
                      <DropdownMenuItem onClick={() => run(() => resend(p.email))}>
                        Resend invitation
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => openSheet(p.email)}>Add to project…</DropdownMenuItem>
                      <DropdownMenuSeparator />
                      {p.invites.map((i) => (
                        <DropdownMenuItem
                          key={i.id}
                          variant="destructive"
                          onClick={() => run(() => revoke(i.slug, i.id))}
                        >
                          Revoke for {i.project}
                        </DropdownMenuItem>
                      ))}
                    </RowMenu>
                  </TableCell>
                </TableRow>
              ) : (
                <TableRow key={p.id}>
                  <TableCell>
                    <span className="flex items-center gap-2">
                      <Avatar className="size-7">
                        <AvatarFallback className="text-[10px]">{initials(p.name || p.email)}</AvatarFallback>
                      </Avatar>
                      <span className="font-medium">{p.name}</span>
                      {p.staff && <Badge variant="outline">Staff</Badge>}
                      {p.twoFactor && <Badge variant="outline">2FA</Badge>}
                      {p.banned && <Badge variant="destructive">Deactivated</Badge>}
                    </span>
                  </TableCell>
                  <TableCell className="break-all">{p.email}</TableCell>
                  <TableCell>
                    {p.memberships.length ? (
                      <Chips
                        items={p.memberships.map((m) => ({ key: m.slug, label: `${m.project} · ${m.role}` }))}
                      />
                    ) : (
                      <span className="text-muted-foreground">No projects</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <RowMenu label={p.name || p.email}>
                      <DropdownMenuItem onClick={() => setManaging(p)}>Manage access…</DropdownMenuItem>
                      {p.id !== me && (
                        <>
                          <DropdownMenuSeparator />
                          {p.hasPassword && (
                            <DropdownMenuItem
                              onClick={() =>
                                run(async () => {
                                  await resetPassword(p.id);
                                  setNotice(`Password reset link sent to ${p.email}.`);
                                })
                              }
                            >
                              Reset password
                            </DropdownMenuItem>
                          )}
                          {p.banned ? (
                            <DropdownMenuItem onClick={() => run(() => reactivate(p.id))}>
                              Reactivate
                            </DropdownMenuItem>
                          ) : (
                            <DropdownMenuItem
                              variant="destructive"
                              onClick={() => run(() => deactivate(p.id))}
                            >
                              Deactivate
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuItem
                            variant="destructive"
                            onClick={() => setDeleting({ id: p.id, email: p.email })}
                          >
                            Delete
                          </DropdownMenuItem>
                        </>
                      )}
                    </RowMenu>
                  </TableCell>
                </TableRow>
              ),
            )}
          </TableBody>
        </Table>
      </div>
      <AccessSheet person={managing} projects={projects} onOpenChange={(o) => !o && setManaging(null)} />
      <DeleteSheet
        person={deleting}
        staffDomain={staffDomain}
        onOpenChange={(o) => !o && setDeleting(null)}
      />
      <InviteSheet
        key={sheet?.n ?? opens}
        open={sheet !== null}
        email={sheet?.email}
        projects={projects}
        onOpenChange={(o) => !o && setSheet(null)}
      />
    </div>
  );
}

function Chips({ items }: { items: { key: string; label: string; faded?: boolean }[] }) {
  return (
    <span className="flex flex-wrap gap-1">
      {items.map((i) => (
        <Badge
          key={i.key}
          variant="secondary"
          className={i.faded ? "opacity-60" : undefined}
          title={i.faded ? "Expired" : undefined}
        >
          {i.label}
        </Badge>
      ))}
    </span>
  );
}

function RowMenu({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="ghost" size="icon" className="press size-8" aria-label={`Actions for ${label}`} />
        }
      >
        <EllipsisIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-60">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
