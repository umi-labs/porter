export type SettingsTabId = "members" | "site" | "shares" | "secrets";

const OLD: Record<string, SettingsTabId> = {
  members: "members",
  foundry: "site",
  "site-repo": "site",
  shares: "shares",
  secrets: "secrets",
};

/** The tab holding what used to be a section of one long page (`/settings#shares`), or null. */
export const tabForHash = (hash: string): SettingsTabId | null => {
  const key = hash.replace(/^#/, "");
  return Object.hasOwn(OLD, key) ? OLD[key] : null;
};
