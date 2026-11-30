import { describe, expect, test } from "vitest";
import { foundrySites } from "./foundry-sites";

const env = {
  FOUNDRY_WEBHOOK_URL: "https://foundry.test/api/webhooks/porter?c=conn-1",
  FOUNDRY_WEBHOOK_TOKEN: "tok",
};
const body = {
  organisations: [
    { slug: "kirker", name: "Kirker", sites: [{ ref: "kirker/website", slug: "website", name: "Website" }] },
  ],
};

describe("foundrySites", () => {
  test("asks Foundry with the notifications connection and token, and returns the organisations", async () => {
    let seen: { url: string; auth: string | null } | null = null;
    const r = await foundrySites(env, async (url, init) => {
      seen = { url: String(url), auth: new Headers(init?.headers).get("authorization") };
      return Response.json(body);
    });
    expect(seen).toEqual({ url: "https://foundry.test/api/porter/sites?c=conn-1", auth: "Bearer tok" });
    expect(r).toEqual({ ok: true, organisations: body.organisations });
  });
  test("not configured: null (the page falls back to typing the ref)", async () => {
    expect(await foundrySites({}, async () => Response.json(body))).toBeNull();
  });
  test("Foundry refusing or sending junk is a readable error, not a crash", async () => {
    expect(await foundrySites(env, async () => new Response("no", { status: 401 }))).toMatchObject({
      ok: false,
      error: expect.stringContaining("401"),
    });
    expect(await foundrySites(env, async () => Response.json({ nope: 1 }))).toMatchObject({ ok: false });
    expect(
      await foundrySites(env, async () => {
        throw new Error("down");
      }),
    ).toMatchObject({ ok: false });
  });
});
