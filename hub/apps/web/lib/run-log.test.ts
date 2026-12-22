import { describe, expect, test } from "vitest";
import { RunDigest, stageChip, stageLabel, template } from "./run-log";

const issue = (item: string, message: string) => ({
  event: "issue-opened",
  issue: { id: item, kind: "missing-media", severity: "error", item, stage: "extract", message },
});

describe("run log digest", () => {
  test("identical errors on different items fold into one group with examples", () => {
    const d = new RunDigest();
    for (let n = 0; n < 14511; n++)
      d.add(
        issue(
          `image-${n}abcdef-1200x800-jpg`,
          `image-${n}abcdef-1200x800-jpg: downloaded file doesn't match Sanity's SHA-1`,
        ),
      );
    d.add({
      event: "issue-opened",
      issue: { kind: "slug", severity: "warning", item: null, message: "duplicate slug" },
    });
    const g = d.sortedGroups();
    expect(g).toHaveLength(2);
    expect(g[0]).toMatchObject({
      severity: "error",
      count: 14511,
      template: "…: downloaded file doesn't match Sanity's SHA-1",
    });
    expect(g[0].examples).toHaveLength(5);
    expect(d.tail(false).length).toBeLessThanOrEqual(2000);
    expect(d.lines).toBe(14512);
  });

  test("ids, hashes and urls without an item still group", () => {
    expect(template({ message: "asset 9f86d081884c7d65 at https://cdn.x/a.jpg failed (404)" })).toBe(
      template({ message: "asset 1b4f0e9851971998 at https://cdn.x/b.png failed (500)" }),
    );
  });

  test("stage timings and the result come from stored timestamps", () => {
    const d = new RunDigest();
    d.add({ event: "stage-started", stage: "analyse", at: "2026-12-21T10:00:00Z" });
    d.add({
      event: "progress",
      stage: "analyse",
      done: 3,
      total: 10,
      label: "docs",
      at: "2026-12-21T10:01:00Z",
    });
    d.add({
      event: "stage-finished",
      stage: "analyse",
      summary: {
        done: 10,
        partial: 0,
        skipped: 0,
        failed: 0,
        errors: 0,
        warnings: 0,
        infos: 0,
        interrupted: false,
      },
      at: "2026-12-21T10:12:00Z",
    });
    d.add({ event: "hub-result", version: 7, at: "2026-12-21T10:12:05Z" });
    const { startedAt, endedAt } = d.stages.analyse;
    expect((endedAt ?? 0) - (startedAt ?? 0)).toBe(12 * 60_000);
    expect(d.resultVersion).toBe(7);
    expect(d.lastAt).toBe(Date.parse("2026-12-21T10:12:05Z"));
    expect(d.tail(false).at(-1)?.text).toBe("✓ Saved the result as v7");
  });

  test("a finished run's replay shows nothing terminal until the end arrives, then settles once", () => {
    const d = new RunDigest();
    const run = () => ({ ended: d.ended, dryRun: true, apply: false });
    d.add({ event: "stage-started", stage: "extract" });
    d.add({ event: "progress", stage: "extract", done: 50, total: 100, label: "assets" });
    // Mid-replay: extract is still in progress and later stages are only waiting.
    expect(stageChip(d.stages.extract, "extract", run())).toEqual({ state: "running", label: "50%" });
    expect(stageChip(d.stages.load, "load", run())).toEqual({ state: "not-run", label: "Waiting" });
    expect(stageChip(undefined, "verify", run()).label).toBe("Waiting");
    d.end();
    expect(stageChip(d.stages.extract, "extract", run())).toEqual({
      state: "interrupted",
      label: "Stopped at 50%",
    });
    expect(stageChip(d.stages.load, "load", run())).toEqual({ state: "not-run", label: "Didn’t run" });
    expect(stageChip(undefined, "verify", run())).toEqual({ state: "skipped", label: "Skipped" });
  });

  test("stage names have one style", () => {
    expect(stageLabel("analyse")).toBe("Analyse");
    expect(stageLabel("schema-check")).toBe("Schema");
  });
});
