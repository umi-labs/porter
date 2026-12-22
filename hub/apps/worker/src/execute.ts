import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, stat, truncate, writeFile } from "node:fs/promises";
import { basename, isAbsolute, join, relative } from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import {
  auditLog,
  isStaffUser,
  issueResolution,
  mediaObject,
  project,
  projectVersion,
  run,
  runEvent,
  runSecret,
  upload,
  versionMedia,
} from "@porter-hub/db";
import {
  commandsFor,
  configDirOf,
  decryptSecret,
  type Exit,
  gitEnv,
  KILL_AFTER_MS,
  keepRunEdits,
  parseSiteRepo,
  redactor,
  SITE_CLONE,
  type Spawned,
  type StageName,
  type StoredEvent,
  secretNameProblem,
  signalGroup,
  siteConfigDir,
  spawnPorter,
  stripWpDb,
  Tail,
  uploadRefs,
  withConfigDir,
} from "@porter-hub/porter";
import { deleteObject, getStream, keys, patient, putFile } from "@porter-hub/storage/s3";
import { extractTarZst, packTarZst } from "@porter-hub/storage/tar";
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { type Db, HEARTBEAT_MS, heartbeat, LEASE_MS, notify, type Run } from "./claim";
import { CloneError, cloneSite } from "./site-repo";

export type Settings = {
  bin: string;
  scratchDir: string;
  killAfterMs?: number;
  heartbeatMs?: number;
  cancelPollMs?: number;
  leaseMs?: number;
  /** Injected in tests (e.g. a heartbeat that never returns). */
  heartbeat?: typeof heartbeat;
  /** Read-only GitHub token for cloning Payload site repos (default: PORTER_GITHUB_TOKEN). */
  githubToken?: string;
  /** Git host the site repos are cloned from (default https://github.com; tests use file://). */
  gitBase?: string;
};
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Final = { state: "finished" | "failed" | "cancelled"; exitCode: number | null; error: string | null };

const HASH = /^[0-9a-f]{64}$/;
const MEDIA_CONCURRENCY = 4;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const maxResultBytes = () => Number(process.env.HUB_SNAPSHOT_MAX_BYTES) || 2 * 1024 ** 3;
const WP_DB_NOTE = "wp-db connector skipped on the hub; run it locally and push";
const sha256File = async (path: string) => {
  const h = createHash("sha256");
  for await (const c of createReadStream(path)) h.update(c);
  return h.digest("hex");
};
/** porter's media layout: media/<h0h1>/<h2h3>/<sha256> (crates/porter-engine/src/store/media.rs). */
const mediaPath = (dir: string, h: string) => join(dir, "media", h.slice(0, 2), h.slice(2, 4), h);

async function mapLimit<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]);
    }),
  );
}

/**
 * Ordered, batched run_event writer: rows go in seq order, each batch followed by a NOTIFY. A seq collision
 * (another writer, e.g. a reclaim note, took the number) re-reads max(seq) and renumbers the batch once.
 */
function eventWriter(db: Db, runId: string, redact: () => (e: StoredEvent) => StoredEvent) {
  let seq = 0;
  let buf: { runId: string; seq: number; event: StoredEvent }[] = [];
  let chain: Promise<void> = Promise.resolve();
  let timer: NodeJS.Timeout | undefined;
  const maxSeq = async (q: Db | Tx) => {
    const [r] = await q
      .select({ n: sql<number>`coalesce(max(${runEvent.seq}), 0)` })
      .from(runEvent)
      .where(eq(runEvent.runId, runId));
    return Number(r.n);
  };
  const insert = async (rows: typeof buf) => {
    try {
      await db.insert(runEvent).values(rows);
    } catch (e) {
      const code =
        (e as { code?: string; cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code;
      if (code !== "23505") throw e;
      let n = await maxSeq(db);
      for (const r of rows) r.seq = ++n;
      seq = Math.max(seq, n);
      await db.insert(runEvent).values(rows);
    }
  };
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    const rows = buf;
    buf = [];
    if (rows.length)
      chain = chain
        .then(async () => {
          await insert(rows);
          await notify(db, runId, String(rows[rows.length - 1].seq));
        })
        .catch((e) => console.error(`run ${runId}: storing events failed:`, e));
    return chain;
  };
  return {
    async init() {
      seq = await maxSeq(db);
    },
    push(event: StoredEvent) {
      buf.push({ runId, seq: ++seq, event: redact()(event) });
      if (buf.length >= 200) flush();
      else timer ??= setTimeout(flush, 100);
    },
    /** Writes `events` inside `tx`, so they commit with it. Flush before opening `tx`. */
    async insertIn(tx: Tx, events: StoredEvent[]) {
      if (!events.length) return;
      seq = Math.max(seq, await maxSeq(tx));
      await tx.insert(runEvent).values(events.map((e) => ({ runId, seq: ++seq, event: redact()(e) })));
    },
    flush,
  };
}

/** Porter processes this worker is running, by run id (for shutdown). */
export const active = new Map<string, Spawned>();
/** SIGINT every porter process group (SIGKILL 30 s later), e.g. when the worker is told to stop. */
export function interruptAll(killAfterMs = KILL_AFTER_MS) {
  for (const p of active.values()) p.interrupt(killAfterMs);
}

let ownPgid: number | null | undefined;
/** This process's group id (never signalled by the stale-pid sweep). */
const myPgid = () => {
  if (ownPgid === undefined) {
    try {
      ownPgid = Number(
        execFileSync("ps", ["-o", "pgid=", "-p", String(process.pid)], { encoding: "utf8" }).trim(),
      );
    } catch {
      ownPgid = null;
    }
  }
  return ownPgid;
};
/** The command name of `pid` (`ps -o comm=`, macOS and Linux), or null if there's no such process. */
const commOf = (pid: number) => {
  try {
    return execFileSync("ps", ["-o", "comm=", "-p", String(pid)], { encoding: "utf8" }).trim() || null;
  } catch {
    return null;
  }
};

/**
 * Deletes scratch dirs (`<scratchDir>/<runId>`) whose run exists in this database and isn't running,
 * SIGKILLing the porter process group still recorded in their porter.pid (left over from a crashed worker).
 * Ids this database doesn't know are left alone: they may belong to a worker on another database sharing the
 * dir. A stale pid is only signalled if it isn't us or our group and the process is still `bin`
 * (a recycled pid belongs to something else). `keep`: runs this process is executing.
 */
export async function cleanScratch(
  db: Db,
  scratchDir: string,
  keep: Iterable<string> = active.keys(),
  bin = "porter",
) {
  const mine = new Set(keep);
  const ids = (await readdir(scratchDir).catch(() => [] as string[])).filter(
    (n) => UUID.test(n) && !mine.has(n),
  );
  if (!ids.length) return [];
  const stale = (
    await db
      .select({ id: run.id })
      .from(run)
      .where(and(inArray(run.id, ids), ne(run.state, "running")))
  ).map((r) => r.id);
  const removed: string[] = [];
  for (const id of stale) {
    const pid = Number(await readFile(join(scratchDir, id, "porter.pid"), "utf8").catch(() => ""));
    if (
      Number.isInteger(pid) &&
      pid > 1 &&
      pid !== process.pid &&
      pid !== myPgid() &&
      commOf(pid) === basename(bin)
    )
      signalGroup(pid, "SIGKILL");
    await rm(join(scratchDir, id), { recursive: true, force: true });
    removed.push(id);
  }
  return removed;
}

/** Thrown inside the commit transaction when the run is no longer ours to finish. */
class LeaseLost extends Error {}

/** Exit of the last porter process -> the run's final state. `sawIssues`: an earlier stage exited 2. */
export function outcome(x: Exit, cancelRequested: boolean, sawIssues = false) {
  type O = Final;
  const o = (state: O["state"], exitCode: number | null, error: string | null = null): O => ({
    state,
    exitCode,
    error,
  });
  if (x.error) return o("failed", null, `porter could not start: ${x.error}`);
  if (x.code === 0) return o("finished", sawIssues ? 2 : 0);
  if (x.code === 2) return o("finished", 2);
  if (x.code === 3) return cancelRequested ? o("cancelled", 3) : o("failed", 3, "interrupted");
  if (x.signal)
    return cancelRequested ? o("cancelled", null) : o("failed", null, `porter was killed by ${x.signal}`);
  if (x.code === 1) return o("failed", 1, "porter could not run (exit 1)");
  return o("failed", x.code, `porter exited with ${x.code}`);
}

const execFileP = promisify(execFile);

/**
 * Runs one claimed run to completion: snapshot + media into a scratch dir, wp-db stripped, secrets as env only
 * (and redacted from everything stored), porter spawned per stage in its own process group, events stored in
 * order, then the result packed and committed as a new version together with the final state, only while
 * this worker still holds the lease. The scratch dir is always deleted.
 */
export async function execute(db: Db, r: Run, s: Settings) {
  const scratch = join(s.scratchDir, r.id);
  const dir = join(scratch, "project");
  let redact = (t: string) => t;
  const redactEvent = (e: StoredEvent): StoredEvent => {
    const json = JSON.stringify(e);
    const clean = redact(json);
    if (clean === json) return e;
    try {
      return JSON.parse(clean) as StoredEvent;
    } catch {
      return {
        event: "hub-note",
        kind: "redacted",
        message: "an event contained a run secret and was withheld",
      };
    }
  };
  const events = eventWriter(db, r.id, () => redactEvent);
  const tail = new Tail();
  const env = {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    HOME: scratch,
    LANG: process.env.LANG || "C.UTF-8",
  };
  const leaseMs = s.leaseMs ?? LEASE_MS;
  let lost = false;
  let lastBeat = Date.now();
  let beating = false;
  let cancelRequested = false;
  let current: Spawned | undefined;
  const timers: NodeJS.Timeout[] = [];
  const markLost = () => {
    lost = true;
    current?.kill();
  };
  /** Our lease, checked under a row lock: still running and still claimed by us. */
  const holdLease = async (tx: Tx) => {
    const [x] = await tx
      .select({ state: run.state, workerId: run.workerId })
      .from(run)
      .where(eq(run.id, r.id))
      .for("no key update"); // not plain "update": run_event's FK check (key share) must not block on it
    if (lost || x?.state !== "running" || x.workerId !== r.workerId) throw new LeaseLost();
  };
  const finishIn = async (tx: Tx, f: Final, resultVersionId?: string) => {
    const error = f.error && redact(f.error);
    await tx
      .update(run)
      .set({ state: f.state, exitCode: f.exitCode, error, finishedAt: new Date(), resultVersionId })
      .where(eq(run.id, r.id));
    await tx.insert(auditLog).values({
      projectId: r.projectId,
      actorId: null,
      action: "run.finish",
      targetType: "run",
      targetId: r.id,
      detail: { state: f.state, exit_code: f.exitCode, error },
    });
    await notify(tx, r.id, "state");
  };
  /** Final state without a result version (nothing to keep). A run that isn't ours any more is left alone. */
  const finish = async (state: Final["state"], exitCode: number | null, error: string | null) => {
    await events.flush();
    await db
      .transaction(async (tx) => {
        await holdLease(tx);
        await finishIn(tx, { state, exitCode, error });
      })
      .catch((e) => {
        if (!(e instanceof LeaseLost)) throw e;
      });
  };
  const cancelFlag = async () => {
    const [x] = await db.select({ c: run.cancelRequested }).from(run).where(eq(run.id, r.id));
    return !!x?.c;
  };

  try {
    await events.init();
    await rm(scratch, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });

    timers.push(
      setInterval(async () => {
        // Measured from the last successful heartbeat on every tick: a heartbeat that hangs (a partition)
        // neither resolves nor rejects, and by now someone may have reclaimed the run.
        if (Date.now() - lastBeat > leaseMs) return markLost();
        if (beating) return; // one in flight at a time
        beating = true;
        try {
          if (await (s.heartbeat ?? heartbeat)(db, r.id, r.workerId)) lastBeat = Date.now();
          else markLost(); // reclaimed, or claimed by someone else
        } catch {
          // A failed heartbeat: the age check above decides.
        } finally {
          beating = false;
        }
      }, s.heartbeatMs ?? HEARTBEAT_MS),
      setInterval(async () => {
        if (cancelRequested) return;
        if (await cancelFlag().catch(() => false)) {
          cancelRequested = true;
          current?.interrupt(s.killAfterMs ?? KILL_AFTER_MS);
        }
      }, s.cancelPollMs ?? 1000),
    );

    // ---- setup: anything failing here means porter never started, so there is no result to keep ----
    const [base] = r.baseVersionId
      ? await db.select().from(projectVersion).where(eq(projectVersion.id, r.baseVersionId))
      : [];
    if (!base) return await finish("failed", null, "the base version no longer exists");
    const stop = () => lost;
    const hash = await patient(
      async () => {
        const h = createHash("sha256");
        await rm(dir, { recursive: true, force: true });
        await extractTarZst(await getStream(base.snapshotKey), dir, undefined, h);
        return h;
      },
      { stop },
    );
    if (base.snapshotSha256 && hash.digest("hex") !== base.snapshotSha256)
      return await finish("failed", null, "the base snapshot does not match its checksum");
    const originalToml = await readFile(join(dir, "porter.toml")).catch(() => null);
    if (!originalToml) return await finish("failed", null, "the base snapshot has no porter.toml");

    const stripped = stripWpDb(originalToml.toString("utf8"));
    if (stripped.removed) {
      events.push({ event: "hub-note", kind: "access-gap", message: WP_DB_NOTE });
      if (!stripped.left) return await finish("failed", null, WP_DB_NOTE);
      await writeFile(join(dir, "porter.toml"), stripped.toml ?? "", { mode: 0o600 });
    }

    // Hub uploads a connector reads (`uploads/<id>/<filename>`, set up on the hub): fetched in, never kept.
    for (const ref of uploadRefs(originalToml.toString("utf8"))) {
      const [u] = await db
        .select({ objectKey: upload.objectKey, state: upload.state })
        .from(upload)
        .where(and(eq(upload.id, ref.id), eq(upload.projectId, r.projectId)));
      if (u?.state !== "ready")
        return await finish("failed", null, `${ref.path} is not a finished upload on this project any more`);
      await mkdir(join(dir, "uploads", ref.id), { recursive: true });
      await patient(
        async () =>
          pipeline(await getStream(u.objectKey), createWriteStream(join(dir, ref.path), { flush: true })),
        { stop },
      );
    }

    // Only a real load reads the media's bytes (to upload them). Every other stage just looks at which files exist
    // and how big they are, so it gets empty placeholders of the right size: copying a project's whole media library
    // for each run swamped the server's disk until storage itself went offline.
    const needsMedia = r.apply && r.stages.some((x) => x === "all" || x === "load");
    const media = await db
      .select({ sha256: versionMedia.sha256, size: mediaObject.size })
      .from(versionMedia)
      .innerJoin(
        mediaObject,
        and(eq(mediaObject.projectId, versionMedia.projectId), eq(mediaObject.sha256, versionMedia.sha256)),
      )
      .where(eq(versionMedia.versionId, base.id));
    await mapLimit(media, MEDIA_CONCURRENCY, async ({ sha256, size }) => {
      const out = mediaPath(dir, sha256);
      await mkdir(join(out, ".."), { recursive: true });
      if (!needsMedia) {
        await writeFile(out, "");
        return truncate(out, size); // sparse: takes no disk space
      }
      // flush: each file reaches the disk before the next starts, so writes don't pile up and stall storage.
      await patient(
        async () =>
          pipeline(await getStream(keys.media(r.projectId, sha256)), createWriteStream(out, { flush: true })),
        { stop },
      );
    });

    const secrets = await db.select().from(runSecret).where(eq(runSecret.projectId, r.projectId));
    const values: Record<string, string> = {};
    for (const x of secrets) {
      // Re-checked here: a row saved before a name became reserved must not reach porter.
      if (secretNameProblem(x.name)) {
        events.push({
          event: "hub-note",
          kind: "secret-skipped",
          message: `run secret ${x.name} has a reserved name and was not passed to porter; rename it`,
        });
        continue;
      }
      values[x.name] = decryptSecret(r.projectId, x.name, x);
    }
    const token = s.githubToken ?? (process.env.PORTER_GITHUB_TOKEN || undefined);
    // The token and the header git sends are redacted from everything stored, though neither should ever appear.
    const auth = token ? gitEnv(token).GIT_CONFIG_VALUE_0.replace("Authorization: Basic ", "") : undefined;
    redact = redactor({
      ...values,
      ...(token && auth ? { PORTER_GITHUB_TOKEN: token, PORTER_GITHUB_AUTH: auth } : {}),
    });
    const runEnv: Record<string, string> = { ...env, ...values };

    // ---- the Payload site repo: cloned beside the project (never packed), config_dir pointed into it ----
    let siteCfg: string | undefined;
    const [proj] = await db
      .select({
        repo: project.siteRepo,
        branch: project.siteBranch,
        dir: project.siteDir,
        setBy: project.siteRepoSetBy,
      })
      .from(project)
      .where(eq(project.id, r.projectId));
    const needsSchema =
      r.stages[0] === "all" || r.stages.some((x) => ["schema-check", "load", "verify"].includes(x));
    if (proj?.repo) {
      // Only staff may point runs at a repo the hub's token can read; re-checked here in case they left.
      if (!proj.setBy || !(await isStaffUser(db, proj.setBy)))
        return await finish(
          "failed",
          null,
          "the Payload site repo was not set by current staff, so it wasn't cloned; ask a staff member to save it again in Settings",
        );
      const site = parseSiteRepo({ repo: proj.repo, branch: proj.branch, dir: proj.dir });
      if (!site.ok) return await finish("failed", null, `Payload site repo setting: ${site.error}`);
      let sha: string;
      try {
        ({ sha } = await cloneSite({
          site: site.value,
          into: join(scratch, SITE_CLONE),
          token,
          env,
          base: s.gitBase,
        }));
      } catch (e) {
        if (e instanceof CloneError) return await finish("failed", null, e.message);
        throw e;
      }
      const cfg = siteConfigDir(site.value.dir);
      const current = await readFile(join(dir, "porter.toml"), "utf8");
      await writeFile(join(dir, "porter.toml"), withConfigDir(current, cfg), { mode: 0o600 });
      siteCfg = cfg;
      const { repo, branch } = site.value;
      events.push({
        event: "hub-note",
        kind: "site-repo",
        message: `Payload schema from ${repo}@${sha.slice(0, 7)} (${site.value.dir})`,
        repo,
        branch,
        sha,
        dir: site.value.dir,
      });
    } else if (needsSchema) {
      let cfg: string | null = null;
      try {
        cfg = configDirOf(originalToml.toString("utf8"));
      } catch {} // porter reports a broken porter.toml itself
      if (cfg && (isAbsolute(cfg) || !existsSync(join(dir, cfg))))
        events.push({
          event: "hub-note",
          kind: "config-dir-missing",
          message: `destination.config_dir (${cfg}) isn't in the project on the hub; set the Payload site repo in Settings so schema check and load can read the site's collections`,
        });
    }

    // Issue resolutions made on the hub since the last run: into project.db before any stage, so they hold for
    // this run's stages and ride along in its result. Marked applied only when that result commits.
    const resolved = await applyResolutions(db, r.projectId, dir, s.bin, env, events.push);

    const givenToml = await readFile(join(dir, "porter.toml"), "utf8");

    // ---- run porter, one invocation per stage (or one `porter run` for all) ----
    const stages = r.stages[0] === "all" ? "all" : (r.stages as StageName[]);
    let last: Exit | undefined;
    let sawIssues = false;
    let stoppedForCancel = false;
    for (const args of commandsFor(stages, r.apply)) {
      if (lost) break;
      // Checked against the database too, so a cancel between stages is never missed by the 1 s poll.
      if (cancelRequested || (await cancelFlag())) {
        cancelRequested = true;
        stoppedForCancel = true;
        break;
      }
      current = spawnPorter({ bin: s.bin, dir, args, env: runEnv, onEvent: events.push, tail, redact });
      active.set(r.id, current);
      await writeFile(join(scratch, "porter.pid"), String(current.pid ?? "")).catch(() => {});
      last = await current.done;
      current.kill(); // reap anything porter left behind in its group
      active.delete(r.id);
      current = undefined;
      if (last.code === 2) sawIssues = true;
      if (last.error || (last.code !== 0 && last.code !== 2)) break;
    }
    if (lost) return; // reclaimed as "worker lost": the run is already failed; keep nothing
    if (!last) return await finish("cancelled", null, null); // cancelled before porter started
    // Cancelled between stages: the rest never ran, so the run is not "finished".
    const o: Final = stoppedForCancel
      ? { state: "cancelled", exitCode: null, error: null }
      : outcome(last, cancelRequested, sawIssues);
    if (o.state === "failed" && tail.toString())
      events.push({ event: "hub-stderr", text: tail.toString(redact) });
    if (last.error) return await finish(o.state, o.exitCode, o.error); // could not even start

    // ---- result: pack, upload, then commit the version and the final state in one transaction ----
    const ranToml = await readFile(join(dir, "porter.toml"), "utf8");
    const keptToml = keepRunEdits(originalToml.toString("utf8"), givenToml, ranToml);
    // The stored views are judged against the kept porter.toml with only config_dir swapped, like the runs.
    const statusToml = siteCfg ? withConfigDir(keptToml, siteCfg) : keptToml;
    await commitResult(
      db,
      r,
      base,
      dir,
      scratch,
      Buffer.from(keptToml),
      Buffer.from(statusToml),
      s.bin,
      env,
      o,
      resolved,
      {
        note: events.push,
        insertIn: events.insertIn,
        holdLease,
        finishIn,
        finish,
        flush: events.flush,
      },
    );
  } catch (e) {
    console.error(`run ${r.id}:`, redact(String((e as Error)?.stack ?? e)));
    if (!lost) await finish("failed", null, `hub error: ${(e as Error).message}`).catch(() => {});
  } finally {
    for (const t of timers) clearInterval(t);
    current?.kill();
    active.delete(r.id);
    await events.flush();
    await rm(scratch, { recursive: true, force: true });
  }
}

type Resolved = { id: string; error: string | null };

/**
 * Runs `porter issues --resolve` for each pending hub resolution of this project. One that porter refuses (the
 * issue isn't in this version) is reported in the run log and still counted as applied, with its error, so it
 * isn't retried forever.
 */
async function applyResolutions(
  db: Db,
  projectId: string,
  dir: string,
  bin: string,
  env: Record<string, string>,
  note: (e: StoredEvent) => void,
): Promise<Resolved[]> {
  const pending = await db
    .select()
    .from(issueResolution)
    .where(and(eq(issueResolution.projectId, projectId), isNull(issueResolution.appliedAt)));
  const out: Resolved[] = [];
  for (const x of pending) {
    const args = ["--json", "--project", dir, "issues", "--resolve", x.issueId, "--as", x.resolution];
    try {
      await execFileP(bin, [...args, "--note", x.note], { env, timeout: 60_000 });
      out.push({ id: x.id, error: null });
    } catch (e) {
      const err = String((e as { stderr?: string }).stderr || (e as Error).message)
        .trim()
        .split("\n")[0]
        .slice(0, 500);
      out.push({ id: x.id, error: err });
      note({ event: "hub-note", kind: "resolution-failed", message: `issue ${x.issueId}: ${err}` });
    }
  }
  const ok = out.filter((x) => !x.error).length;
  if (ok)
    note({
      event: "hub-note",
      kind: "resolutions-applied",
      message: `${ok} issue resolution${ok === 1 ? "" : "s"} made on the hub applied before the stages`,
    });
  return out;
}

async function commitResult(
  db: Db,
  r: Run,
  base: typeof projectVersion.$inferSelect,
  dir: string,
  scratch: string,
  keptToml: Buffer,
  statusToml: Buffer,
  bin: string,
  env: Record<string, string>,
  final: Final,
  resolved: Resolved[],
  hooks: {
    note: (e: StoredEvent) => void;
    insertIn: (tx: Tx, e: StoredEvent[]) => Promise<void>;
    holdLease: (tx: Tx) => Promise<void>;
    finishIn: (tx: Tx, f: Final, resultVersionId?: string) => Promise<void>;
    finish: (state: Final["state"], exitCode: number | null, error: string | null) => Promise<void>;
    flush: () => Promise<void>;
  },
) {
  // The result must stay readable by the hub (extractTarZst caps the extracted bytes).
  let total = 0;
  for (const e of await readdir(dir, { recursive: true, withFileTypes: true }))
    if (e.isFile() && !/^(media|uploads)\//.test(relative(dir, join(e.parentPath, e.name))))
      total += (await stat(join(e.parentPath, e.name))).size;
  const limit = maxResultBytes();
  if (total > limit)
    return hooks.finish(
      "failed",
      final.exitCode,
      `the result is ${total} bytes, over the hub's snapshot limit (HUB_SNAPSHOT_MAX_BYTES=${limit}); not kept`,
    );

  // Media porter fetched or kept: upload the ones the hub doesn't have, by hash.
  const onDisk: string[] = [];
  for (const a of await readdir(join(dir, "media")).catch(() => []))
    for (const b of await readdir(join(dir, "media", a)).catch(() => []))
      for (const h of await readdir(join(dir, "media", a, b)).catch(() => []))
        if (HASH.test(h) && h.startsWith(a + b)) onDisk.push(h);
  const have = new Set<string>();
  for (let i = 0; i < onDisk.length; i += 5000) {
    const rows = await db
      .select({ sha256: mediaObject.sha256 })
      .from(mediaObject)
      .where(
        and(eq(mediaObject.projectId, r.projectId), inArray(mediaObject.sha256, onDisk.slice(i, i + 5000))),
      );
    for (const x of rows) have.add(x.sha256);
  }
  const fresh: { sha256: string; size: number }[] = [];
  await mapLimit(
    onDisk.filter((h) => !have.has(h)),
    MEDIA_CONCURRENCY,
    async (h) => {
      const path = mediaPath(dir, h);
      if ((await sha256File(path)) !== h) {
        hooks.note({
          event: "hub-note",
          kind: "media-mismatch",
          message: `media/${h} does not match its name; not kept`,
        });
        return;
      }
      const { size } = await stat(path);
      await patient(() => putFile(keys.media(r.projectId, h), path, h, size));
      fresh.push({ sha256: h, size });
    },
  );
  const kept = [...have, ...fresh.map((f) => f.sha256)];

  // The snapshot gets the project's porter.toml plus what porter added to it (never the hub's temporary edits), and
  // leaves media/ and uploads/ out.
  const out = join(scratch, "result.tar.zst");
  await packTarZst(dir, out, (rel) => rel === "media" || rel === "uploads", { "porter.toml": keptToml });
  const snapshotSha256 = await sha256File(out);
  const { size } = await stat(out);
  const snapshotKey = keys.snapshot(r.projectId, r.id);
  await patient(() => putFile(snapshotKey, out, snapshotSha256, size));

  const quiet = { env, timeout: 60_000, maxBuffer: 16 * 1024 * 1024 };
  const porterVersion = await execFileP(bin, ["--version"], quiet).then(
    (x) => x.stdout.trim().replace(/^porter\s+/, ""),
    () => "unknown",
  );
  // The stored stage views (`stage_views`) are judged against the porter.toml the snapshot carries, so they match
  // what porter shows after a pull (a stage run without wp-db reads stale there too). The one exception is the
  // site repo's config_dir, which every hub run swaps in the same way: judged with it, so hub runs aren't stale.
  await writeFile(join(dir, "porter.toml"), statusToml, { mode: 0o600 });
  const summary = await execFileP(bin, ["--json", "--project", dir, "status"], quiet).then(
    (x) => {
      try {
        return JSON.parse(x.stdout.split("\n")[0]) as Record<string, unknown>;
      } catch {
        return {};
      }
    },
    () => ({}),
  );

  const notes: StoredEvent[] = [];
  await hooks.flush(); // everything buffered goes in before the commit transaction
  try {
    await db.transaction(async (tx) => {
      // The worker's 10 s statement_timeout would fail this commit while retention's init sweep holds the project
      // lock; waiting a while is cheaper than losing the run's result.
      await tx.execute(sql`set local statement_timeout = '2min'`);
      await hooks.holdLease(tx); // still running, still ours: else nothing is committed
      await tx.select({ id: project.id }).from(project).where(eq(project.id, r.projectId)).for("update");
      const [l] = await tx
        .select({ n: sql<number>`coalesce(max(${projectVersion.number}), 0)` })
        .from(projectVersion)
        .where(eq(projectVersion.projectId, r.projectId));
      const latest = Number(l.n);
      const n = latest + 1;
      if (latest > base.number)
        notes.push({
          event: "hub-note",
          kind: "newer-version",
          message: `v${latest} was pushed while this run was going; the result is v${n}, based on v${base.number}`,
        });
      const [v] = await tx
        .insert(projectVersion)
        .values({
          projectId: r.projectId,
          number: n,
          snapshotKey,
          snapshotSha256,
          porterVersion,
          createdBy: r.requestedBy,
          size,
          summary,
          message: `remote run ${r.id} of v${base.number}`,
        })
        .returning({ id: projectVersion.id });
      if (fresh.length)
        await tx
          .insert(mediaObject)
          .values(fresh.map((f) => ({ projectId: r.projectId, sha256: f.sha256, size: f.size })))
          .onConflictDoNothing();
      for (let i = 0; i < kept.length; i += 5000)
        await tx
          .insert(versionMedia)
          .values(
            kept.slice(i, i + 5000).map((sha256) => ({ versionId: v.id, projectId: r.projectId, sha256 })),
          );
      await tx.insert(auditLog).values({
        projectId: r.projectId,
        actorId: null,
        action: "version.commit",
        targetType: "version",
        targetId: v.id,
        detail: { number: n, size, run: r.id, base: base.number, newMedia: fresh.length },
      });
      for (const x of resolved)
        await tx
          .update(issueResolution)
          .set({ appliedAt: new Date(), appliedRunId: r.id, error: x.error })
          .where(and(eq(issueResolution.id, x.id), isNull(issueResolution.appliedAt)));
      // Events first, then the state: a stream that sees the final state has every event.
      await hooks.insertIn(tx, [...notes, { event: "hub-result", version: n }]);
      await hooks.finishIn(tx, final, v.id);
    });
  } catch (e) {
    // Nothing was committed: the snapshot object has no version and must not linger. Unless the commit did land
    // and only its acknowledgement was lost (a dropped connection): then the version needs it.
    const [kept] = await db
      .select({ id: projectVersion.id })
      .from(projectVersion)
      .where(eq(projectVersion.snapshotKey, snapshotKey))
      .catch(() => [{ id: "unknown" }]);
    if (!kept) await deleteObject(snapshotKey).catch(() => {});
    if (!(e instanceof LeaseLost)) throw e;
  }
}
