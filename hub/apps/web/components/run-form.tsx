"use client";
import { STAGES } from "@porter-hub/porter/stages";
import { CheckIcon, LockIcon, TriangleAlertIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { stageLabel } from "@/lib/issue-kinds";
import { cn } from "@/lib/utils";

type Stage = (typeof STAGES)[number];

/** The run API's refusals as sentences that say what to do next. */
export function runError(status: number, error?: string): string {
  if (status === 0) return "Couldn’t reach the hub. Check your connection and try again.";
  if (status === 401) return "Your session has ended. Sign in again, then start the run.";
  if (status === 403)
    return "You can’t start runs on this project. Ask an owner or developer to start it, or to give you access.";
  if (status === 409)
    return error
      ? `${error.replace(/\.?$/, ".")} Wait for the current run to finish (or cancel it), then try again.`
      : "Another run is already going. Wait for it to finish, or cancel it from its page, then try again.";
  if (status >= 500)
    return "The hub couldn’t queue the run. Try again in a moment; if it keeps failing, check the hub’s worker.";
  return error
    ? `${error.replace(/\.?$/, ".")} Change the run and try again.`
    : `The hub refused the run (${status}). Change the run and try again.`;
}

/**
 * Starts a run on the latest version. A dry run is the primary action; Apply is a guarded secondary (README,
 * "Apply"): it runs load on its own (the hub refuses "all" with apply) and needs the destination host typed out,
 * with paste disabled. `preset` pre-picks stages (the overview's "Re-run them").
 */
export function RunForm({
  slug,
  host,
  secrets = [],
  canSecrets = false,
  preset,
}: {
  slug: string;
  host: string | null;
  /** Run secrets the latest porter.toml names, with whether each is set. */
  secrets?: { name: string; where: string; optional: boolean; set: boolean }[];
  canSecrets?: boolean;
  preset?: Stage[];
}) {
  const router = useRouter();
  const [all, setAll] = useState(!preset?.length);
  const [stages, setStages] = useState<string[]>(preset ?? []);
  const [applying, setApplying] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const loads = all || stages.includes("load");
  const hostOk = !!host && confirm.trim().toLowerCase() === host.toLowerCase();
  const missing = secrets.filter((x) => !x.set && !x.optional);

  async function start(apply: boolean) {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/projects/${slug}/runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(
        apply
          ? { stages: ["load"], apply: true, confirm_host: confirm }
          : { stages: all ? "all" : stages, apply: false },
      ),
    }).catch(() => ({ ok: false, status: 0, json: async () => ({}) }));
    const body = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
    setBusy(false);
    if (res.ok && body.id) router.push(`/p/${slug}/runs/${body.id}`);
    else setError(runError(res.status, body.error));
  }

  const picked = all ? "All six stages" : stages.length ? `${stages.length} of 6 stages` : "No stages picked";
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        start(false);
      }}
      className="flex flex-col gap-4"
      aria-label="Start a run"
    >
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium">Stages</span>
        <RadioGroup
          value={all ? "all" : "pick"}
          onValueChange={(v) => setAll(v === "all")}
          className="flex flex-wrap gap-x-6 gap-y-0"
          aria-label="Stages"
        >
          <Label className="flex min-h-11 items-center gap-2 font-normal pointer-fine:min-h-9">
            <RadioGroupItem value="all" /> All stages
          </Label>
          <Label className="flex min-h-11 items-center gap-2 font-normal pointer-fine:min-h-9">
            <RadioGroupItem value="pick" /> Pick stages
          </Label>
        </RadioGroup>
        {!all && (
          <div className="flex flex-wrap gap-x-5 rounded-md bg-muted/40 px-3">
            {STAGES.map((s) => (
              <Label key={s} className="flex min-h-11 items-center gap-2 font-normal pointer-fine:min-h-9">
                <Checkbox
                  checked={stages.includes(s)}
                  onCheckedChange={(on) =>
                    setStages(
                      on
                        ? STAGES.filter((x) => x === s || stages.includes(x))
                        : stages.filter((x) => x !== s),
                    )
                  }
                />
                {stageLabel(s)}
              </Label>
            ))}
          </div>
        )}
      </div>

      {secrets.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground">Run secrets</span>
          {secrets.map((x) => (
            <span
              key={x.name}
              title={`Named at ${x.where}`}
              className={cn(
                "inline-flex min-h-7 items-center gap-1.5 rounded-md border px-2",
                x.set
                  ? ""
                  : x.optional
                    ? "border-dashed text-muted-foreground"
                    : "border-warn/50 bg-warn-soft text-warn",
              )}
            >
              {x.set ? (
                <CheckIcon className="size-3.5" aria-hidden="true" />
              ) : (
                <TriangleAlertIcon className="size-3.5" aria-hidden="true" />
              )}
              <span className="font-mono">{x.name}</span>
              {x.set ? "set" : x.optional ? "optional" : "not set"}
            </span>
          ))}
          {missing.length > 0 && !canSecrets && (
            <span className="text-muted-foreground">Ask a project owner or developer to add them.</span>
          )}
          {missing.length > 0 && canSecrets && (
            <Link
              href={`/p/${slug}/settings?tab=secrets`}
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              Add in Settings
            </Link>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busy || (!all && !stages.length)} className="press">
          {busy && !applying ? "Queueing…" : loads ? "Start dry run" : "Start run"}
        </Button>
        {!applying && (
          <Button
            type="button"
            variant="outline"
            className="press border-dashed"
            onClick={() => {
              setApplying(true);
              setError(null);
            }}
          >
            <LockIcon data-icon="inline-start" aria-hidden="true" />
            Apply load…
          </Button>
        )}
        <span className="text-xs text-muted-foreground">
          {picked}
          {loads ? ". Load writes nothing in a dry run." : "."}
        </span>
      </div>

      {applying && (
        <div className="animate-enter flex flex-col gap-3 rounded-md border border-dashed p-4">
          <div className="flex flex-col gap-1">
            <span className="flex items-center gap-2 font-semibold">
              <LockIcon className="size-4" aria-hidden="true" /> Apply: write to the new site
            </span>
            <FieldDescription>
              Runs load on its own and writes to the destination. The hub refuses it unless the latest dry run
              is fresh and this version has no open errors.
            </FieldDescription>
          </div>
          {host ? (
            <Field>
              <FieldLabel htmlFor="confirm-host" className="font-normal">
                <span>
                  Type <code className="font-mono text-xs">{host}</code> to confirm
                </span>
              </FieldLabel>
              <Input
                id="confirm-host"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                onPaste={(e) => e.preventDefault()}
                autoComplete="off"
                spellCheck={false}
                className="max-w-sm font-mono"
              />
            </Field>
          ) : (
            <p className="m-0 text-err">
              porter.toml has no destination URL, so there is nothing to apply to. Add{" "}
              <code>[destination] url</code> in Setup.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              autoFocus
              onClick={() => {
                setApplying(false);
                setConfirm("");
                setError(null);
              }}
              className="press"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy || !hostOk}
              onClick={() => start(true)}
              className="press"
            >
              {busy ? "Queueing…" : host ? `Apply to ${host}` : "Apply"}
            </Button>
          </div>
        </div>
      )}
      {error && <FieldError>{error}</FieldError>}
    </form>
  );
}
