import { describe, expect, test } from "vitest";
import { redactor } from "./secrets";
import { configDirOf, gitEnv, parseSiteRepo, siteConfigDir, withConfigDir } from "./site-repo";

describe("site repo setting", () => {
  test("normalises owner/name, branch and folder", () => {
    expect(parseSiteRepo({ repo: " https://github.com/umi-labs/kirker-new-website.git " })).toEqual({
      ok: true,
      value: { repo: "umi-labs/kirker-new-website", branch: null, dir: "src" },
    });
    expect(parseSiteRepo({ repo: "umi-labs/site", branch: "prod", dir: "./apps/web/src/" })).toEqual({
      ok: true,
      value: { repo: "umi-labs/site", branch: "prod", dir: "apps/web/src" },
    });
  });

  test("refuses anything that could steer git or escape the clone", () => {
    for (const repo of ["", "kirker", "a/b/c", "-x/y", "a/..", "a/b c", "git@github.com:a/b"])
      expect(parseSiteRepo({ repo }).ok, repo).toBe(false);
    for (const branch of ["-upload-pack=x", "a..b", "/x", "x/", "a b", "x.lock"])
      expect(parseSiteRepo({ repo: "a/b", branch }).ok, branch).toBe(false);
    for (const dir of ["../x", "/etc", "a/../b", "a//b", "-x"])
      expect(parseSiteRepo({ repo: "a/b", dir }).ok, dir).toBe(false);
  });
});

describe("config_dir override", () => {
  const toml = `[project]\nname = "Kirker"\n\n[destination]\nadapter = "payload"\nurl = "https://cms.example.com"\nconfig_dir = "/Users/someone/kirker-payload/src"\n`;

  test("set to the same relative path on every run; the original is untouched", () => {
    const run = withConfigDir(toml, siteConfigDir("src"));
    expect(configDirOf(run)).toBe("../site/src");
    expect(run).toContain('url = "https://cms.example.com"');
    expect(configDirOf(toml)).toBe("/Users/someone/kirker-payload/src");
  });

  test("no [destination]: unchanged", () => {
    const t = `[project]\nname = "x"\n`;
    expect(withConfigDir(t, "../site/src")).toBe(t);
    expect(configDirOf(t)).toBeNull();
  });
});

describe("git auth", () => {
  test("token goes in a github-only header via env, never in args or a URL", () => {
    const env = gitEnv("github_pat_abcdefghijklmnop");
    expect(env.GIT_CONFIG_KEY_0).toBe("http.https://github.com/.extraheader");
    expect(
      Buffer.from(env.GIT_CONFIG_VALUE_0.replace("Authorization: Basic ", ""), "base64").toString(),
    ).toBe("x-access-token:github_pat_abcdefghijklmnop");
    expect(env.GIT_TERMINAL_PROMPT).toBe("0");
    expect(gitEnv(undefined).GIT_CONFIG_COUNT).toBeUndefined();
  });

  test("both the token and its header form are redacted", () => {
    const env = gitEnv("github_pat_abcdefghijklmnop");
    const header = env.GIT_CONFIG_VALUE_0.replace("Authorization: Basic ", "");
    const redact = redactor({
      PORTER_GITHUB_TOKEN: "github_pat_abcdefghijklmnop",
      PORTER_GITHUB_AUTH: header,
    });
    expect(redact(`x github_pat_abcdefghijklmnop y ${header}`)).toBe(
      "x [secret:PORTER_GITHUB_TOKEN] y [secret:PORTER_GITHUB_AUTH]",
    );
  });
});
