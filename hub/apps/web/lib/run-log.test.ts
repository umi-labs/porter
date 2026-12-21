import { describe, expect, test } from "vitest";
import { RunDigest, template } from "./run-log";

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
});
