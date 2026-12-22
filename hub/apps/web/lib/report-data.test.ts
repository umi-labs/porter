import { describe, expect, test } from "vitest";
import { readFlow, readIssues, reportTitle } from "./report-data";

describe("readFlow", () => {
  const flow = {
    v: 1,
    counted_at: "2026-12-21T14:15:11.035Z",
    nodes: [
      {
        id: "src:page",
        column: "source",
        kind: "doc-type",
        title: "Pages",
        summary: "",
        enabled: true,
        counts: { items_in: 10, ok: 8, skipped: 1, failed: 1, dropped: 0 },
      },
      {
        id: "src:hero",
        column: "source",
        kind: "block-type",
        title: "Hero",
        summary: "",
        enabled: true,
        counts: { items_in: 5, ok: 5, skipped: 0, failed: 0, dropped: 0 },
      },
      {
        id: "src:orphan",
        column: "source",
        kind: "doc-type",
        title: "Orphans",
        summary: "",
        enabled: true,
        counts: null,
      },
      {
        id: "tidy:merge",
        column: "tidy",
        kind: "merge-types",
        title: "Merge",
        summary: "s",
        enabled: true,
        counts: null,
      },
      {
        id: "dst:page",
        column: "destination",
        kind: "collection",
        title: "Page",
        summary: "",
        enabled: true,
        counts: null,
      },
    ],
    edges: [
      { from: "src:page", to: "tidy:merge", count: 10 },
      { from: "tidy:merge", to: "dst:page", count: 10 },
      { from: "src:hero", to: "dst:page", count: 5 },
    ],
  };
  test("follows tidy-ups through to destinations and totals the sources", () => {
    const f = readFlow(flow);
    expect(f?.groups.map((g) => g.label)).toEqual(["Content types", "Blocks"]);
    const pages = f?.groups[0].rows.find((r) => r.id === "src:page");
    expect(pages?.to).toEqual([{ title: "Page", count: 10 }]);
    expect(f?.groups[0].rows.find((r) => r.id === "src:orphan")?.to).toEqual([]);
    expect(f?.totals).toEqual({ in: 15, ok: 13, skipped: 1, failed: 1, dropped: 0 });
    expect(f?.tidy.map((r) => r.id)).toEqual(["tidy:merge"]);
  });
  test("rejects something that isn't a flow", () => {
    expect(readFlow([])).toBeNull();
    expect(readFlow({ nodes: 1 })).toBeNull();
  });
});

describe("readIssues", () => {
  test("puts errors first and tolerates missing fields", () => {
    const r = readIssues([
      { kind: "a", severity: "info", message: "i" },
      { severity: "error", message: "e" },
      { kind: "c", severity: "weird", message: "w" },
    ]);
    expect(r?.map((i) => [i.severity, i.kind])).toEqual([
      ["error", "issue"],
      ["info", "a"],
      ["info", "c"],
    ]);
  });
  test("rejects non-lists and entries without a message", () => {
    expect(readIssues({})).toBeNull();
    expect(readIssues([{ kind: "x" }])).toBeNull();
  });
});

test("reportTitle names known reports and tidies unknown ones", () => {
  expect(reportTitle("flow.json")).toBe("Content flow");
  expect(reportTitle("my_report.json")).toBe("my report");
});
