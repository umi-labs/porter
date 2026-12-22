import { expect, test } from "vitest";
import { tabForHash } from "./settings-tabs";

test("links to the old one-page sections open the tab that holds them", () => {
  expect(["#members", "#foundry", "#site-repo", "#shares", "#secrets"].map(tabForHash)).toEqual([
    "members",
    "site",
    "site",
    "shares",
    "secrets",
  ]);
  for (const h of ["", "#", "#nope", "#constructor"]) expect(tabForHash(h)).toBeNull();
});
