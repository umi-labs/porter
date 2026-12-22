import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { parseSkipped, readSkipped, skippedCsv } from "./skipped";

const ROW = {
  item: "0193c1a2-7b3c-7d4e-8f90-123456789abc",
  source_id: "drafts.f3bf1d41",
  type: "hotel",
  title: "La Cour des Consuls",
  kind: "config",
  reason: "skipped in porter.toml: Duplicate draft",
  stage: "normalise",
  source_url: null,
};

describe("skipped.json", () => {
  test("parses rows; tolerates nulls, unknown kinds and odd urls; drops junk", () => {
    const rows = parseSkipped(
      JSON.stringify([
        ROW,
        { ...ROW, kind: "something-new", source_url: "https://old.example.com/a", title: null },
        { ...ROW, source_url: "javascript:alert(1)" },
        "not a row",
        { ...ROW, source_id: 42, extra: true },
      ]),
    );
    expect(rows).toHaveLength(4);
    expect(rows[0]).toEqual(ROW);
    expect(rows[1]).toMatchObject({ kind: "auto", source_url: "https://old.example.com/a", title: "" });
    expect(rows[2].source_url).toBeNull();
    expect(rows[3].source_id).toBe("42");
    expect(() => parseSkipped("{}")).toThrow();
  });

  test("readSkipped: null when missing or unreadable", () => {
    const dir = mkdtempSync(join(tmpdir(), "skipped-"));
    try {
      expect(readSkipped(dir)).toBeNull();
      mkdirSync(join(dir, "reports"));
      writeFileSync(join(dir, "reports", "skipped.json"), "nope");
      expect(readSkipped(dir)).toBeNull();
      writeFileSync(join(dir, "reports", "skipped.json"), JSON.stringify([ROW]));
      expect(readSkipped(dir)).toEqual([ROW]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("CSV quotes fields and defuses formulas", () => {
    const csv = skippedCsv([{ ...ROW, title: 'Say "hi", then\nleave', reason: "=HYPERLINK(1)" } as never]);
    const [head, body] = csv.split("\r\n");
    expect(head).toBe("title,type,source_id,source_url,kind,reason,stage,item");
    expect(body.startsWith(`"Say ""hi"", then\nleave",hotel,drafts.f3bf1d41,,config,`)).toBe(true);
    expect(csv).toContain(`'=HYPERLINK(1)`);
    expect(csv.endsWith("\r\n")).toBe(true);
  });
});
