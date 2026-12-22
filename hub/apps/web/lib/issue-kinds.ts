// No server imports: client components use these too.

/** Plain names for porter's issue kinds. The raw code stays visible as secondary text or a title. */
const KINDS: Record<string, string> = {
  "converter-missing": "No converter",
  "missing-media": "Missing media",
  "schema-mismatch": "Schema mismatch",
  "unmapped-field": "Unmapped field",
  "unresolved-link": "Unresolved link",
  "unresolved-relation": "Unresolved relation",
  "unsupported-block": "Unsupported block",
  "duplicate-path": "Duplicate path",
  "invalid-mapping": "Invalid mapping",
  "load-failed": "Load failed",
  "fetch-failed": "Fetch failed",
};

/** "missing-media" -> "Missing media"; unknown kinds are de-hyphenated and capitalised. */
export function kindLabel(kind: string) {
  if (KINDS[kind]) return KINDS[kind];
  const s = kind.replace(/[-_]+/g, " ").trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : kind;
}

const STAGES: Record<string, string> = {
  analyse: "Analyse",
  extract: "Extract",
  normalise: "Normalise",
  schema: "Schema",
  "schema-check": "Schema",
  load: "Load",
  verify: "Verify",
};

/** One stage-name style everywhere: capitalised, and porter's "schema-check" reads "Schema". */
export const stageLabel = (stage: string) => STAGES[stage] ?? kindLabel(stage);
