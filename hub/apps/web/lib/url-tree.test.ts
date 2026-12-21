import { describe, expect, test } from "vitest";
import { buildUrlTree, type UrlNode } from "./url-tree";

const row = (url: string, mapped = false, status: number | null = 200) => ({ url, mapped, status });
const child = (n: UrlNode, name: string) => n.children.find((c) => c.name === name) as UrlNode;

describe("buildUrlTree", () => {
  const tree = buildUrlTree([
    row("https://www.kirker.com/"),
    row("https://www.kirker.com/about/", true),
    row("https://www.kirker.com/about/artists/", true),
    row("https://www.kirker.com/about/artists/anna/", true),
    row("https://www.kirker.com/about/artists/ben/"),
    row("https://www.kirker.com/about/artists/old/", false, 404),
    row("https://www.kirker.com/holidays/italy?x=1"),
  ]);

  test("one host collapses into the root; folders follow the path", () => {
    expect(tree.name).toBe("www.kirker.com");
    expect(tree.children.map((c) => c.name)).toEqual(["about", "holidays"]);
    expect(child(child(tree, "about"), "artists").children.map((c) => c.name)).toEqual([
      "anna",
      "ben",
      "old",
    ]);
  });
  test("counts roll up over the whole subtree, the folder's own page included", () => {
    expect(tree).toMatchObject({ pages: 7, mapped: 3, broken: 1 });
    const about = child(tree, "about");
    expect(about).toMatchObject({ pages: 5, mapped: 3, broken: 1, url: "https://www.kirker.com/about/" });
    expect(child(about, "artists")).toMatchObject({ pages: 4, mapped: 2, broken: 1 });
  });
  test("a page is a leaf with its own url; query strings don't make folders", () => {
    const italy = child(child(tree, "holidays"), "italy");
    expect(italy).toMatchObject({ pages: 1, children: [], url: "https://www.kirker.com/holidays/italy?x=1" });
    // A folder with no page of its own has no url.
    expect(child(tree, "holidays").url).toBeNull();
  });
  test("paths are stable ids", () => {
    expect(child(child(tree, "about"), "artists").path).toBe("www.kirker.com/about/artists");
  });

  test("several hosts become top-level folders under a synthetic root", () => {
    const t = buildUrlTree([row("https://a.com/x"), row("https://b.com/y", true)]);
    expect(t.name).toBe("All sites");
    expect(t.children.map((c) => c.name)).toEqual(["a.com", "b.com"]);
    expect(t).toMatchObject({ pages: 2, mapped: 1 });
  });

  test("past the leaf cap, the rest of a folder's pages collapse into one '+N more' node", () => {
    const rows = Array.from({ length: 7 }, (_, i) => row(`https://s.com/blog/p${i}`, i < 2));
    const blog = child(buildUrlTree(rows, { leafCap: 3 }), "blog");
    expect(blog.children.map((c) => c.name)).toEqual(["p0", "p1", "p2", "+4 more"]);
    expect(blog.children[3]).toMatchObject({ pages: 4, mapped: 0, more: true });
    expect(blog).toMatchObject({ pages: 7, mapped: 2 });
  });

  test("relative or odd urls still land somewhere", () => {
    const t = buildUrlTree([row("/about"), row("not a url")]);
    expect(t.pages).toBe(2);
  });
});
