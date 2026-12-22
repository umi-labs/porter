import { describe, expect, test } from "vitest";
import { runError } from "@/components/run-form";
import { homeRow } from "./home";
import { groupIssues } from "./issue-groups";
import { kindLabel, stageLabel } from "./issue-kinds";
import type { StageView, Summary } from "./stage-state";
import { stageLook, staleSummary } from "./view-parts";

const sum = (o: Partial<Summary> = {}): Summary => ({
  done: 0,
  partial: 0,
  skipped: 0,
  failed: 0,
  errors: 0,
  warnings: 0,
  infos: 0,
  interrupted: false,
  ...o,
});
const view = (
  stage: StageView["stage"],
  state: StageView["state"],
  s: Summary | null,
  o: Partial<StageView> = {},
) =>
  ({
    stage,
    state,
    stale: null,
    run: s && { id: "1", stage, startedAt: "a", endedAt: "b", summary: s, dryRun: false },
    ...o,
  }) as StageView;

describe("stage counts", () => {
  test("failed items and their error issues are not added together", () => {
    const t = stageLook(view("extract", "errors", sum({ done: 1479, failed: 14511, errors: 14511 })), false);
    expect(t.label).toBe("14,511 errors");
    expect(t.sub).toBe("1,479 done · 14,511 failed");
    expect(stageLook(view("extract", "errors", sum({ failed: 3 })), false).label).toBe("3 failed");
    expect(stageLook(view("extract", "errors", sum({ failed: 3, errors: 3 })), true).label).toBe("3 to fix");
  });
  test("a clean stage that wrote nothing is not green", () => {
    expect(stageLook(view("schema", "clean", sum()), false)).toMatchObject({
      state: "skipped",
      label: "Nothing to do",
    });
    expect(stageLook(view("schema", "clean", sum({ done: 2 })), false).state).toBe("clean");
  });
  test("a dry run that would write nothing is a warning", () => {
    const v = view("load", "dry-run", sum({ skipped: 19986 }));
    expect(stageLook(v, false)).toMatchObject({ sub: "Would write nothing · 19,986 skipped", warn: true });
    expect(stageLook(view("load", "dry-run", sum({ done: 4 })), false).warn).toBeUndefined();
  });
});

describe("stale summary", () => {
  test("one line for a run of stages made stale by the same upstream", () => {
    const vs = [
      view("extract", "errors", sum()),
      ...(["normalise", "schema", "load", "verify"] as const).map((s) =>
        view(s, "clean", sum({ done: 1 }), { stale: "extract re-ran since" }),
      ),
    ];
    expect(staleSummary(vs, false)).toEqual({
      text: "Normalise → Verify are out of date because Extract re-ran.",
      stages: ["normalise", "schema", "load", "verify"],
    });
    expect(staleSummary(vs, true)?.text).toBe("Normalise → Verify need re-running.");
    expect(staleSummary([view("extract", "clean", sum({ done: 1 }))], false)).toBeNull();
  });
});

describe("issue groups", () => {
  test("groups by kind and message template, errors first then by count", () => {
    const row = (kind: string, severity: string, message: string, stage = "extract") => ({
      id: message,
      sourceId: null,
      kind,
      severity,
      message,
      stage,
      itemTitle: null,
      resolution: "open",
    });
    const g = groupIssues([
      row("unmapped-field", "warning", 'hotelBreak "A" has unpublished changes'),
      row("unmapped-field", "warning", 'hotelBreak "B" has unpublished changes', "normalise"),
      row("unmapped-field", "warning", 'hotelBreak "C" has unpublished changes'),
      row("missing-media", "error", "image-7179eaad1f-1200x857-jpg: downloaded file doesn't match"),
      row("missing-media", "error", "image-88aa77bb2c-800x600-png: downloaded file doesn't match"),
    ]);
    expect(g.map((x) => [x.severity, x.count])).toEqual([
      ["error", 2],
      ["warning", 3],
    ]);
    expect(g[0].template).toBe("… downloaded file doesn't match");
    expect(g[1].stages).toEqual(["extract", "normalise"]);
  });
});

describe("words", () => {
  test("kinds and stages read as words", () => {
    expect(kindLabel("missing-media")).toBe("Missing media");
    expect(kindLabel("some_new-kind")).toBe("Some new kind");
    expect(stageLabel("schema-check")).toBe("Schema");
  });
  test("run refusals say what to do", () => {
    expect(runError(0)).toMatch(/Couldn’t reach the hub/);
    expect(runError(409)).toMatch(/Wait for it to finish/);
    expect(runError(400, "No dry run")).toBe("No dry run. Change the run and try again.");
    expect(runError(503)).toMatch(/Try again/);
  });
  test("home rows: failed runs and errors sort first and say what to do", () => {
    const run = {
      id: "r",
      state: "failed",
      exitCode: 1,
      apply: false,
      stages: ["all"],
      createdAt: new Date(),
    };
    expect(homeRow("a", { status: null }, run)).toMatchObject({ weight: 1, next: { href: "/p/a/runs/r" } });
    const errs = homeRow("a", { status: { stage_views: {}, open_issues: { error: 3 } } }, undefined);
    expect(errs).toMatchObject({ errors: 3, weight: 2, next: { href: "/p/a/issues?severity=error" } });
    expect(homeRow("a", null, undefined).next?.label).toBe("Set it up");
  });
});
