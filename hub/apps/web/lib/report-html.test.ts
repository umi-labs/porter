import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { loadReport, serveTable, wantsPage } from "./report";
import { reportNames } from "./report-data";
import { readHtmlReport } from "./report-html";
import { chartOf, countsOf, facets, viewRows } from "./report-table";

/** The markup porter writes (crates/porter-engine/src/report/mod.rs `page`). */
const page = (
  body: string,
  meta = "Project <strong>k</strong> · run 2026-12-21T13:35:46.531Z · porter 2.2.0",
) =>
  `<!DOCTYPE html><html><head><style>x{}</style></head><body><main><header><h1>Verify report</h1><p class="muted">${meta}</p></header>${body}</main></body></html>`;
const tbl = (cols: string[], rows: string[][]) =>
  `<div class="scroll"><table><thead><tr>${cols.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`)
    .join("")}</tbody></table></div>`;
const tableAt = (html: string, i = 0) => {
  const b = readHtmlReport(html)?.sections[i].blocks[0];
  if (b?.t !== "table") throw new Error("not a table");
  return b.table;
};

describe("readHtmlReport", () => {
  test("header, stats, sections, and empty sections in one list", () => {
    const r = readHtmlReport(
      page(
        `<div class="stats"><div class="stat"><div class="n">12</div><div class="muted">Passed</div></div></div><h2>Forms</h2><p class="muted">None.</p><h2>Issues</h2><p class="muted">No issues.</p><h2>References</h2><p class="muted">3 references checked; 0 problems.</p>`,
      ),
    );
    expect(r).toMatchObject({
      title: "Verify report",
      intro: null,
      ranAt: "2026-12-21T13:35:46.531Z",
      stats: [{ label: "Passed", value: "12" }],
      empty: ["Forms", "Issues"],
    });
    expect(r?.sections.map((s) => s.title)).toEqual(["References"]);
  });
  test("an unfinished run has no date", () => {
    expect(readHtmlReport(page("", "Project k · run no finished run · porter 2.2.0"))).toMatchObject({
      ranAt: null,
      intro: null,
    });
  });
  test("status counts become a column each", () => {
    const t = tableAt(
      page(
        `<h2>X</h2>${tbl(
          ["Type", "Results"],
          [
            ["doc", "5 done, 1 failed"],
            ["route", "2 skipped"],
          ],
        )}`,
      ),
    );
    expect(t).toEqual({
      cols: ["Type", "Done", "Skipped", "Failed"],
      rows: [
        ["doc", "5", "0", "1"],
        ["route", "0", "2", "0"],
      ],
    });
  });
  test("issue kinds merge into one table; a colspan row is padded", () => {
    const d = (k: string, sev: string) =>
      `<details><summary>${k} <span class="badge">1</span></summary>${tbl(["Severity", "Message"], [[`<span class="sev">${sev}</span>`, "m"]])}</details>`;
    expect(tableAt(page(`<h2>Issues</h2>${d("a", "error")}${d("b", "info")}`))).toEqual({
      cols: ["Kind", "Severity", "Message"],
      rows: [
        ["a", "error", "m"],
        ["b", "info", "m"],
      ],
    });
    const t = tableAt(
      page(
        `<h2>R</h2><table><thead><tr><th>A</th><th>B</th><th>C</th></tr></thead><tbody><tr><td>x</td><td colspan="2">in progress</td></tr><tr><td>y</td><td>1</td><td>2</td></tr></tbody></table>`,
      ),
    );
    expect(t.rows).toEqual([
      ["x", "in progress", ""],
      ["y", "1", "2"],
    ]);
  });
  test("columns blank in every row are left out", () => {
    const t = tableAt(
      page(
        `<h2>Items</h2>${tbl(
          ["Kind", "Title", "Reason"],
          [
            ["auto", "", "gone"],
            ["auto", "", ""],
          ],
        )}`,
      ),
    );
    expect(t).toEqual({
      cols: ["Kind", "Reason"],
      rows: [
        ["auto", "gone"],
        ["auto", ""],
      ],
    });
  });
  test("h3s are named under their h2, and the URL tree nests", () => {
    const r = readHtmlReport(
      page(
        `<h2>Collections</h2><h3><code>pages</code></h3>${tbl(["Field"], [["a"]])}<h3><code>posts</code></h3>${tbl(["Field"], [["b"]])}<h2>URL tree</h2><div class="tree"><details><summary><code>/a</code> <span class="badge">2</span></summary><ul><li><code>/b</code></li></ul></details></div>`,
        "What the site needs.",
      ),
    );
    expect(r?.intro).toBe("What the site needs.");
    expect(r?.empty).toEqual([]);
    expect(r?.sections.map((s) => s.title)).toEqual(["Collections: pages", "Collections: posts", "URL tree"]);
    expect(r?.sections[2].blocks).toEqual([
      {
        t: "tree",
        nodes: [{ label: "/a", count: "2", children: [{ label: "/b", count: null, children: [] }] }],
      },
    ]);
  });
  test("escaped markup stays text and scripts are dropped", () => {
    const t = tableAt(page(`<h2>X</h2>${tbl(["T"], [["&lt;img onerror=x&gt;<script>alert(1)</script>"]])}`));
    expect(t.rows).toEqual([["<img onerror=x>"]]);
  });
  test("HTML that isn't porter's is refused", () => {
    expect(readHtmlReport("<h1>hello</h1>")).toBeNull();
    expect(readHtmlReport("")).toBeNull();
  });
});

describe("report tables", () => {
  const t = {
    cols: ["Kind", "N", "Name"],
    rows: Array.from({ length: 10 }, (_, i) => [i % 2 ? "a, b" : "c", String(i), i === 3 ? "" : `n${i}`]),
  };
  test("facets: only repeated text values, with counts", () => {
    expect(facets(t)).toEqual([
      {
        col: 0,
        values: [
          { value: "a, b", n: 5 },
          { value: "c", n: 5 },
        ],
      },
    ]);
    expect(facets({ ...t, rows: t.rows.slice(0, 4) })).toEqual([]);
  });
  test("search, filter and sort; blanks last either way", () => {
    expect(viewRows(t, { q: "N7" }).map((r) => r[1])).toEqual(["7"]);
    expect(viewRows(t, { where: new Map([[0, new Set(["c"])]]) })).toHaveLength(5);
    expect(viewRows(t, { sort: { col: 1, desc: true } })[0][1]).toBe("9");
    for (const desc of [true, false]) expect(viewRows(t, { sort: { col: 2, desc } }).at(-1)?.[1]).toBe("3");
    expect(t.rows[0][1]).toBe("0"); // the source isn't reordered
  });
  test("countsOf refuses anything but porter's counts", () => {
    expect(countsOf("3 done, 1 failed")).toEqual({ done: 3, failed: 1 });
    for (const s of ["-", "", "3 things", "done"]) expect(countsOf(s)).toBeNull();
  });
});

describe("chartOf", () => {
  test("statuses stack, biggest first, without all-zero series", () => {
    const c = chartOf({
      cols: ["Type", "Done", "Skipped", "Failed"],
      rows: [
        ["a", "1", "0", "1"],
        ["b", "9", "0", "0"],
      ],
    });
    expect(c?.series.map((s) => [s.label, s.tone])).toEqual([
      ["Done", "ok"],
      ["Failed", "err"],
    ]);
    expect(c?.rows).toEqual([
      { label: "b", values: [9, 0] },
      { label: "a", values: [1, 1] },
    ]);
  });
  test("one status everywhere is a plain count, unless it's a failure", () => {
    const of = (c: string) =>
      chartOf({
        cols: ["Type", c],
        rows: [
          ["a", "1"],
          ["b", "2"],
        ],
      })?.series[0].tone;
    expect([of("Done"), of("Skipped"), of("Failed")]).toEqual(["main", "main", "err"]);
  });
  test("run history runs oldest to newest", () => {
    const c = chartOf({
      cols: ["Started", "Done"],
      rows: [
        ["2026-02", "2"],
        ["2026-01", "5"],
      ],
    });
    expect([c?.kind, c?.rows.map((r) => r.label)]).toEqual(["columns", ["2026-01", "2026-02"]]);
  });
  test("verify counts chart only what's missing, when something is", () => {
    const cols = ["Collection", "Loaded", "Migrated docs in destination"];
    expect(
      chartOf({
        cols,
        rows: [
          ["a", "5", "5"],
          ["b", "7", "7"],
        ],
      })?.title,
    ).toBe("Documents loaded");
    expect(
      chartOf({
        cols,
        rows: [
          ["a", "5", "3"],
          ["b", "7", "6"],
          ["c", "1", "1"],
        ],
      })?.rows,
    ).toEqual([
      { label: "a", values: [2] },
      { label: "b", values: [1] },
    ]);
  });
  test("one bar, or nothing countable, is no chart", () => {
    expect(chartOf({ cols: ["Type", "Done"], rows: [["a", "1"]] })).toBeNull();
    expect(
      chartOf({
        cols: ["Field", "From"],
        rows: [
          ["a", "x"],
          ["b", "y"],
        ],
      }),
    ).toBeNull();
  });
});

describe("loadReport", () => {
  const dir = mkdtempSync(join(tmpdir(), "rep-"));
  mkdirSync(join(dir, "reports"));
  writeFileSync(join(dir, "reports", "skipped.html"), page("<h2>Items</h2><p>x</p>"));
  writeFileSync(join(dir, "reports", "skipped.json"), "[]");
  writeFileSync(join(dir, "reports", "bad.json"), "{");
  writeFileSync(join(dir, "porter.toml"), "secret");
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  test("the skipped list opens as one report under either name, and is listed once", async () => {
    for (const n of ["skipped.html", "skipped.json"])
      expect((await loadReport(dir, n))?.html?.sections).toHaveLength(1);
    expect(reportNames(["skipped.html", "skipped.json"])).toEqual(["skipped.html"]);
    expect(reportNames(["skipped.json"])).toEqual(["skipped.json"]);
  });
  test("only files in reports/ load; an unreadable one loads empty", async () => {
    for (const n of ["../porter.toml", "porter.toml", "nope.html"])
      expect(await loadReport(dir, n)).toBeNull();
    expect(await loadReport(dir, "bad.json")).toEqual({ name: "bad.json", json: null });
  });
  test("?table serves one table's rows as inert JSON, and nothing else", async () => {
    writeFileSync(
      join(dir, "reports", "v.html"),
      page(`<h2>A</h2>${tbl(["X"], [["1"]])}<h2>B</h2>${tbl(["Y"], [["2"]])}`),
    );
    const r = await serveTable(dir, "v.html", "1", { "X-Robots-Tag": "noindex" });
    expect(await r.json()).toEqual({ cols: ["Y"], rows: [["2"]] });
    expect(r.headers.get("content-type")).toContain("application/json");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("x-robots-tag")).toBe("noindex");
    for (const [n, t] of [
      ["v.html", "2"],
      ["v.html", "-1"],
      ["v.html", "x"],
      ["bad.json", "0"],
      ["../porter.toml", "0"],
    ])
      expect((await serveTable(dir, n, t)).status).toBe(404);
  });
  test("browsers get the page; ?raw and scripts get the file", () => {
    const req = (u: string, accept = "text/html,*/*") =>
      new Request(`http://x/${u}`, { headers: { accept } });
    expect(wantsPage(req("a.html"))).toBe(true);
    expect(wantsPage(req("a.html?raw=1"))).toBe(false);
    expect(wantsPage(req("a.html", "*/*"))).toBe(false);
  });
});
