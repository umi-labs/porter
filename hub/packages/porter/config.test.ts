import { parse } from "smol-toml";
import { describe, expect, test } from "vitest";
import {
  addSkip,
  applySetup,
  keepRunEdits,
  readSetup,
  removeSkip,
  secretRefs,
  skipEntries,
  uploadRefs,
} from "./config";

const ID = "0193c1a2-7b3c-7d4e-8f90-123456789abc";

describe("setup toml", () => {
  test("a fresh setup round-trips through readSetup", () => {
    const toml = applySetup(
      null,
      "Acme",
      {
        adapter: "wordpress",
        kinds: ["wxr", "crawl"],
        upload: ID,
        siteUrl: "https://old.example.com",
        destUrl: "https://cms.example.com",
      },
      "export.xml",
    );
    const doc = parse(toml) as Record<string, any>;
    expect(doc.project.name).toBe("Acme");
    expect(doc.connectors).toEqual([
      { kind: "wxr", path: `uploads/${ID}/export.xml` },
      { kind: "crawl", url: "https://old.example.com" },
    ]);
    expect(doc.destination).toEqual({
      adapter: "payload",
      url: "https://cms.example.com",
      api_key_env: "PAYLOAD_API_KEY",
    });
    expect(readSetup(toml)).toMatchObject({
      adapter: "wordpress",
      kinds: ["wxr", "crawl"],
      upload: ID,
      uploadName: "export.xml",
      siteUrl: "https://old.example.com",
      destUrl: "https://cms.example.com",
    });
    expect(uploadRefs(toml)).toEqual([{ id: ID, path: `uploads/${ID}/export.xml` }]);
  });

  test("re-setup replaces connectors and keeps mapping, tidy and the existing name", () => {
    const prev = `[project]\nname = "Old"\n[source]\nadapter = "wordpress"\n[[connectors]]\nkind = "wp-db"\ndump = "d.sql"\n[mapping.types.post]\ncollection = "posts"\n[[tidy]]\nkind = "merge-types"\n`;
    const toml = applySetup(prev, "New", {
      adapter: "sanity",
      kinds: ["sanity-api"],
      projectId: "abc",
      dataset: "production",
    });
    const doc = parse(toml) as Record<string, any>;
    expect(doc.project.name).toBe("Old");
    expect(doc.source.adapter).toBe("sanity");
    expect(doc.connectors).toEqual([
      { kind: "sanity-api", project_id: "abc", dataset: "production", token_env: "PORTER_SANITY_TOKEN" },
    ]);
    expect(doc.mapping.types.post.collection).toBe("posts");
    expect(doc.tidy).toHaveLength(1);
    expect(uploadRefs(toml)).toEqual([]);
    // Clearing the live site drops its crawl and its verify check.
    const withSite = applySetup(prev, "New", {
      adapter: "wordpress",
      kinds: ["crawl"],
      siteUrl: "https://old.example.com",
    });
    const cleared = parse(
      applySetup(withSite, "New", {
        adapter: "wordpress",
        kinds: ["wp-rest"],
        url: "https://old.example.com",
      }),
    ) as Record<string, any>;
    expect(cleared.verify).toBeUndefined();
    // The wp-db connector is this source's local-only way: the form can't edit it, so it stays.
    expect(cleared.connectors).toEqual([
      { kind: "wp-rest", url: "https://old.example.com" },
      { kind: "wp-db", dump: "d.sql" },
    ]);
  });

  test("REST and a crawl together; a pasted REST URL as the live site crawls the site root", () => {
    const rest = "https://hotel.example.com/wp-json/wp/v2/pages/";
    const toml = applySetup(null, "Hotel", {
      adapter: "wordpress",
      kinds: ["wp-rest", "crawl"],
      url: rest,
      siteUrl: rest,
    });
    const doc = parse(toml) as Record<string, any>;
    expect(doc.connectors).toEqual([
      { kind: "wp-rest", url: rest },
      { kind: "crawl", url: "https://hotel.example.com" },
    ]);
    expect(doc.verify.site_url).toBe("https://hotel.example.com");
    expect(readSetup(toml)).toMatchObject({
      kinds: ["wp-rest", "crawl"],
      url: rest,
      siteUrl: "https://hotel.example.com",
    });
  });

  test("re-setup keeps what the form doesn't model: extra connector keys, custom env names, other kinds", () => {
    const prev = `[source]\nadapter = "sanity"\n[[connectors]]\nkind = "sanity-api"\nproject_id = "old"\ndataset = "staging"\ntoken_env = "MY_SANITY"\napi_version = "2024-01-01"\n[[connectors]]\nkind = "custom-thing"\nx = 1\n[destination]\nadapter = "payload"\nurl = "https://a.example.com"\napi_key_env = "PORTER_PAYLOAD_API_KEY"\ntimeout_secs = 90\n`;
    const doc = parse(
      applySetup(prev, "P", {
        adapter: "sanity",
        kinds: ["sanity-api"],
        projectId: "abc",
        dataset: "production",
        destUrl: "https://b.example.com",
      }),
    ) as Record<string, any>;
    expect(doc.connectors).toEqual([
      {
        kind: "sanity-api",
        project_id: "abc",
        dataset: "production",
        token_env: "MY_SANITY",
        api_version: "2024-01-01",
      },
      { kind: "custom-thing", x: 1 },
    ]);
    expect(doc.destination).toEqual({
      adapter: "payload",
      url: "https://b.example.com",
      api_key_env: "PORTER_PAYLOAD_API_KEY",
      timeout_secs: 90,
    });
  });

  test("secretRefs lists every *_env the config names, once, plus the optional WordPress login", () => {
    const toml = `[[connectors]]\nkind = "sanity-api"\ntoken_env = "PORTER_SANITY_TOKEN"\n[[connectors]]\nkind = "wp-rest"\nurl = "https://x"\n[destination]\napi_key_env = "PORTER_PAYLOAD_API_KEY"\n[other]\ntoken_env = "PORTER_SANITY_TOKEN"\n`;
    expect(secretRefs(toml)).toEqual([
      { name: "PORTER_SANITY_TOKEN", where: "connectors[sanity-api].token_env", optional: false },
      { name: "PORTER_PAYLOAD_API_KEY", where: "destination.api_key_env", optional: false },
      { name: "PORTER_WP_USERNAME", where: "connectors[wp-rest] login", optional: true },
      { name: "PORTER_WP_PASSWORD", where: "connectors[wp-rest] login", optional: true },
    ]);
  });

  test("uploadRefs only takes uploads/<uuid>/<name> paths", () => {
    const toml = `[[connectors]]\nkind = "umbraco-json"\npaths = ["uploads/${ID}/a.json", "uploads/${ID}/../x", "local.json", "uploads/nope/a.json"]\n`;
    expect(uploadRefs(toml)).toEqual([{ id: ID, path: `uploads/${ID}/a.json` }]);
  });
});

describe("[[skip]] entries", () => {
  const base = `# Acme migration
[project]
name = "Acme" # inline comment

[source]
adapter = "sanity"

# mapping below
[mapping.types.post]
collection = "posts"
`;

  test("append keeps every existing line and comment", () => {
    const out = addSkip(base, "drafts.f3bf1d41", 'Duplicate draft of "La Cour"; ask client');
    expect(out.startsWith(base.trimEnd())).toBe(true);
    expect(skipEntries(out)).toEqual([
      { id: "drafts.f3bf1d41", reason: 'Duplicate draft of "La Cour"; ask client' },
    ]);
    expect(
      (parse(out) as { mapping: { types: { post: { collection: string } } } }).mapping.types.post.collection,
    ).toBe("posts");
    // Already skipped: unchanged.
    expect(addSkip(out, "drafts.f3bf1d41", "again")).toBe(out);
  });

  test("odd ids and reasons are quoted safely", () => {
    const out = addSkip(base, "https://old.example.com/a?b=c#d", 'line one\nline "two" \\ [[skip]]');
    expect(skipEntries(out)).toEqual([
      { id: "https://old.example.com/a?b=c#d", reason: 'line one\nline "two" \\ [[skip]]' },
    ]);
    expect(skipEntries(removeSkip(out, "https://old.example.com/a?b=c#d"))).toEqual([]);
  });

  test("remove takes out only that block; comments, other entries and later tables stay", () => {
    const toml = `${base}
[[skip]]
id = "a"
reason = "first"

# keep me: about redirects
[[skip]] # second
id = "b"
reason = "second"

[[redirects]]
from = "/x"
to = "/y"
`;
    const out = removeSkip(toml, "a");
    expect(skipEntries(out)).toEqual([{ id: "b", reason: "second" }]);
    expect(out).toContain("# keep me: about redirects");
    expect(out).toContain("[[skip]] # second");
    expect(out.startsWith(base.trimEnd())).toBe(true);
    const out2 = removeSkip(out, "b");
    expect(skipEntries(out2)).toEqual([]);
    expect((parse(out2) as { redirects: unknown }).redirects).toEqual([{ from: "/x", to: "/y" }]);
    expect(out2).toContain("# keep me: about redirects");
    // Not listed: unchanged.
    expect(removeSkip(out2, "zzz")).toBe(out2);
  });

  test("add then remove round-trips to the original", () => {
    expect(removeSkip(addSkip(base, "x", "y"), "x").trimEnd()).toBe(base.trimEnd());
  });

  test("refuses edits it can't make safely", () => {
    expect(() => addSkip(`skip = [{ id = "a", reason = "r" }]\n`, "b", "r")).toThrow(/raw editor/);
    expect(() => removeSkip(`[[skip]]\nid = "a"\nreason = """\n[not a header]\n"""\n`, "a")).toThrow(
      /raw editor/,
    );
  });
});

describe("keepRunEdits", () => {
  const original = '# mine\n[destination]\nconfig_dir = "/laptop/src"\n';
  const given = '[destination]\nconfig_dir = "../site/src"\n';
  const added = '\n[mapping.types.opera.fields]\nheroImage = { to = "heroImage" }\n\n[[tidy]]\nid = "x"\n';

  test("nothing written by porter: the original, byte for byte", () => {
    expect(keepRunEdits(original, given, given)).toBe(original);
  });
  test("no hub edits: porter's file as it is, comments included", () => {
    expect(keepRunEdits(original, original, original + added)).toBe(original + added);
  });
  test("both: porter's mapping and tidy rules, without the hub's config_dir", () => {
    expect(parse(keepRunEdits(original, given, given + added))).toEqual({
      destination: { config_dir: "/laptop/src" },
      mapping: { types: { opera: { fields: { heroImage: { to: "heroImage" } } } } },
      tidy: [{ id: "x" }],
    });
  });
});
