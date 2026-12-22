import { describe, expect, test } from "vitest";
import { fmtSize, guessPurpose } from "./uploader";

describe("uploader", () => {
  test("works out what a file is from its name, within what the server accepts", () => {
    expect(guessPurpose("kirker-2026-12-01.sql.gz")).toBe("dump");
    expect(guessPurpose("site.WordPress.2026-12-01.xml")).toBe("wxr");
    expect(guessPurpose("uploads.zip")).toBe("media-archive");
    expect(guessPurpose("database-backup.zip")).toBe("dump");
    expect(guessPurpose("production.tar.gz")).toBe("sanity-export");
    expect(guessPurpose("images.tgz")).toBe("media-archive");
    expect(guessPurpose("notes.pdf")).toBe("other");
  });

  test("one size style", () => {
    expect(fmtSize(20 * 1024 ** 3)).toBe("20 GB");
    expect(fmtSize(1.44 * 1024 ** 3)).toBe("1.4 GB");
    expect(fmtSize(312.4 * 1024 ** 2)).toBe("312 MB");
    expect(fmtSize(17.2 * 1024)).toBe("18 KB");
  });
});
