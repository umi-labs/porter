import { parse, stringify } from "smol-toml";
import {
  PAYLOAD_KEY_ENV,
  SANITY_TOKEN_ENV,
  type Setup,
  SOURCES,
  siteRoot,
  WP_PASSWORD_ENV,
  WP_USER_ENV,
  wayOf,
} from "./sources";

export * from "./sources";
export * from "./stages";

type Toml = Record<string, unknown>;

/** Null if `toml` parses, else the parser's first line of complaint. */
export function tomlProblem(toml: string) {
  try {
    parse(toml);
    return null;
  } catch (e) {
    return String((e as Error).message).split("\n")[0];
  }
}

/** The host of `[destination] url` in a porter.toml, or null if it has none (or it isn't a URL). */
export function destinationHost(toml: string) {
  const url = ((parse(toml) as Toml).destination as Toml | undefined)?.url;
  if (typeof url !== "string") return null;
  try {
    return new URL(url).host || null;
  } catch {
    return null;
  }
}

/**
 * Drops every `[[connectors]]` block with `kind = "wp-db"` (the hub never runs it). Returns the rewritten
 * TOML (null when nothing was removed) and how many connectors are left.
 */
export function stripWpDb(toml: string) {
  const doc = parse(toml) as Toml;
  const all = Array.isArray(doc.connectors) ? (doc.connectors as Toml[]) : [];
  const kept = all.filter((c) => c?.kind !== "wp-db");
  if (kept.length === all.length) return { toml: null, removed: 0, left: kept.length };
  doc.connectors = kept;
  if (!kept.length) delete doc.connectors;
  return { toml: stringify(doc), removed: all.length - kept.length, left: kept.length };
}

/**
 * The porter.toml to keep after a run. Porter writes `[mapping]` (new types and fields) and `[[tidy]]` suggestions
 * into it as it goes; those are kept. `given` is what the hub handed porter, which can differ from `original` by the
 * hub's own temporary edits (wp-db stripped, config_dir swapped); those are not. Comments survive unless both changed.
 */
export function keepRunEdits(original: string, given: string, after: string) {
  if (after === given) return original;
  if (given === original) return after;
  const doc = parse(original) as Toml;
  const ran = parse(after) as Toml;
  for (const k of ["mapping", "tidy"]) if (ran[k] !== undefined) doc[k] = ran[k];
  return stringify(doc);
}

/** Where the worker puts an upload a connector names: `uploads/<upload id>/<filename>`, relative to the project. */
export const uploadPath = (id: string, filename: string) => `uploads/${id}/${filename}`;
const UPLOAD_PATH = /^uploads\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/([^/\\]+)$/;

/** Every hub upload a porter.toml's connectors read, as `{ id, path }`. Other paths are left to porter. */
export function uploadRefs(toml: string) {
  const doc = parse(toml) as Toml;
  const all = Array.isArray(doc.connectors) ? (doc.connectors as Toml[]) : [];
  const paths = all.flatMap((c) => [c?.path, c?.dump, ...(Array.isArray(c?.paths) ? c.paths : [])]);
  return paths.flatMap((p) => {
    const m = typeof p === "string" ? UPLOAD_PATH.exec(p) : null;
    return m && m[2] !== "." && m[2] !== ".." ? [{ id: m[1], path: p as string }] : [];
  });
}

/**
 * The hub setup form applied to a porter.toml (`prev`, or a fresh one): sets the project name, source,
 * connectors, destination and verify site. Everything else (mapping, tidy rules, redirects) is kept, and so is
 * whatever the form doesn't model: a ticked connector keeps its other keys (and its own `token_env`), connectors
 * of kinds the form doesn't offer stay, and `[destination]` keeps its `api_key_env`. Comments and layout are not
 * kept (the TOML is re-written); the Setup page says so before saving. `uploadName` is the chosen upload's filename.
 */
export function applySetup(prev: string | null, name: string, s: Setup, uploadName?: string) {
  const doc = (prev ? parse(prev) : {}) as Toml;
  const project = (doc.project ?? {}) as Toml;
  doc.project = { ...project, name: (project.name as string) || name };
  doc.source = { ...((doc.source ?? {}) as Toml), adapter: s.adapter };
  const before = Array.isArray(doc.connectors) ? (doc.connectors as Toml[]) : [];
  const had = (kind: string) => before.find((c) => c?.kind === kind) ?? {};
  const formKinds = new Set(SOURCES.flatMap((x) => x.ways.map((w) => w.kind)));
  // Kept as they are: kinds the form never offers, and this source's local-only ways (wp-db) it can't edit.
  const kept = before.filter(
    (c) =>
      typeof c?.kind === "string" &&
      (!formKinds.has(c.kind) || wayOf(s.adapter, c.kind)?.input === "local-only"),
  );
  const connectors: Toml[] = [];
  const file = s.upload && uploadName ? uploadPath(s.upload, uploadName) : undefined;
  const site = s.siteUrl ? siteRoot(s.siteUrl) : undefined;
  for (const kind of s.kinds) {
    const old = had(kind);
    if (kind === "wxr" || kind === "sanity-export") connectors.push({ ...old, kind, path: file });
    if (kind === "umbraco-json") connectors.push({ ...old, kind, paths: [file] });
    if (kind === "wp-rest") connectors.push({ ...old, kind, url: s.url });
    if (kind === "sanity-api")
      connectors.push({
        ...old,
        kind,
        project_id: s.projectId,
        dataset: s.dataset,
        token_env: typeof old.token_env === "string" ? old.token_env : SANITY_TOKEN_ENV,
      });
    if (kind === "crawl" && site) connectors.push({ ...old, kind, url: site });
  }
  doc.connectors = [...connectors, ...kept];
  // The form shows verify.site_url as the live site, so clearing it there clears it here too.
  const verify = { ...((doc.verify ?? {}) as Toml), site_url: site };
  if (!site) delete verify.site_url;
  if (Object.keys(verify).length) doc.verify = verify;
  else delete doc.verify;
  if (s.destUrl) {
    const dest = (doc.destination ?? {}) as Toml;
    doc.destination = {
      ...dest,
      adapter: "payload",
      url: s.destUrl,
      api_key_env: typeof dest.api_key_env === "string" ? dest.api_key_env : PAYLOAD_KEY_ENV,
    };
  }
  return stringify(doc);
}

/** A run secret a porter.toml needs: an env var it names (any `*_env` key), or one porter reads for a connector. */
export type SecretRef = { name: string; where: string; optional: boolean };

/**
 * Every env var a porter.toml makes porter read: each `*_env` value (`token_env`, `api_key_env`, ...), with where
 * it's named, plus the optional WordPress login for a `wp-rest` connector. Throws if the TOML doesn't parse.
 */
export function secretRefs(toml: string): SecretRef[] {
  const out: SecretRef[] = [];
  const walk = (v: unknown, path: string) => {
    if (Array.isArray(v)) {
      v.forEach((x, i) => {
        const kind = (x as Toml | null)?.kind;
        walk(x, `${path}[${typeof kind === "string" ? kind : i}]`);
      });
    } else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v as Toml)) {
        const at = path ? `${path}.${k}` : k;
        if (k.endsWith("_env") && typeof x === "string" && x)
          out.push({ name: x, where: at, optional: false });
        else walk(x, at);
      }
    }
  };
  const doc = parse(toml) as Toml;
  walk(doc, "");
  const connectors = Array.isArray(doc.connectors) ? (doc.connectors as Toml[]) : [];
  if (connectors.some((c) => c?.kind === "wp-rest"))
    for (const name of [WP_USER_ENV, WP_PASSWORD_ENV])
      out.push({ name, where: "connectors[wp-rest] login", optional: true });
  return out.filter((r, i) => out.findIndex((x) => x.name === r.name) === i);
}

/** The setup form's values read back from a porter.toml (null if it can't be parsed). */
export function readSetup(toml: string): (Setup & { uploadName?: string }) | null {
  let doc: Toml;
  try {
    doc = parse(toml) as Toml;
  } catch {
    return null;
  }
  const all = Array.isArray(doc.connectors) ? (doc.connectors as Toml[]) : [];
  const of = (kind: string) => all.find((c) => c?.kind === kind);
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  const file = all
    .map((c) => str(c?.path) ?? str(c?.dump) ?? (Array.isArray(c?.paths) ? str(c.paths[0]) : undefined))
    .find(Boolean);
  const m = file ? UPLOAD_PATH.exec(file) : null;
  return {
    adapter: str((doc.source as Toml | undefined)?.adapter) ?? "",
    kinds: [...new Set(all.map((c) => str(c?.kind)).filter((k): k is string => !!k))],
    upload: m?.[1],
    uploadName: m?.[2],
    url: str(of("wp-rest")?.url),
    projectId: str(of("sanity-api")?.project_id),
    dataset: str(of("sanity-api")?.dataset),
    siteUrl: str(of("crawl")?.url) ?? str((doc.verify as Toml | undefined)?.site_url),
    destUrl: str((doc.destination as Toml | undefined)?.url),
  };
}

/** Sets `[destination]` to a Payload site (key from the PAYLOAD_API_KEY run secret); nothing else changes. */
export function applyDestination(prev: string | null, name: string, url: string) {
  const doc = (prev ? parse(prev) : {}) as Toml;
  const project = (doc.project ?? {}) as Toml;
  doc.project = { ...project, name: (project.name as string) || name };
  doc.destination = {
    ...((doc.destination ?? {}) as Toml),
    adapter: "payload",
    url,
    api_key_env: PAYLOAD_KEY_ENV,
  };
  return stringify(doc);
}

/** One `[[skip]]` entry: an item porter leaves out, by the source's own id (Sanity _id, WP post id, crawl URL). */
export type SkipEntry = { id: string; reason: string };

/** The `[[skip]]` entries in a porter.toml (entries without a string id are ignored). */
export function skipEntries(toml: string): SkipEntry[] {
  const all = (parse(toml) as Toml).skip;
  return (Array.isArray(all) ? (all as Toml[]) : []).flatMap((s) =>
    typeof s?.id === "string" ? [{ id: s.id, reason: typeof s.reason === "string" ? s.reason : "" }] : [],
  );
}

const SKIP_HEADER = /^\s*\[\[\s*skip\s*\]\]\s*(#.*)?$/;
const ANY_HEADER = /^\s*\[/;

/**
 * Appends a `[[skip]]` entry to the end of `toml`, leaving every existing line (comments included) as it is.
 * Unchanged if `id` is already skipped. Throws if the result doesn't parse (e.g. `skip` written as an inline array).
 */
export function addSkip(toml: string, id: string, reason: string) {
  if (skipEntries(toml).some((s) => s.id === id)) return toml;
  // stringify quotes and escapes both values as TOML wants.
  const block = stringify({ skip: [{ id, reason }] }).trim();
  const out = `${toml.replace(/\n*$/, "")}\n\n${block}\n`;
  let after: SkipEntry[] = [];
  try {
    after = skipEntries(out);
  } catch {}
  if (after.length !== skipEntries(toml).length + 1 || after.at(-1)?.id !== id)
    throw new Error("porter.toml's skip list could not be added to; edit it in the raw editor");
  return out;
}

/**
 * Removes every `[[skip]]` block whose id is `id`, leaving all other lines as they are. A block runs from its
 * header to its last key line before the next table header; trailing blank lines and comments stay with what
 * follows. Throws if the edit can't be made safely (e.g. the id sits in a multi-line string).
 */
export function removeSkip(toml: string, id: string) {
  const before = skipEntries(toml);
  if (!before.some((s) => s.id === id)) return toml;
  const lines = toml.split("\n");
  const drop = new Set<number>();
  for (let i = 0; i < lines.length; i++) {
    if (!SKIP_HEADER.test(lines[i])) continue;
    let end = i + 1;
    while (end < lines.length && !ANY_HEADER.test(lines[end])) end++;
    let last = end - 1;
    while (last > i && /^\s*(#.*)?$/.test(lines[last])) last--;
    let entry: SkipEntry[] = [];
    try {
      entry = skipEntries(lines.slice(i, last + 1).join("\n"));
    } catch {}
    if (entry.length === 1 && entry[0].id === id) {
      for (let j = i; j <= last; j++) drop.add(j);
      if (i > 0 && !lines[i - 1].trim()) drop.add(i - 1); // the blank line addSkip put before it
    }
    i = end - 1;
  }
  const out = lines.filter((_, j) => !drop.has(j)).join("\n");
  let after: SkipEntry[] | null = null;
  try {
    after = skipEntries(out);
  } catch {}
  const want = before.filter((s) => s.id !== id);
  if (!after || JSON.stringify(after) !== JSON.stringify(want))
    throw new Error("this skip entry could not be removed safely; edit porter.toml in the raw editor");
  return out;
}
