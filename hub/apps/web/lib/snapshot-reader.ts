import { createHash, randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { projectVersion } from "@porter-hub/db";
import { readSetup } from "@porter-hub/porter/config";
import { extractTarZst } from "@porter-hub/storage/tar";
import { desc, eq } from "drizzle-orm";
import type { Db } from "./permissions";
import { parseSummary, type RunRow, runState, stageViews, storedViews } from "./stage-state";
import { getStream } from "./storage";

// node:sqlite (built in, no native build) and zlib's zstd both need Node >= 22.15; the Dockerfile must use at least that.

/** Moved to @porter-hub/storage (shared with the worker); re-exported for existing callers. */
export { extractTarZst };
export const PAGE_SIZE = 100;
const cacheDir = () => process.env.HUB_CACHE_DIR || join(tmpdir(), "porter-hub-cache");
const maxBytes = () => Number(process.env.HUB_SNAPSHOT_MAX_BYTES) || 2 * 1024 ** 3;

const inflight = new Map<string, Promise<string>>();

/** The latest version's extracted snapshot dir (cached by version id), or null if the project has no versions. */
export async function latestSnapshot(db: Db, projectId: string) {
  const [v] = await db
    .select()
    .from(projectVersion)
    .where(eq(projectVersion.projectId, projectId))
    .orderBy(desc(projectVersion.number))
    .limit(1);
  if (!v) return null;
  return {
    dir: await versionDir(v),
    version: {
      id: v.id,
      number: v.number,
      createdAt: v.createdAt,
      message: v.message,
      porterVersion: v.porterVersion,
      /** `porter --json status` as stored with the version; its `stage_views` are porter's own. */
      summary: v.summary as unknown,
    },
  };
}
export type Snapshot = NonNullable<Awaited<ReturnType<typeof latestSnapshot>>>;

/** What the hub's pages read. raw/ alone can be tens of thousands of files, so the rest is never unpacked here. */
const SHOWN = /^(porter\.toml|project\.db(-wal|-shm)?|reports(\/.*)?)$/;

/** One version's extracted snapshot dir (only the files in SHOWN), cached by version id. */
export async function versionDir(v: { id: string; snapshotKey: string; snapshotSha256: string | null }) {
  const final = join(cacheDir(), v.id);
  // Single-flight per version: concurrent requests share one extraction. A failure clears the entry so the next request retries.
  let p = inflight.get(v.id);
  if (!p) {
    p = (async () => {
      if (existsSync(join(final, "porter.toml"))) return final; // every snapshot has one
      // Temp dir then atomic rename: a concurrent request in another process sees all of it or none.
      const tmp = join(cacheDir(), `.tmp-${v.id}-${randomUUID()}`);
      try {
        const hash = createHash("sha256");
        await extractTarZst(await getStream(v.snapshotKey), tmp, maxBytes(), hash, (rel) => SHOWN.test(rel));
        if (v.snapshotSha256 && hash.digest("hex") !== v.snapshotSha256) {
          throw new Error("stored snapshot does not match its checksum");
        }
        try {
          await rename(tmp, final);
        } catch (e) {
          const code = (e as { code?: string }).code;
          if (code !== "ENOTEMPTY" && code !== "EEXIST") throw e; // lost the race: the winner's copy is identical
        }
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
      return final;
    })().finally(() => inflight.delete(v.id));
    inflight.set(v.id, p);
  }
  return p;
}

type Row = Record<string, string | number | null>;

/**
 * Routes as the engine lists them: only the source adapter's own (normalised) rows. Each connector
 * (crawl, wp-rest, ...) also stores its raw copy of a URL, so counting every row shows each URL twice.
 */
const ROUTES = "kind = 'route' AND connector = ? AND deleted_at IS NULL";
const R_ROUTES = "r.kind = 'route' AND r.connector = ? AND r.deleted_at IS NULL";
const adapterOf = (dir: string) => {
  try {
    return readSetup(readFileSync(join(dir, "porter.toml"), "utf8"))?.adapter ?? "";
  } catch {
    return "";
  }
};
/** Runs `fn` against project.db opened read-only; null only for "no such table/column" (older snapshot). Other errors throw. */
/** Older snapshots may lack the issues table; URL views then show no error counts rather than failing. */
const hasIssues = (q: (sql: string) => Row[]) =>
  q("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'issues'").length > 0;

export function withDb<T>(
  dir: string,
  fn: (q: (sql: string, ...a: (string | number)[]) => Row[]) => T,
): T | null {
  // A version set up on the hub has no project.db until its first run.
  if (!existsSync(join(dir, "project.db"))) return null;
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(join(dir, "project.db"), { readOnly: true });
    const d = db;
    return fn((sql, ...a) => d.prepare(sql).all(...a) as Row[]);
  } catch (e) {
    // Only an older snapshot lacking a table or column is "not available"; corrupt or missing databases and bugs propagate.
    if (/no such (table|column)/i.test((e as Error).message)) return null;
    throw e;
  } finally {
    db?.close();
  }
}

export type Page<T> = { rows: T[]; total: number; page: number; pages: number };
const pageOf = <T>(rows: T[], total: number, page: number): Page<T> => ({
  rows,
  total,
  page,
  pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
});
/** Page number from a query string value: a positive integer, else 1. */
export const pageNum = (s: unknown) => {
  const n = Number(s);
  return Number.isInteger(n) && n >= 1 && n <= 1e6 ? n : 1;
};

const runRow = (r: Row): RunRow => ({
  id: String(r.id),
  stage: String(r.stage),
  startedAt: String(r.started_at),
  endedAt: r.ended_at == null ? null : String(r.ended_at),
  summary: parseSummary(r.summary),
  dryRun: "dry_run" in r ? r.dry_run === 1 : null,
  configFp: r.config_fp == null ? null : String(r.config_fp),
});

/** `summary`: the version's stored `porter --json status`, whose stage views win over the hub's own derivation. */
export function overview(dir: string, summary?: unknown) {
  const adapter = adapterOf(dir);
  const last = withDb(dir, (q) => {
    const m = new Map<string, Row>();
    for (const r of q("SELECT * FROM runs WHERE deleted_at IS NULL ORDER BY id")) m.set(String(r.stage), r);
    return [...m.values()];
  });
  const rows = last?.map(runRow) ?? null;
  return {
    stages:
      last?.map((r) => ({
        stage: String(r.stage),
        startedAt: String(r.started_at),
        endedAt: r.ended_at == null ? null : String(r.ended_at),
        dryRun: r.dry_run === 1,
      })) ?? null,
    /** Each pipeline stage's state: porter's own when stored, else derived like porter does (lib/stage-state.ts). */
    views: rows && (storedViews(summary, rows) ?? stageViews(rows)),
    /**
     * What has reached the site, whatever the last load was. `everWritten`: a load that was not a dry run finished
     * (the engine's `ever_written`). `lastReal`: the state of the latest load that was not a dry run, or null.
     * null for an older snapshot that doesn't record dry runs.
     */
    writes: withDb(dir, (q) => {
      const ever = q(
        `SELECT 1 FROM runs WHERE stage = 'load' AND dry_run = 0 AND summary IS NOT NULL AND deleted_at IS NULL LIMIT 1`,
      );
      const [real] = q(
        `SELECT * FROM runs WHERE stage = 'load' AND dry_run = 0 AND deleted_at IS NULL ORDER BY id DESC LIMIT 1`,
      );
      return { everWritten: ever.length > 0, lastReal: real ? runState(runRow(real)) : null };
    }),
    issueCounts: withDb(dir, (q) =>
      q(
        `SELECT kind, severity, count(*) AS n FROM issues
         WHERE deleted_at IS NULL AND resolution = 'open' GROUP BY kind, severity ORDER BY kind, severity`,
      ).map((r) => ({ kind: String(r.kind), severity: String(r.severity), n: Number(r.n) })),
    ),
    coverage: withDb(dir, (q) => {
      const [r] = q(
        `SELECT count(*) AS total, coalesce(sum(json_type(data, '$.target') = 'object'), 0) AS mapped
         FROM items WHERE ${ROUTES}`,
        adapter,
      );
      return { routes: Number(r.total), mapped: Number(r.mapped) };
    }),
  };
}

export type IssueGroup = "kind" | "severity" | "stage";
export type IssueFilter = {
  kind?: string[];
  severity?: string[];
  stage?: string[];
  status?: "open" | "all";
  q?: string;
  group?: IssueGroup;
};
const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const marks = (xs: unknown[]) => xs.map(() => "?").join(",");

/**
 * Issues, filtered and paged, with counts per kind, severity and stage for the filter bar (each counted under
 * the other filters, so a count says what adding that value would show). `group` sorts by that field first and
 * tags each row with it. `full` (view_raw members) adds message, stage, resolution and item id, and allows
 * searching messages and filtering by stage. Share views get only kind, severity and item title, open issues
 * only: messages can echo field or submission values.
 */
export function issuesPage(dir: string, page: number, full: boolean, f: IssueFilter = {}) {
  return withDb(dir, (q) => {
    type Field = "kind" | "severity" | "stage";
    const where = (skip?: Field) => {
      const w = ["i.deleted_at IS NULL"];
      const a: string[] = [];
      if (!full || f.status !== "all") w.push("i.resolution = 'open'");
      const any = (col: Field, vs?: string[]) => {
        if (!vs?.length || skip === col || (col === "stage" && !full)) return;
        w.push(`i.${col} IN (${marks(vs)})`);
        a.push(...vs);
      };
      any("kind", f.kind);
      any("severity", f.severity);
      any("stage", f.stage);
      if (full && f.q) {
        w.push("i.message LIKE ? ESCAPE '\\'");
        a.push(like(f.q));
      }
      return { sql: w.join(" AND "), a };
    };
    const count = (by: Field) => {
      const { sql, a } = where(by);
      return q(
        `SELECT i.${by} AS k, count(*) AS n FROM issues i WHERE ${sql} GROUP BY i.${by} ORDER BY n DESC, k`,
        ...a,
      ).map((r) => ({ key: String(r.k), n: Number(r.n) }));
    };
    const { sql, a } = where();
    const group = f.group === "stage" && !full ? undefined : f.group;
    const total = Number(q(`SELECT count(*) AS n FROM issues i WHERE ${sql}`, ...a)[0].n);
    const sev = "CASE i.severity WHEN 'error' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END";
    const order = group ? `${group === "severity" ? sev : `i.${group}`}, ${sev}, i.id` : `${sev}, i.id`;
    const rows = q(
      `SELECT i.id, i.kind, i.severity, i.message, i.stage, i.resolution, i.item_id,
         (SELECT t.source_id FROM items t WHERE t.id = i.item_id) AS source_id,
         (SELECT coalesce(json_extract(t.data, '$.title'), json_extract(t.data, '$.filename'))
            FROM items t WHERE t.id = i.item_id) AS item_title
       FROM issues i WHERE ${sql}
       ORDER BY ${order} LIMIT ${PAGE_SIZE} OFFSET ?`,
      ...a,
      (page - 1) * PAGE_SIZE,
    ).map((r) => ({
      kind: String(r.kind),
      severity: String(r.severity),
      itemTitle: r.item_title == null ? null : String(r.item_title),
      ...(group ? { group: String(r[group]) } : {}),
      ...(full
        ? {
            message: String(r.message),
            stage: String(r.stage),
            resolution: String(r.resolution),
            itemId: String(r.item_id),
            id: String(r.id),
            /** The item's id in the source (what `[[skip]]` names); null when the issue has no item. */
            sourceId: r.source_id == null ? null : String(r.source_id),
          }
        : {}),
    }));
    return {
      ...pageOf(rows, total, page),
      kinds: count("kind"),
      severities: count("severity"),
      stages: full ? count("stage") : [],
    };
  });
}

type Sp = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : undefined;
/** A comma list from a search param, keeping only values that pass `ok`; undefined when none do. */
const list = (v: string | string[] | undefined, ok: (x: string) => boolean) => {
  const xs = (one(v) ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter((x) => x && ok(x));
  return xs.length ? [...new Set(xs)].slice(0, 50) : undefined;
};
const token = (x: string) => /^[a-z0-9][a-z0-9_-]{0,63}$/.test(x);
const oneOf =
  <T extends string>(...xs: T[]) =>
  (x: string): x is T =>
    (xs as string[]).includes(x);

/** Filters from a page's search params; anything unexpected is ignored. */
export const issueFilter = (sp: Sp): IssueFilter => ({
  kind: list(sp.kind, token),
  severity: list(sp.severity, oneOf("error", "warning", "info")),
  stage: list(sp.stage, token),
  status: sp.status === "all" ? "all" : "open",
  q: one(sp.q),
  group: [one(sp.group)].find((g) => g && oneOf("kind", "severity", "stage")(g)) as IssueGroup | undefined,
});

export type UrlGroup = "section" | "status" | "mapping";
export type UrlFilter = {
  mapping?: ("mapped" | "unmapped")[];
  status?: ("2xx" | "3xx" | "4xx" | "5xx" | "none")[];
  target?: string[];
  q?: string;
  group?: UrlGroup;
};
export const urlFilter = (sp: Sp): UrlFilter => ({
  // `show=` is the old single-choice param; old links keep working.
  mapping: list(sp.mapping ?? sp.show, oneOf("mapped", "unmapped")) as UrlFilter["mapping"],
  status: list(sp.status, oneOf("2xx", "3xx", "4xx", "5xx", "none")) as UrlFilter["status"],
  target: list(sp.target, token),
  q: one(sp.q),
  group: [one(sp.group)].find((g) => g && oneOf("section", "status", "mapping")(g)) as UrlGroup | undefined,
});

/** SQL for one route's derived fields (url, status class, mapping, target type, first path section). */
const U = {
  url: "json_extract(r.data, '$.url')",
  mapping: "CASE json_type(r.data, '$.target') WHEN 'object' THEN 'mapped' ELSE 'unmapped' END",
  status:
    "CASE WHEN json_extract(r.data, '$.http_status') IS NULL THEN 'none' ELSE (CAST(json_extract(r.data, '$.http_status') AS INTEGER) / 100) || 'xx' END",
  target:
    "CASE json_type(r.data, '$.target') WHEN 'object' THEN (SELECT key FROM json_each(r.data, '$.target')) ELSE 'none' END",
};
// Path after the host (or the whole relative url), then its first segment; the site root is "(home)".
const PATH = `ltrim(CASE WHEN instr(${U.url}, '://') > 0 THEN CASE WHEN instr(substr(${U.url}, instr(${U.url}, '://') + 3), '/') > 0 THEN substr(substr(${U.url}, instr(${U.url}, '://') + 3), instr(substr(${U.url}, instr(${U.url}, '://') + 3), '/')) ELSE '' END ELSE coalesce(${U.url}, '') END, '/')`;
const SECTION = `CASE WHEN ${PATH} = '' THEN '(home)' WHEN instr(${PATH}, '/') > 0 THEN substr(${PATH}, 1, instr(${PATH}, '/') - 1) ELSE ${PATH} END`;

function urlWhere(f: UrlFilter, skip?: "mapping" | "status" | "target") {
  const w: string[] = [];
  const a: string[] = [];
  const any = (col: "mapping" | "status" | "target", vs?: string[]) => {
    if (!vs?.length || skip === col) return;
    w.push(`${U[col]} IN (${marks(vs)})`);
    a.push(...vs);
  };
  any("mapping", f.mapping);
  any("status", f.status);
  any("target", f.target);
  if (f.q) {
    w.push(`${U.url} LIKE ? ESCAPE '\\'`);
    a.push(like(f.q));
  }
  return { sql: w.map((x) => ` AND ${x}`).join(""), a };
}

/** The adapter's routes (see ROUTES), filtered, grouped and paged, with per-field counts for the filter bar. */
export function urlsPage(dir: string, page: number, f: UrlFilter = {}) {
  const adapter = adapterOf(dir);
  return withDb(dir, (q) => {
    const count = (by: "mapping" | "status" | "target") => {
      const { sql, a } = urlWhere(f, by);
      return q(
        `SELECT ${U[by]} AS k, count(*) AS n FROM items r WHERE ${R_ROUTES}${sql} GROUP BY k ORDER BY n DESC, k`,
        adapter,
        ...a,
      ).map((r) => ({ key: String(r.k), n: Number(r.n) }));
    };
    const mappings = count("mapping");
    const n = (k: string) => mappings.find((m) => m.key === k)?.n ?? 0;
    const counts = { all: n("mapped") + n("unmapped"), mapped: n("mapped"), unmapped: n("unmapped") };
    const { sql, a } = urlWhere(f);
    const total = Number(q(`SELECT count(*) AS n FROM items r WHERE ${R_ROUTES}${sql}`, adapter, ...a)[0].n);
    const groupSql = f.group === "section" ? SECTION : f.group ? U[f.group] : null;
    const rows = q(
      `SELECT ${U.url} AS url, json_extract(r.data, '$.http_status') AS status, ${U.target} AS target,
         (SELECT coalesce(json_extract(t.data, '$.title'), json_extract(t.data, '$.filename'), json_extract(t.data, '$.url'))
            FROM items t WHERE t.id = (SELECT value FROM json_each(r.data, '$.target'))) AS target_title,
         (SELECT json_extract(t.data, '$.path')
            FROM items t WHERE t.id = (SELECT value FROM json_each(r.data, '$.target'))) AS target_path,
         ${
           hasIssues(q)
             ? `(SELECT count(*) FROM issues i WHERE i.deleted_at IS NULL AND i.resolution = 'open' AND i.severity = 'error'
            AND i.item_id IN (r.id, coalesce((SELECT value FROM json_each(r.data, '$.target')), '')))`
             : "0"
         } AS errors
         ${groupSql ? `, ${groupSql} AS grp` : ""}
       FROM items r WHERE ${R_ROUTES}${sql}
       ORDER BY ${groupSql ? "grp, " : ""}lower(coalesce(${U.url}, '')), r.id LIMIT ${PAGE_SIZE} OFFSET ?`,
      adapter,
      ...a,
      (page - 1) * PAGE_SIZE,
    ).map((r) => ({
      url: String(r.url ?? ""),
      status: r.status == null ? null : Number(r.status),
      target: String(r.target),
      targetTitle: r.target_title == null ? null : String(r.target_title),
      /** The new site's path for the mapped item, when it has one. */
      targetPath: r.target_path == null ? null : String(r.target_path),
      /** Open error issues on this URL or the item it maps to. */
      errors: Number(r.errors ?? 0),
      ...(groupSql ? { group: String(r.grp) } : {}),
    }));
    return { ...pageOf(rows, total, page), counts, statuses: count("status"), targets: count("target") };
  });
}

/** Every adapter route, unpaged, for the URL structure views (lib/url-tree.ts), under the same filters. */
export function urlRows(dir: string, f: UrlFilter = {}) {
  const adapter = adapterOf(dir);
  const { sql, a } = urlWhere(f);
  return withDb(dir, (q) => {
    // Open errors per item, counted once here rather than per route (issues has no item_id index).
    const errs = new Map<string, number>();
    for (const r of !hasIssues(q)
      ? []
      : q(
          `SELECT item_id, count(*) AS n FROM issues
       WHERE deleted_at IS NULL AND resolution = 'open' AND severity = 'error' AND item_id != '' GROUP BY item_id`,
        ))
      errs.set(String(r.item_id), Number(r.n));
    return q(
      `SELECT r.id, ${U.url} AS url, json_extract(r.data, '$.http_status') AS status,
         json_type(r.data, '$.target') = 'object' AS mapped,
         (SELECT value FROM json_each(r.data, '$.target')) AS target_id
       FROM items r WHERE ${R_ROUTES}${sql} ORDER BY lower(coalesce(${U.url}, '')), r.id`,
      adapter,
      ...a,
    ).map((r) => ({
      url: String(r.url ?? ""),
      status: r.status == null ? null : Number(r.status),
      mapped: Number(r.mapped) === 1,
      errors:
        (errs.get(String(r.id)) ?? 0) + (r.target_id == null ? 0 : (errs.get(String(r.target_id)) ?? 0)),
    }));
  });
}

/** Names of the .html/.json files directly under reports/. This list is the only way a name reaches the filesystem. */
export function listReports(dir: string) {
  try {
    return readdirSync(join(dir, "reports"), { withFileTypes: true })
      .filter((e) => e.isFile() && /\.(html|json)$/.test(e.name))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}
