"use client";
import { applySetup } from "@porter-hub/porter/config";
import { type Setup, SOURCES, siteRoot } from "@porter-hub/porter/sources";
import { CheckIcon, LockIcon } from "lucide-react";
import Link from "next/link";
import { type ReactNode, startTransition, useActionState, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { save, saveRaw } from "./actions";

type Upload = { id: string; filename: string };
type State = { saved?: number; error?: string } | null;
type Mode = "form" | "toml";

const prose = "max-w-[75ch]";

/**
 * The project's porter.toml, edited one of two ways with one Save: the form (which re-writes porter.toml, keeping
 * what it doesn't show) or the text itself (saved exactly as typed). Beside the form, when there's room, a live
 * preview of the porter.toml it will write, with its changes marked.
 */
export function SetupEditor({
  slug,
  projectName,
  toml,
  current,
  uploads,
  hasSanityToken,
  hasPayloadKey,
  hasWpLogin,
  tokenEnv,
  keyEnv,
  hasComments,
  version,
  justSaved,
}: {
  slug: string;
  projectName: string;
  /** The latest version's porter.toml, or null before the first. */
  toml: string | null;
  current: Setup | null;
  uploads: Upload[];
  hasSanityToken: boolean;
  hasPayloadKey: boolean;
  hasWpLogin: boolean;
  /** The run-secret names porter.toml gives the Sanity token and the Payload key. */
  tokenEnv: string;
  keyEnv: string;
  /** The current porter.toml has comments, which saving the form drops. */
  hasComments: boolean;
  version: number | null;
  /** The latest version was saved moments ago (this editor remounts on a new version, losing its own state). */
  justSaved?: boolean;
}) {
  const next = (version ?? 0) + 1;
  const [mode, setMode] = useState<Mode>("form");
  const [formState, formAction, formPending] = useActionState<State, FormData>(save.bind(null, slug), null);
  const [rawState, rawAction, rawPending] = useActionState<State, FormData>(saveRaw.bind(null, slug), null);

  // The form, controlled so the preview can follow it.
  const [adapter, setAdapter] = useState(current?.adapter || SOURCES[0].adapter);
  const source = SOURCES.find((s) => s.adapter === adapter) ?? SOURCES[0];
  const runnable = (a: string) =>
    (SOURCES.find((x) => x.adapter === a) ?? SOURCES[0]).ways.filter((w) => w.input !== "local-only");
  const [kinds, setKinds] = useState<string[]>(() => {
    const ok = runnable(adapter).map((w) => w.kind);
    const had = (current?.kinds ?? []).filter((k) => ok.includes(k));
    return had.length ? had : [ok[0]];
  });
  const [upload, setUpload] = useState(current?.upload ?? uploads[0]?.id ?? "");
  const [restUrl, setRestUrl] = useState(current?.url ?? "");
  const [projectId, setProjectId] = useState(current?.projectId ?? "");
  const [dataset, setDataset] = useState(current?.dataset ?? "production");
  const [siteUrl, setSiteUrl] = useState(current?.siteUrl ?? "");
  const [destUrl, setDestUrl] = useState(current?.destUrl ?? "");
  const on = (input: string) => source.ways.some((w) => w.input === input && kinds.includes(w.kind));
  const labelOf = (input: string) => source.ways.find((w) => w.input === input)?.label ?? "";

  const setup: Setup = {
    adapter,
    kinds,
    upload: on("upload") ? upload || undefined : undefined,
    url: on("url") ? restUrl || undefined : undefined,
    projectId: on("sanity-api") ? projectId || undefined : undefined,
    dataset: on("sanity-api") ? dataset || undefined : undefined,
    siteUrl: on("site") ? siteUrl || undefined : undefined,
    destUrl: destUrl || undefined,
  };
  const key = JSON.stringify(setup);
  const uploadName = uploads.find((u) => u.id === setup.upload)?.filename;
  // What the form writes now, and what it would write untouched: lines in the first but not the second changed.
  const preview = useMemo(() => {
    try {
      return { text: applySetup(toml, projectName, JSON.parse(key) as Setup, uploadName), error: null };
    } catch (e) {
      return { text: null, error: (e as Error).message };
    }
  }, [toml, projectName, key, uploadName]);
  const [initialKey] = useState(key);
  const formDirty = key !== initialKey;
  const baseLines = useMemo(() => {
    try {
      return new Set(applySetup(toml, projectName, JSON.parse(initialKey) as Setup, uploadName).split("\n"));
    } catch {
      return new Set<string>();
    }
  }, [toml, projectName, initialKey, uploadName]);

  // porter.toml as text.
  const [text, setText] = useState(toml ?? "");
  const [carried, setCarried] = useState(false);
  const rawDirty = text !== (toml ?? "");

  function pickSource(a: string) {
    setAdapter(a);
    setKinds([runnable(a)[0].kind]);
  }
  function toggle(kind: string, checked: boolean) {
    const way = source.ways.find((w) => w.kind === kind);
    // One uploaded file at a time: ticking another upload way swaps it in.
    const rest = kinds.filter(
      (k) =>
        k !== kind && !(way?.input === "upload" && source.ways.find((w) => w.kind === k)?.input === "upload"),
    );
    setKinds(checked ? [...rest, kind] : rest);
    if (checked && way?.input === "site" && !siteUrl && restUrl) setSiteUrl(siteRoot(restUrl));
  }
  function switchTo(m: Mode) {
    // The form's unsaved changes carry over into the text, so editing goes on from there.
    if (m === "toml" && formDirty && !rawDirty && preview.text) {
      setText(preview.text);
      setCarried(true);
    }
    setMode(m);
  }

  const state = mode === "form" ? formState : rawState;
  const pending = formPending || rawPending;
  const canSave = mode === "form" ? kinds.length > 0 && !pending : rawDirty && !pending;
  const cards = "grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-2.5";

  return (
    <div className="@container flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        {/* biome-ignore lint/a11y/useSemanticElements: a two-button switch, not a form fieldset */}
        <div role="group" aria-label="Edit with" className="inline-flex rounded-lg bg-muted p-1">
          {(
            [
              ["form", "Form"],
              ["toml", "porter.toml"],
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              disabled={m === "form" && mode === "toml" && rawDirty}
              title={
                m === "form" && mode === "toml" && rawDirty
                  ? "Save or discard your porter.toml changes first"
                  : undefined
              }
              onClick={() => switchTo(m)}
              className={cn(
                "min-h-8 rounded-md px-3 text-sm font-medium text-muted-foreground transition-[color,background-color,scale] duration-150 ease-out hover:text-foreground active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:min-h-11 motion-reduce:active:scale-100",
                mode === m && "bg-background text-foreground shadow-sm",
                m === "toml" && "font-mono text-xs",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <span className={cn("text-sm text-muted-foreground", prose)}>
          {mode === "form"
            ? "The form re-writes porter.toml. Mapping, tidy rules and settings it doesn’t show are kept."
            : "Saved exactly as typed, comments included."}
        </span>
      </div>

      <div
        className={cn(
          "grid items-start gap-8",
          mode === "form" && "@min-[1100px]:grid-cols-[minmax(0,44rem)_minmax(0,1fr)]",
        )}
      >
        <div className="flex min-w-0 flex-col gap-6">
          <form
            id="setup-form"
            hidden={mode !== "form"}
            // Not `action={action}`: React resets a form after an action, and that resets the radio and checkbox
            // groups' hidden inputs out of step with their state (a click then appears to do nothing).
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              startTransition(() => formAction(data));
            }}
            className="flex flex-col gap-8"
          >
            {/* Submitted from state, so what's sent is what's shown. */}
            <input type="hidden" name="adapter" value={adapter} />
            <input type="hidden" name="kinds" value={kinds.join(",")} />
            <section aria-labelledby="setup-source" className="flex flex-col gap-5">
              <h2 id="setup-source" className="m-0 text-base font-semibold">
                Source
              </h2>
              <FieldSet>
                <FieldLegend className="sr-only">Where the content comes from</FieldLegend>
                <RadioGroup value={adapter} onValueChange={(v) => pickSource(String(v))} className={cards}>
                  {SOURCES.map((s) => (
                    <FieldLabel key={s.adapter} htmlFor={`src-${s.adapter}`}>
                      <Field orientation="horizontal">
                        <RadioGroupItem value={s.adapter} id={`src-${s.adapter}`} />
                        <FieldContent>
                          <FieldTitle>{s.label}</FieldTitle>
                        </FieldContent>
                      </Field>
                    </FieldLabel>
                  ))}
                </RadioGroup>
              </FieldSet>

              <FieldSet>
                <FieldLegend variant="label" className="text-sm">
                  How porter reads it
                </FieldLegend>
                <FieldDescription className={prose}>
                  Tick every way in you have. Porter combines them.
                </FieldDescription>
                <div className={cards}>
                  {source.ways.map((w) =>
                    w.input === "local-only" ? (
                      <div key={w.kind} className="flex gap-2.5 rounded-lg border border-dashed p-2.5">
                        <LockIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                        <FieldContent>
                          <FieldTitle>{w.label}</FieldTitle>
                          <FieldDescription>
                            Local only. Upload it under <Link href={`/p/${slug}/uploads`}>Uploads</Link>, then
                            run <code>porter hub uploads get &lt;id&gt;</code> and a <code>wp-db</code>{" "}
                            connector on your machine, and push.
                          </FieldDescription>
                        </FieldContent>
                      </div>
                    ) : (
                      <FieldLabel key={w.kind} htmlFor={`way-${w.kind}`}>
                        <Field orientation="horizontal">
                          <Checkbox
                            id={`way-${w.kind}`}
                            checked={kinds.includes(w.kind)}
                            onCheckedChange={(c) => toggle(w.kind, c)}
                          />
                          <FieldContent>
                            <FieldTitle>{w.label}</FieldTitle>
                            <FieldDescription>{w.hint}</FieldDescription>
                          </FieldContent>
                        </Field>
                      </FieldLabel>
                    ),
                  )}
                </div>
                {!kinds.length && (
                  <FieldError>Tick at least one way in: porter needs somewhere to read from.</FieldError>
                )}
              </FieldSet>

              {on("upload") && (
                <WaySection title={labelOf("upload")}>
                  <Field className="max-w-md">
                    <FieldLabel htmlFor="setup-upload">File</FieldLabel>
                    {uploads.length ? (
                      <NativeSelect
                        id="setup-upload"
                        name="upload"
                        value={upload}
                        onChange={(e) => setUpload(e.target.value)}
                        required
                      >
                        {uploads.map((u) => (
                          <NativeSelectOption key={u.id} value={u.id}>
                            {u.filename}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>
                    ) : (
                      <FieldDescription>
                        No finished uploads yet. Add the file under{" "}
                        <Link href={`/p/${slug}/uploads`}>Uploads</Link>, then come back.
                      </FieldDescription>
                    )}
                  </Field>
                </WaySection>
              )}
              {on("url") && (
                <WaySection title={labelOf("url")}>
                  <Field className="max-w-lg">
                    <FieldLabel htmlFor="setup-url">Site or REST API URL</FieldLabel>
                    <Input
                      id="setup-url"
                      name="url"
                      type="url"
                      required
                      value={restUrl}
                      onChange={(e) => setRestUrl(e.target.value)}
                      placeholder="https://example.com"
                    />
                    <FieldDescription>The site’s address, or any /wp-json/ URL on it.</FieldDescription>
                  </Field>
                  <FieldSet>
                    <FieldLegend variant="label" className="text-sm">
                      WordPress login (optional)
                    </FieldLegend>
                    <FieldDescription className={prose}>
                      Without one, porter sees published content only: no drafts, menus, settings or user
                      details. Use an application password (Users → Profile → Application Passwords), not the
                      account password. Kept encrypted as run secrets.
                    </FieldDescription>
                    <div className="flex flex-wrap gap-3">
                      <Field className="w-full max-w-60">
                        <FieldLabel htmlFor="setup-wpuser">Username</FieldLabel>
                        <Input
                          id="setup-wpuser"
                          name="wpUser"
                          autoComplete="off"
                          placeholder={hasWpLogin ? "Saved; type to replace" : ""}
                        />
                      </Field>
                      <Field className="w-full max-w-72">
                        <FieldLabel htmlFor="setup-wppass">Application password</FieldLabel>
                        <Input
                          id="setup-wppass"
                          name="wpPassword"
                          type="password"
                          autoComplete="off"
                          placeholder={hasWpLogin ? "Saved; type to replace" : ""}
                        />
                      </Field>
                    </div>
                  </FieldSet>
                </WaySection>
              )}
              {on("sanity-api") && (
                <WaySection title={labelOf("sanity-api")}>
                  <div className="flex flex-wrap gap-3">
                    <Field className="w-full max-w-48">
                      <FieldLabel htmlFor="setup-pid">Project id</FieldLabel>
                      <Input
                        id="setup-pid"
                        name="projectId"
                        required
                        value={projectId}
                        onChange={(e) => setProjectId(e.target.value)}
                        className="font-mono"
                      />
                    </Field>
                    <Field className="w-full max-w-48">
                      <FieldLabel htmlFor="setup-ds">Dataset</FieldLabel>
                      <Input
                        id="setup-ds"
                        name="dataset"
                        required
                        value={dataset}
                        onChange={(e) => setDataset(e.target.value)}
                        className="font-mono"
                      />
                    </Field>
                  </div>
                  <Field className="max-w-md">
                    <FieldLabel htmlFor="setup-token">Read token</FieldLabel>
                    <Input
                      id="setup-token"
                      name="sanityToken"
                      type="password"
                      autoComplete="off"
                      required={!hasSanityToken}
                      placeholder={hasSanityToken ? "Saved; type to replace" : ""}
                    />
                    <FieldDescription>
                      Kept encrypted as the run secret <code>{tokenEnv}</code>, never in porter.toml.
                    </FieldDescription>
                  </Field>
                </WaySection>
              )}
              {on("site") && (
                <WaySection title={labelOf("site")}>
                  <Field className="max-w-lg">
                    <FieldLabel htmlFor="setup-site">Live site URL</FieldLabel>
                    <Input
                      id="setup-site"
                      name="siteUrl"
                      type="url"
                      required
                      value={siteUrl}
                      onChange={(e) => setSiteUrl(e.target.value)}
                      onBlur={() => siteUrl && setSiteUrl(siteRoot(siteUrl))}
                      placeholder="https://www.example.com"
                    />
                    <FieldDescription className={prose}>
                      The site’s home page. Porter crawls it for URLs and media, and checks the old URLs after
                      loading.
                    </FieldDescription>
                  </Field>
                </WaySection>
              )}
            </section>

            <section aria-labelledby="setup-dest-h" className="flex flex-col gap-4">
              <div className="flex flex-col gap-1">
                <h2 id="setup-dest-h" className="m-0 text-base font-semibold">
                  Destination: Payload
                </h2>
                <p className={cn("m-0 text-sm text-muted-foreground", prose)}>
                  Needed for schema check, load and verify. Without it, runs stop after normalise.
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <Field className="w-full max-w-sm">
                  <FieldLabel htmlFor="setup-dest">Payload URL</FieldLabel>
                  <Input
                    id="setup-dest"
                    name="destUrl"
                    type="url"
                    value={destUrl}
                    onChange={(e) => setDestUrl(e.target.value)}
                    placeholder="https://cms.example.com"
                  />
                </Field>
                <Field className="w-full max-w-72">
                  <FieldLabel htmlFor="setup-key">API key</FieldLabel>
                  <Input
                    id="setup-key"
                    name="payloadKey"
                    type="password"
                    autoComplete="off"
                    placeholder={hasPayloadKey ? "Saved; type to replace" : ""}
                  />
                  <FieldDescription>
                    Run secret <code>{keyEnv}</code>
                    {hasPayloadKey ? ", set" : ", not set yet"}.
                  </FieldDescription>
                </Field>
              </div>
            </section>
          </form>

          {mode === "toml" && (
            <form
              id="setup-toml"
              action={rawAction}
              className="flex max-w-[110ch] flex-col gap-2"
              onSubmit={() => setCarried(false)}
            >
              <label htmlFor="setup-toml-text" className="text-sm font-medium">
                porter.toml
              </label>
              <Textarea
                id="setup-toml-text"
                name="toml"
                value={text}
                onChange={(e) => setText(e.target.value)}
                spellCheck={false}
                autoComplete="off"
                rows={Math.min(36, Math.max(12, text.split("\n").length + 1))}
                className="max-h-[70vh] overflow-auto font-mono text-xs leading-5"
              />
              <FieldDescription className={prose}>
                {carried && "Started from the form’s unsaved changes. "}It must be valid TOML; porter checks
                the rest when it runs. Put secrets in run secrets and name them with <code>*_env</code> keys.
              </FieldDescription>
            </form>
          )}

          <div className="flex flex-col gap-2 border-t pt-4">
            {mode === "form" && hasComments && (
              <p className={cn("m-0 text-sm text-warn", prose)}>
                v{version}’s porter.toml has comments, and saving the form drops them (v{version} keeps the
                original). To keep them,{" "}
                <button
                  type="button"
                  onClick={() => switchTo("toml")}
                  className="font-medium underline underline-offset-4 hover:text-foreground"
                >
                  edit porter.toml
                </button>{" "}
                instead.
              </p>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" form={mode === "form" ? "setup-form" : "setup-toml"} disabled={!canSave}>
                {pending ? "Saving…" : `Save as v${next}`}
              </Button>
              {mode === "toml" && rawDirty && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setText(toml ?? "");
                    setCarried(false);
                  }}
                >
                  Discard changes
                </Button>
              )}
              {(state?.saved != null || (justSaved && !formDirty && !rawDirty)) && (
                <span role="status" className="animate-enter text-sm text-muted-foreground">
                  Saved as v{state?.saved ?? version}.{" "}
                  <Link
                    href={`/p/${slug}#runs`}
                    className="font-medium text-primary underline-offset-4 hover:underline"
                  >
                    Run it from the overview
                  </Link>
                </span>
              )}
              {state?.saved == null && !justSaved && version != null && (
                <span className="text-sm text-muted-foreground">v{version} stays as it was.</span>
              )}
            </div>
            {state?.error && (
              <FieldError className={prose}>
                Couldn’t save: {state.error.replace(/\.$/, "")}. Fix it and save again.
              </FieldError>
            )}
          </div>
        </div>

        {mode === "form" && (
          <aside
            aria-labelledby="setup-preview"
            className="sticky top-[4.5rem] hidden min-w-0 flex-col overflow-hidden rounded-lg ring-1 ring-foreground/10 @min-[1100px]:flex"
          >
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 bg-card px-4 py-3">
              <h2 id="setup-preview" className="m-0 font-mono text-sm font-semibold">
                porter.toml
              </h2>
              <span className="text-xs text-muted-foreground">
                {formDirty ? `What saving writes as v${next}; changes are marked.` : `As the form writes it.`}
              </span>
            </div>
            <pre className="m-0 max-h-[calc(100dvh-10rem)] overflow-auto bg-neutral-950 py-3 font-mono text-xs leading-5 text-neutral-300">
              {preview.text == null ? (
                <span className="block px-4 text-amber-300">
                  The current porter.toml doesn’t parse ({preview.error}), so the form can’t show what it
                  would write. Fix it in porter.toml.
                </span>
              ) : (
                preview.text.split("\n").map((l, i) => {
                  const changed = formDirty && l.trim() !== "" && !baseLines.has(l);
                  return (
                    <span
                      // biome-ignore lint/suspicious/noArrayIndexKey: lines of a generated file
                      key={i}
                      className={cn(
                        "block px-4 whitespace-pre-wrap break-all",
                        changed && "bg-primary/15 text-orange-200",
                      )}
                    >
                      {changed && <span className="sr-only">Changed: </span>}
                      {l || " "}
                    </span>
                  );
                })
              )}
            </pre>
          </aside>
        )}
      </div>
    </div>
  );
}

/** The details one ticked way in needs, boxed and titled so it's clear which way they belong to. */
function WaySection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section
      aria-label={title}
      className="animate-enter flex flex-col gap-4 rounded-lg border bg-muted/30 p-4"
    >
      <h3 className="m-0 flex items-center gap-2 text-sm font-semibold">
        <span className="grid size-4 place-content-center rounded-[4px] bg-primary text-primary-foreground">
          <CheckIcon className="size-3" aria-hidden />
        </span>
        {title}
      </h3>
      {children}
    </section>
  );
}
