import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  connect,
  issueResolution,
  organization,
  project,
  projectMember,
  projectVersion,
  user,
} from "@porter-hub/db";
import { runMigrations } from "@porter-hub/db/migrate";
import { freshDb } from "@porter-hub/db/test-helper";
import { skipEntries } from "@porter-hub/porter/config";
import { packTarZst } from "@porter-hub/storage/tar";
import { desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { pendingResolutions, resolveIssue, skipItems, undoResolution, unskipItem } from "./issue-actions";
import { HttpError } from "./projects";
import { cancelRun, createRun } from "./runs";
import { versionDir } from "./snapshot-reader";
import { keys, putFile } from "./storage";

let fresh: Awaited<ReturnType<typeof freshDb>>;
let conn: ReturnType<typeof connect>;
let pid: string;
let tmp: string;
const as = (id: string) => ({ id });
const status = (p: Promise<unknown>) =>
  p.then(
    () => 200,
    (e) => (e instanceof HttpError ? e.status : Promise.reject(e)),
  );
const ERR1 = "0193c1a2-7b3c-7d4e-8f90-000000000001";
const ERR2 = "0193c1a2-7b3c-7d4e-8f90-000000000002";
const TOML = `# Acme: keep this comment
[project]
name = "Acme"

[source]
adapter = "sanity"

[destination]
adapter = "payload"
url = "https://cms.example.com"
api_key_env = "PAYLOAD_API_KEY"
`;
const latest = async () =>
  (
    await conn.db
      .select()
      .from(projectVersion)
      .where(eq(projectVersion.projectId, pid))
      .orderBy(desc(projectVersion.number))
      .limit(1)
  )[0];
const tomlNow = async () => readFileSync(join(await versionDir(await latest()), "porter.toml"), "utf8");

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "issue-actions-test-"));
  fresh = await freshDb();
  await runMigrations(fresh.url);
  conn = connect(fresh.url);
  const now = new Date();
  for (const id of ["dev", "viewer"])
    await conn.db
      .insert(user)
      .values({ id, name: id, email: `${id}@x.test`, emailVerified: true, createdAt: now, updatedAt: now });
  await conn.db.insert(organization).values({ id: "org", name: "Umi", slug: "umi", createdAt: now });
  const [p] = await conn.db.insert(project).values({ orgId: "org", name: "Acme", slug: "acme" }).returning();
  pid = p.id;
  await conn.db.insert(projectMember).values([
    { projectId: pid, userId: "dev", role: "developer" },
    { projectId: pid, userId: "viewer", role: "viewer" },
  ]);

  // v1: porter.toml + a project.db with two open errors and a finished load dry run.
  const dir = mkdtempSync(join(tmp, "v1-"));
  writeFileSync(join(dir, "porter.toml"), TOML);
  const db = new DatabaseSync(join(dir, "project.db"));
  db.exec(`CREATE TABLE issues (id TEXT PRIMARY KEY, severity TEXT, resolution TEXT, deleted_at TEXT);
    CREATE TABLE runs (id TEXT, stage TEXT, dry_run INTEGER, ended_at TEXT, deleted_at TEXT);
    INSERT INTO issues VALUES ('${ERR1}', 'error', 'open', NULL), ('${ERR2}', 'error', 'open', NULL);
    INSERT INTO runs VALUES ('r', 'load', 1, '2026-01-01', NULL);`);
  db.close();
  const out = join(tmp, "v1.tar.zst");
  await packTarZst(dir, out);
  const sha = createHash("sha256").update(readFileSync(out)).digest("hex");
  const key = keys.snapshot(pid, randomUUID());
  await putFile(key, out, sha, statSync(out).size);
  await conn.db
    .insert(projectVersion)
    .values({ projectId: pid, number: 1, snapshotKey: key, snapshotSha256: sha, size: 1 });
});
afterAll(async () => {
  await conn?.client.end();
  await fresh?.drop();
  if (tmp) await rm(tmp, { recursive: true, force: true });
});

describe("skip an item", () => {
  test("adds and removes [[skip]] as new versions, keeping comments", async () => {
    const input = { sourceIds: ["drafts.f3bf1d41"], reason: "Duplicate draft; ask client" };
    expect(await status(skipItems(conn.db, as("viewer"), "acme", input))).toBe(403);
    expect(await status(skipItems(conn.db, as("dev"), "acme", { ...input, reason: " " }))).toBe(400);
    expect(await skipItems(conn.db, as("dev"), "acme", input)).toEqual({ number: 2 });
    const t = await tomlNow();
    expect(t.startsWith(TOML.trimEnd())).toBe(true);
    expect(skipEntries(t)).toEqual([{ id: "drafts.f3bf1d41", reason: "Duplicate draft; ask client" }]);
    expect((await latest()).message).toBe("skipped drafts.f3bf1d41 on the hub");
    // project.db carried over.
    expect(statSync(join(await versionDir(await latest()), "project.db")).size).toBeGreaterThan(0);

    expect(await unskipItem(conn.db, as("dev"), "acme", { sourceId: "drafts.f3bf1d41" })).toEqual({
      number: 3,
    });
    expect((await tomlNow()).trimEnd()).toBe(TOML.trimEnd());
  });

  test("skips several with one reason in one version, each once", async () => {
    const before = (await latest()).number;
    expect(await status(skipItems(conn.db, as("dev"), "acme", { sourceIds: [], reason: "gone" }))).toBe(400);
    const sourceIds = ["a", 'b "quoted"', "a"];
    expect(await skipItems(conn.db, as("dev"), "acme", { sourceIds, reason: "gone" })).toEqual({
      number: before + 1,
    });
    expect(skipEntries(await tomlNow())).toEqual([
      { id: "a", reason: "gone" },
      { id: 'b "quoted"', reason: "gone" },
    ]);
    expect((await latest()).message).toBe("skipped 2 items on the hub");
  });

  test("refused while a run is active", async () => {
    const r = await createRun(conn.db, as("dev"), "acme", { stages: ["analyse"] });
    expect(await status(skipItems(conn.db, as("dev"), "acme", { sourceIds: ["x"], reason: "y" }))).toBe(409);
    await cancelRun(conn.db, as("dev"), "acme", r.id);
  });
});

describe("resolve an issue", () => {
  test("pending until a run applies it; replaceable; undoable; counted by the apply gate", async () => {
    const input = { issueId: ERR1, as: "wont-fix", note: "client said drop it" };
    expect(await status(resolveIssue(conn.db, as("viewer"), "acme", input))).toBe(403);
    expect(await status(resolveIssue(conn.db, as("dev"), "acme", { ...input, note: "" }))).toBe(400);
    expect(await status(resolveIssue(conn.db, as("dev"), "acme", { ...input, as: "fixed" }))).toBe(400);
    expect(await status(resolveIssue(conn.db, as("dev"), "acme", { ...input, issueId: randomUUID() }))).toBe(
      404,
    );
    await resolveIssue(conn.db, as("dev"), "acme", input);
    await resolveIssue(conn.db, as("dev"), "acme", {
      ...input,
      as: "handled",
      note: "fixed by hand in Payload",
    });
    expect([...(await pendingResolutions(conn.db, pid))]).toEqual([
      [ERR1, { resolution: "handled", note: "fixed by hand in Payload" }],
    ]);

    const apply = () =>
      status(
        createRun(conn.db, as("dev"), "acme", {
          stages: ["load"],
          apply: true,
          confirm_host: "cms.example.com",
        }),
      );
    expect(await apply()).toBe(400); // ERR2 still open
    await resolveIssue(conn.db, as("dev"), "acme", { issueId: ERR2, as: "wont-fix", note: "n/a" });
    expect(await apply()).toBe(200);
    // No undo while that run is active (it may be applying it).
    expect(await status(undoResolution(conn.db, as("dev"), "acme", { issueId: ERR2 }))).toBe(409);
    const [active] = await conn.db.select().from(issueResolution).where(eq(issueResolution.issueId, ERR2));
    expect(active.appliedAt).toBeNull();
  });

  test("undo removes a pending resolution", async () => {
    const { run } = await import("@porter-hub/db");
    await conn.db.delete(run).where(eq(run.projectId, pid));
    await undoResolution(conn.db, as("dev"), "acme", { issueId: ERR2 });
    expect([...(await pendingResolutions(conn.db, pid)).keys()]).toEqual([ERR1]);
    expect(await status(undoResolution(conn.db, as("dev"), "acme", { issueId: ERR2 }))).toBe(404);
  });
});
