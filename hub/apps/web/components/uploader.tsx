"use client";

import { DownloadIcon, RotateCwIcon, UploadIcon, XIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Chip, type State } from "@/components/porter/chip";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import { fmtAgo, fmtDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

/** The server's allowed endings per purpose (lib/uploads.ts ALLOWED). */
const PURPOSES = {
  dump: ".sql .sql.gz .gz .zip .tar.gz .tgz",
  wxr: ".xml .xml.gz .zip",
  "media-archive": ".zip .tar .tar.gz .tgz",
  "sanity-export": ".tar.gz .tgz",
  other: "",
};
type Purpose = keyof typeof PURPOSES;

/**
 * What a file most likely is, from its name. Database dumps and WordPress exports have telling endings; a bare
 * .zip or .tar is usually the images; a Sanity export is a .tar.gz named after its dataset.
 */
export function guessPurpose(name: string): Purpose {
  const n = name.toLowerCase();
  if (/\.sql(\.gz|\.zip)?$/.test(n)) return "dump";
  if (/\.xml(\.gz)?$/.test(n)) return "wxr";
  if (/\.(tar\.gz|tgz)$/.test(n))
    return /sanity|production|staging|dataset/.test(n) ? "sanity-export" : "media-archive";
  if (/\.(zip|tar)$/.test(n)) {
    if (/sql|database|db[-_.]|dump/.test(n)) return n.endsWith(".zip") ? "dump" : "other";
    if (/wordpress|wxr/.test(n) && n.endsWith(".zip")) return "wxr";
    return "media-archive";
  }
  if (n.endsWith(".gz")) return "dump";
  return "other";
}
const fits = (p: Purpose, name: string) =>
  !PURPOSES[p] || PURPOSES[p].split(" ").some((ext) => name.toLowerCase().endsWith(ext));
type Row = { id: string; filename: string; size: number; purpose: string; state: string; created_at: string };
const PART_RETRIES = 5;
const PARALLEL = 3;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function call<T>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(
    url,
    body === undefined
      ? undefined
      : { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } },
  );
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(problem(r.status, (j as { error?: string }).error));
  return j as T;
}

/** A failed request in words. */
function problem(status: number, msg?: string) {
  if (status >= 500 || !msg || /internal/i.test(msg)) return "the hub had a problem on its side";
  if (status === 403) return "your role can’t upload to this project";
  if (status === 413) return "the file is over the size limit";
  // Server messages are "field: what's wrong"; the field name means nothing here.
  return msg.replace(/^\w+: /, "").replace(/\.$/, "");
}

/** sha256 in a Web Worker, streaming: the main thread stays free and a 20 GB file is never held in memory. */
function hashInWorker(file: File) {
  const w = new Worker(new URL("./hash.worker.ts", import.meta.url), { type: "module" });
  const promise = new Promise<string>((resolve, reject) => {
    w.onmessage = (e: MessageEvent<{ sha256?: string; error?: string }>) => {
      w.terminate();
      if (e.data.sha256) resolve(e.data.sha256);
      else reject(new Error(e.data.error ?? "hashing failed"));
    };
    w.onerror = (e) => {
      w.terminate();
      reject(new Error(e.message));
    };
    w.postMessage(file);
  });
  promise.catch(() => {});
  return { promise, terminate: () => w.terminate() };
}

/** sha256 of one part (at most 16 MiB, so held in memory): hex for the server, base64 for the S3 header. */
async function digestPart(blob: Blob) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
  return {
    hex: Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join(""),
    b64: btoa(String.fromCharCode(...bytes)),
  };
}

type Auto = Purpose | "auto";
type Failure = { file: File; purpose: Purpose; message: string };

export function Uploader({
  slug,
  canUpload,
  canDownload,
  maxBytes,
}: {
  slug: string;
  canUpload: boolean;
  canDownload: boolean;
  /** The server's limit; a bigger file is rejected here, before anything is sent. */
  maxBytes: number;
}) {
  const api = `/api/projects/${slug}/uploads`;
  const [rows, setRows] = useState<Row[] | null>(null);
  const [listError, setListError] = useState("");
  const [choice, setChoice] = useState<Auto>("auto");
  const [file, setFile] = useState<File | null>(null);
  const [purpose, setPurpose] = useState<Purpose>("other");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [notice, setNotice] = useState("");
  const [pct, setPct] = useState(0);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [hashed, setHashed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const abort = useRef(false);
  const stopHash = useRef<(() => void) | null>(null);

  const refresh = useCallback(
    () =>
      call<Row[]>(api).then(
        (r) => {
          setRows(r);
          setListError("");
        },
        (e) =>
          setListError(
            `Couldn’t load the files: ${(e as Error).message}. This page retries every few seconds.`,
          ),
      ),
    [api],
  );
  useEffect(() => {
    refresh();
    // Keep verifying uploads fresh.
    const t = setInterval(refresh, 5000);
    return () => clearInterval(t);
  }, [refresh]);

  const keyOf = (f: File) => `porter-upload:${slug}:${f.name}:${f.size}:${f.lastModified}`;
  const saved = (f: File) => {
    try {
      return localStorage.getItem(keyOf(f));
    } catch {
      return null;
    }
  };
  const remember = (f: File, id: string | null) => {
    try {
      id ? localStorage.setItem(keyOf(f), id) : localStorage.removeItem(keyOf(f));
    } catch {}
  };

  /** Picked or dropped: check it here, then upload straight away (or carry on, if this file was started before). */
  function pick(f: File | null | undefined) {
    if (!f || busy) return;
    setNotice("");
    setFailure(null);
    if (f.size > maxBytes) {
      setNotice(
        `${f.name} is ${fmtSize(f.size)}, over the ${fmtSize(maxBytes)} limit, so nothing was sent. Split it into smaller archives, or ask your Umi contact for another way to send it.`,
      );
      return;
    }
    const p = choice === "auto" ? guessPurpose(f.name) : choice;
    if (!fits(p, f.name)) {
      setNotice(
        `A ${LABELS[p].toLowerCase()} ends in ${PURPOSES[p].split(" ").join(", ")}, and ${f.name} doesn’t. Pick the right file, or set “What is it?” to another type.`,
      );
      return;
    }
    void start(f, p);
  }

  async function start(f: File, p: Purpose) {
    setFile(f);
    setPurpose(p);
    setBusy(true);
    setFailure(null);
    setPct(0);
    setHashed(false);
    setStatus("");
    abort.current = false;
    try {
      // Resume if this exact file was started before and the server still has it open.
      let id = saved(f);
      let have = new Set<number>();
      let partSize = 0;
      let count = 0;
      if (id) {
        try {
          const u = await call<{
            state: string;
            part_size: number;
            part_count: number;
            parts?: { part_number: number }[];
          }>(`${api}/${id}`);
          if (u.state === "uploading") {
            have = new Set((u.parts ?? []).map((x) => x.part_number));
            partSize = u.part_size;
            count = u.part_count;
            setStatus(`Carrying on: ${have.size} of ${count} parts were already sent.`);
          } else id = null;
        } catch {
          id = null;
        }
      }
      if (!id) {
        const c = await call<{ id: string; part_size: number; part_count: number }>(api, {
          filename: f.name,
          size: f.size,
          purpose: p,
        });
        id = c.id;
        partSize = c.part_size;
        count = c.part_count;
        remember(f, id);
      }
      setActiveId(id);
      const uploadId = id;
      const hasher = hashInWorker(f);
      stopHash.current = hasher.terminate;
      hasher.promise.then(
        () => setHashed(true),
        () => {},
      );

      let doneBytes = 0;
      const size = (n: number) => Math.min(partSize, f.size - (n - 1) * partSize);
      for (const n of have) doneBytes += size(n);
      setPct(Math.floor((doneBytes / f.size) * 100));
      const missing = Array.from({ length: count }, (_, i) => i + 1).filter((n) => !have.has(n));

      const sums = new Map<number, { hex: string; b64: string }>();
      const presign = async (ns: number[]) =>
        (
          await call<{ urls: Record<string, string> }>(`${api}/${uploadId}/parts`, {
            parts: ns.map((n) => ({ part_number: n, sha256: sums.get(n)?.hex })),
          })
        ).urls;
      const sendPart = async (n: number, url: string) => {
        const blob = f.slice((n - 1) * partSize, n * partSize);
        for (let attempt = 0; ; attempt++) {
          try {
            // S3 rejects the part unless it hashes to the signed checksum. A stalled connection times out.
            const r = await fetch(url, {
              method: "PUT",
              body: blob,
              headers: { "x-amz-checksum-sha256": sums.get(n)?.b64 ?? "" },
              signal: AbortSignal.timeout(120_000),
            });
            if (!r.ok) throw new Error(`storage refused part ${n} (${r.status})`);
            return;
          } catch (e) {
            if (abort.current || attempt >= PART_RETRIES - 1) throw e;
            await sleep(500 * 2 ** attempt);
            // URLs expire after 15 minutes, so ask for a fresh one for the retry (itself retried by the loop).
            try {
              url = (await presign([n]))[n];
            } catch {}
          }
        }
      };
      for (let i = 0; i < missing.length; i += PARALLEL) {
        if (abort.current) return;
        const group = missing.slice(i, i + PARALLEL);
        for (const n of group) sums.set(n, await digestPart(f.slice((n - 1) * partSize, n * partSize)));
        const urls = await presign(group);
        await Promise.all(
          group.map(async (n) => {
            await sendPart(n, urls[n]);
            doneBytes += size(n);
            setPct(Math.floor((doneBytes / f.size) * 100));
          }),
        );
      }
      if (abort.current) return;
      setStatus("Finishing the check…");
      const sha256 = await hasher.promise;
      await call(`${api}/${uploadId}/complete`, { sha256 });
      remember(f, null);
      setFile(null);
      setActiveId(null);
      setStatus("");
    } catch (e) {
      stopHash.current?.();
      if (abort.current) return;
      // Progress is kept in localStorage: Try again (or picking the same file) sends only what's missing.
      const m = (e as Error).message;
      setFailure({
        file: f,
        purpose: p,
        message:
          e instanceof TypeError || /fetch|network|timed? ?out|abort/i.test(m) ? "the connection dropped" : m,
      });
      setStatus("");
    } finally {
      setBusy(false);
      refresh();
    }
  }

  async function cancel() {
    abort.current = true;
    stopHash.current?.();
    const f = file ?? failure?.file;
    const id = activeId ?? (f ? saved(f) : null);
    setFailure(null);
    setFile(null);
    setStatus("");
    if (!id) return;
    try {
      await call(`${api}/${id}/abort`, {});
      if (f) remember(f, null);
      setActiveId(null);
    } catch (e) {
      setNotice(`Couldn’t cancel the upload: ${(e as Error).message}. Reload the page and try again.`);
    }
    refresh();
  }

  async function download(id: string) {
    try {
      window.location.href = (await call<{ url: string }>(`${api}/${id}/download`)).url;
    } catch (e) {
      setNotice(`Couldn’t start the download: ${(e as Error).message}. Try again in a moment.`);
    }
  }

  const uploaded = pct >= 100;
  // checking (fingerprint, alongside the upload) → uploading → verifying (server) → ready.
  const steps: [string, "done" | "active" | "pending", number][] = [
    [hashed ? "Checked" : "Checking file", hashed ? "done" : "active", hashed ? 100 : 0],
    [uploaded ? "Uploaded" : `Uploading · ${pct}%`, uploaded ? "done" : "active", pct],
    ["Verifying", "pending", 0],
    ["Ready", "pending", 0],
  ];
  const list = (rows ?? []).filter((r) => r.id !== activeId || (!busy && !failure));
  const acceptAttr = choice === "auto" ? undefined : PURPOSES[choice].split(" ").join(",") || undefined;

  return (
    <section className="flex flex-col gap-6 text-sm">
      {canUpload && (
        <div className="flex flex-col gap-3">
          <label
            className={cn(
              "relative flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed bg-card px-5 py-8 text-center transition-colors hover:bg-muted/50 has-focus-visible:border-ring has-focus-visible:ring-2 has-focus-visible:ring-ring/30",
              dragging && "border-primary bg-primary/5",
              busy && "cursor-not-allowed opacity-60 hover:bg-card",
            )}
            onDragOver={(e) => {
              e.preventDefault();
              if (!busy) setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              pick(e.dataTransfer.files?.[0]);
            }}
          >
            <UploadIcon className="size-7 text-primary" strokeWidth={1.8} aria-hidden="true" />
            <span className="text-base font-semibold">
              {busy ? (
                "Uploading… one file at a time"
              ) : (
                <>
                  Drop a file here, or{" "}
                  <span className="text-primary underline underline-offset-4">choose a file</span>
                </>
              )}
            </span>
            <span className="text-muted-foreground">
              {busy
                ? "Wait for this one to finish, or cancel it below."
                : `It starts uploading straight away. Up to ${fmtSize(maxBytes)} each.`}
            </span>
            <input
              type="file"
              className="absolute size-px opacity-0"
              accept={acceptAttr}
              disabled={busy}
              onChange={(e) => {
                pick(e.target.files?.[0]);
                e.target.value = ""; // the same file again (to carry on) still fires a change
              }}
            />
          </label>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <Label htmlFor="upload-purpose" className="font-normal text-muted-foreground">
              What is it?
            </Label>
            <NativeSelect
              id="upload-purpose"
              value={choice}
              onChange={(e) => setChoice(e.target.value as Auto)}
              disabled={busy}
            >
              <NativeSelectOption value="auto">Work it out from the name</NativeSelectOption>
              {(Object.keys(PURPOSES) as Purpose[]).map((p) => (
                <NativeSelectOption key={p} value={p}>
                  {LABELS[p]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <span className="text-xs text-muted-foreground">
              {choice === "auto"
                ? "A .sql is a database dump, an .xml a WordPress export, a .zip of images a media archive."
                : PURPOSES[choice]
                  ? `Ends in ${PURPOSES[choice].split(" ").join(", ")}`
                  : "Any file type"}
            </span>
          </div>
          {notice && (
            <p role="alert" className="m-0 animate-enter rounded-md bg-err-soft p-3 text-err">
              {notice}
            </p>
          )}
        </div>
      )}

      <section aria-labelledby="files-h" className="flex flex-col gap-3">
        <h2 id="files-h" className="m-0 text-base font-semibold">
          Files
        </h2>
        {listError && (
          <p role="alert" className="m-0 rounded-md bg-err-soft p-3 text-err">
            {listError}
          </p>
        )}
        {(busy || failure) && (file ?? failure?.file) && (
          <FileCard
            name={(file ?? failure?.file)?.name ?? ""}
            meta={`${fmtSize((file ?? failure?.file)?.size ?? 0)} · ${LABELS[failure?.purpose ?? purpose]}`}
            chip={
              failure ? { state: "interrupted", label: "Stopped" } : { state: "running", label: `${pct}%` }
            }
            tone={failure ? "warn" : undefined}
          >
            {failure ? (
              <div className="flex flex-wrap items-center gap-2">
                <p role="alert" className="m-0 flex-[1_1_320px] text-foreground/90">
                  Couldn’t finish: {failure.message}. What was sent is kept, so trying again sends only the
                  rest.
                </p>
                <Button onClick={() => start(failure.file, failure.purpose)}>
                  <RotateCwIcon data-icon="inline-start" />
                  Try again
                </Button>
                <Button variant="outline" onClick={cancel}>
                  Cancel upload
                </Button>
              </div>
            ) : (
              <>
                <ol className="m-0 grid list-none grid-cols-2 gap-x-2 gap-y-2 p-0 sm:grid-cols-4">
                  {steps.map(([label, st, w]) => (
                    <li key={label} className="flex flex-col gap-1.5">
                      <Progress
                        aria-hidden="true"
                        value={st === "done" ? 100 : w}
                        className={cn(st === "done" && "[&_[data-slot=progress-indicator]]:bg-foreground/80")}
                      />
                      <span
                        className={cn(
                          "text-xs tabular-nums",
                          st === "pending" ? "text-muted-foreground" : "text-foreground",
                          st === "active" && "font-semibold",
                        )}
                      >
                        {st === "done" && <span aria-hidden="true">✓ </span>}
                        {label}
                      </span>
                    </li>
                  ))}
                </ol>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex-1 text-muted-foreground" aria-live="polite">
                    {status ||
                      "Keep this page open. If the connection drops, pick the same file again to carry on."}
                  </span>
                  <Button variant="outline" onClick={cancel}>
                    <XIcon data-icon="inline-start" />
                    Cancel upload
                  </Button>
                </div>
                <progress value={pct} max={100} className="sr-only">
                  {pct}%
                </progress>
              </>
            )}
          </FileCard>
        )}
        {rows === null && !listError ? (
          <div role="status" className="h-20 animate-pulse rounded-lg border bg-card">
            <span className="sr-only">Loading files…</span>
          </div>
        ) : (
          list.length === 0 &&
          !busy &&
          !failure && (
            <Empty className="border bg-card">
              <EmptyHeader>
                <EmptyTitle className="text-sm">Nothing uploaded yet</EmptyTitle>
                <EmptyDescription className="text-sm">
                  Your Umi contact will tell you what to send. Usually a database export and a zip of your
                  images.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )
        )}
        {list.map((r) => {
          const look = ROW_LOOK[r.state] ?? { state: "not-run" as const, label: r.state };
          const added = new Date(r.created_at);
          return (
            <FileCard
              key={r.id}
              name={r.filename}
              meta={
                <>
                  {fmtSize(r.size)} · {LABELS[r.purpose as Purpose] ?? r.purpose} ·{" "}
                  <span title={fmtDateTime(added)}>added {fmtAgo(added)}</span>
                </>
              }
              chip={look}
              tone={r.state === "failed" ? "err" : undefined}
              action={
                canDownload &&
                r.state === "ready" && (
                  <Button variant="outline" onClick={() => download(r.id)}>
                    <DownloadIcon data-icon="inline-start" />
                    Download
                  </Button>
                )
              }
            >
              {look.note && (
                <p className={cn("m-0", r.state === "failed" ? "text-err" : "text-muted-foreground")}>
                  {look.note}
                </p>
              )}
            </FileCard>
          );
        })}
      </section>
    </section>
  );
}

function FileCard({
  name,
  meta,
  chip,
  tone,
  action,
  children,
}: {
  name: string;
  meta: React.ReactNode;
  chip: { state: State; label: string };
  tone?: "err" | "warn";
  action?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <article
      className={cn(
        "animate-enter flex flex-col gap-3 rounded-lg border bg-card px-4 py-3.5",
        tone === "err" && "border-err/40",
        tone === "warn" && "border-warn/40",
      )}
    >
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex size-9 flex-none items-center justify-center rounded-md bg-muted text-xs font-bold text-muted-foreground uppercase">
          {ext(name)}
        </span>
        <div className="flex min-w-0 flex-[1_1_240px] flex-col">
          <span className="truncate font-semibold" title={name}>
            {name}
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">{meta}</span>
        </div>
        <Chip state={chip.state} label={chip.label} />
        {action}
      </div>
      {children}
    </article>
  );
}

const LABELS: Record<Purpose, string> = {
  dump: "Database dump",
  wxr: "WordPress export",
  "media-archive": "Media archive",
  "sanity-export": "Sanity dataset export",
  other: "Other",
};
const ext = (name: string) => (name.match(/\.([a-z0-9]{1,4})(\.gz)?$/i)?.[1] ?? "file").slice(0, 4);
/** One size style: "20 GB", "1.4 GB", "312 MB", "18 KB" (no trailing ".0"). */
export const fmtSize = (b: number) => {
  const [n, unit] =
    b >= 1024 ** 3 ? [b / 1024 ** 3, "GB"] : b >= 1024 ** 2 ? [b / 1024 ** 2, "MB"] : [b / 1024, "KB"];
  return `${unit === "KB" ? Math.ceil(n) : Number(n >= 100 ? n.toFixed(0) : n.toFixed(1))} ${unit}`;
};

/** Server states as chips. Ready is green: verified and stored. */
const ROW_LOOK: Record<string, { state: State; label: string; note?: string }> = {
  pending: { state: "not-run", label: "Waiting" },
  uploading: {
    state: "interrupted",
    label: "Not finished",
    note: "Pick the same file above to carry on; only the missing parts are sent.",
  },
  complete: { state: "running", label: "Verifying" },
  verifying: {
    state: "running",
    label: "Verifying",
    note: "Checking the copy we received matches the file on your computer.",
  },
  ready: { state: "clean", label: "Ready", note: "Verified and stored. Your Umi team can use it now." },
  failed: {
    state: "failed",
    label: "Failed verification",
    note: "The file we received doesn’t match the one on your computer, so we can’t use it. This usually means the file changed while it was uploading. We’ve deleted the damaged copy: upload it again.",
  },
  aborted: { state: "skipped", label: "Cancelled" },
  deleted: { state: "skipped", label: "Deleted" },
};
