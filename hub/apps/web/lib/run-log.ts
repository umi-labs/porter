// No server imports: the run page's client component folds the live event stream with this.
import type { State } from "@/components/porter/chip";
import { fmtShort } from "./format";
import { runState, type Summary } from "./stage-state";

export type Ev = { event: string; at?: string; [k: string]: unknown };
export type Lvl = "info" | "warn" | "error";
export type Line = { text: string; lvl: Lvl };
type Issue = { severity?: string; kind?: string; message?: string; item?: string | null; stage?: string };

export type StageLive = {
  status: "running" | "done";
  done: number;
  total: number | null;
  label: string;
  items: number;
  summary?: Summary;
  /** ms since epoch, from the stored events' timestamps (absent on a hub that doesn't send them). */
  startedAt?: number;
  endedAt?: number;
};
export type IssueGroup = {
  key: string;
  severity: string;
  kind: string;
  stage: string;
  /** The message with what varies per item (ids, hashes, numbers) replaced by "…". */
  template: string;
  count: number;
  /** The first few items (or whole messages, when there is no item) it happened to. */
  examples: string[];
};

const EXAMPLES = 5;
const LOG_MAX = 2000;
const num = (n: number) => n.toLocaleString("en-GB");
const plural = (n: number, w: string) => `${num(n)} ${w}${n === 1 ? "" : "s"}`;

/** "image-3f…-1200x800-jpg: downloaded file doesn't match" -> "…: downloaded file doesn't match". */
export function template(i: Issue): string {
  let m = String(i.message ?? "");
  if (i.item) m = m.split(i.item).join("…");
  return (
    m
      // Quoted values, URLs and paths differ per item.
      .replace(/"[^"]*"|`[^`]*`/g, "…")
      .replace(/\bhttps?:\/\/\S+/g, "…")
      // Numbers, and longer tokens with a digit in them: ids, hashes, sizes (but not "SHA-1").
      .replace(/(?=[\w./:-]*\d)[\w./:-]{6,}|(?<![A-Za-z]-)\b\d+\b/g, "…")
      .replace(/…(?:[\s…]*…)?/g, "…")
      .trim()
  );
}

/** Words for a stage summary: "1,479 done · 14,511 failed · 14,511 errors". */
export function summaryText(s: Summary): string {
  const parts = [
    `${num(s.done)} done`,
    s.partial && `${num(s.partial)} partial`,
    s.skipped && `${num(s.skipped)} skipped`,
    s.failed && `${num(s.failed)} failed`,
    s.errors && plural(s.errors, "error"),
    s.warnings && plural(s.warnings, "warning"),
    s.interrupted && "interrupted",
  ];
  return parts.filter(Boolean).join(" · ");
}

/** One readable line per event; item results are only counted, and issues are grouped instead (but kept here). */
export function line(e: Ev): Line | null {
  const i = e.issue as Issue | undefined;
  switch (e.event) {
    case "item-result":
      return null;
    case "stage-started":
      return { text: `▶ ${e.stage} started`, lvl: "info" };
    case "progress":
      return {
        text: `  ${e.stage}: ${num(Number(e.done))}${e.total == null ? "" : `/${num(Number(e.total))}`} ${e.label}`,
        lvl: "info",
      };
    case "issue-opened":
      return {
        text: `  [${i?.severity}] ${i?.kind}: ${i?.message}`,
        lvl: i?.severity === "error" ? "error" : i?.severity === "warning" ? "warn" : "info",
      };
    case "stage-finished":
      return { text: `■ ${e.stage} finished · ${summaryText(e.summary as Summary)}`, lvl: "info" };
    case "hub-result":
      return { text: `✓ Saved the result as v${e.version}`, lvl: "info" };
    case "hub-note":
      return { text: `note: ${e.message}`, lvl: "warn" };
    case "hub-stderr":
      return { text: `stderr:\n${e.text}`, lvl: "warn" };
    case "hub-malformed":
      return { text: `(unreadable line) ${e.line}`, lvl: "warn" };
    default:
      return { text: e.message ? `${e.event}: ${e.message}` : JSON.stringify(e), lvl: "info" };
  }
}

/** Everything the run page shows, folded from the event stream one event at a time (mutable, for 10k+ events). */
export class RunDigest {
  stages: Record<string, StageLive> = {};
  groups = new Map<string, IssueGroup>();
  /** The last LOG_MAX readable lines; the full log is a download. */
  log: Line[] = [];
  lines = 0;
  events = 0;
  /** When the latest event was stored, ms since epoch. */
  lastAt: number | null = null;
  resultVersion: number | null = null;
  notes: string[] = [];
  stderr: string | null = null;
  /**
   * The server's `event: end` has arrived: it comes after every stored event of a finished run. Until then a replay
   * is still catching up, so nothing may be called stopped, skipped or final.
   */
  ended = false;

  end() {
    this.ended = true;
  }

  add(e: Ev) {
    this.events++;
    const at = e.at ? Date.parse(e.at) : Number.NaN;
    const t = Number.isNaN(at) ? undefined : at;
    if (t) this.lastAt = t;
    const l = line(e);
    if (l) {
      this.lines++;
      this.log.push(l);
      if (this.log.length > LOG_MAX * 1.5) this.log = this.log.slice(-LOG_MAX);
    }
    if (e.event === "issue-opened") this.issue(e.issue as Issue);
    else if (e.event === "hub-result") this.resultVersion = Number(e.version);
    else if (e.event === "hub-note" && typeof e.message === "string") this.notes.push(e.message);
    else if (e.event === "hub-stderr" && typeof e.text === "string") this.stderr = e.text;
    const st = typeof e.stage === "string" ? e.stage : null;
    if (!st) return;
    if (!this.stages[st]) this.stages[st] = { status: "running", done: 0, total: null, label: "", items: 0 };
    const cur = this.stages[st];
    if (e.event === "stage-started") {
      cur.status = "running";
      cur.startedAt = t;
    } else if (e.event === "progress") {
      cur.done = Number(e.done);
      cur.total = e.total == null ? null : Number(e.total);
      cur.label = String(e.label);
    } else if (e.event === "item-result") cur.items++;
    else if (e.event === "stage-finished") {
      cur.status = "done";
      cur.summary = e.summary as Summary;
      cur.endedAt = t;
    }
  }

  private issue(i: Issue) {
    const tpl = template(i);
    const key = `${i.severity}\u0000${i.kind}\u0000${tpl}`;
    let g = this.groups.get(key);
    if (!g) {
      g = {
        key,
        severity: String(i.severity ?? "info"),
        kind: String(i.kind ?? "issue"),
        stage: String(i.stage ?? ""),
        template: tpl,
        count: 0,
        examples: [],
      };
      this.groups.set(key, g);
    }
    g.count++;
    if (g.examples.length < EXAMPLES) g.examples.push(i.item ?? String(i.message ?? ""));
  }

  /** Errors first, then warnings, then info; biggest groups first within each. */
  sortedGroups(): IssueGroup[] {
    const rank = (s: string) => (s === "error" ? 0 : s === "warning" ? 1 : 2);
    return [...this.groups.values()].sort((a, b) => rank(a.severity) - rank(b.severity) || b.count - a.count);
  }

  tail(onlyProblems: boolean): Line[] {
    const xs = this.log.slice(-LOG_MAX);
    return onlyProblems ? xs.filter((l) => l.lvl !== "info") : xs;
  }
}

/** "Analyse", "Schema": one stage-name style everywhere (the CLI's "schema-check" is the overview's "Schema"). */
export function stageLabel(s: string): string {
  const n = s === "schema-check" ? "schema" : s;
  return n.charAt(0).toUpperCase() + n.slice(1);
}

/**
 * What a run did and when, for its title and breadcrumb: "Dry run · 22 Dec 00:18", "Apply · …",
 * "Extract, normalise · …". The id is secondary.
 */
export function runTitle(r: {
  stages: readonly string[] | "all";
  apply: boolean;
  created_at: Date | string;
}) {
  const kind =
    r.stages === "all"
      ? r.apply
        ? "Apply"
        : "Dry run"
      : `${r.stages.map((s, i) => (i ? stageLabel(s).toLowerCase() : stageLabel(s))).join(", ")}${r.apply ? " (apply)" : r.stages.includes("load") ? " (dry run)" : ""}`;
  return `${kind} · ${fmtShort(new Date(r.created_at))}`;
}

const CHIP_LABEL: Partial<Record<State, string>> = {
  clean: "Clean",
  warnings: "Warnings",
  errors: "Errors",
  "dry-run": "Dry run",
  interrupted: "Interrupted",
};

/**
 * One stage's chip. Terminal words ("Didn't run", "Stopped", "Skipped") only once the digest has `ended`: before
 * that, a finished run's replay is mid-way and a stage it hasn't reached yet is only waiting.
 */
export function stageChip(
  s: StageLive | undefined,
  name: string,
  run: { ended: boolean; dryRun: boolean; apply: boolean },
): { state: State; label: string } {
  if (!s) {
    if (run.ended && name === "verify" && run.dryRun) return { state: "skipped", label: "Skipped" };
    return { state: "not-run", label: run.ended ? "Didn’t run" : "Waiting" };
  }
  if (s.status === "running") {
    const pct = s.total ? `${Math.floor((s.done / s.total) * 100)}%` : null;
    // Still "running" after the end: it never finished, so it's no longer in progress.
    if (run.ended) return { state: "interrupted", label: pct ? `Stopped at ${pct}` : "Stopped" };
    return { state: "running", label: pct ?? "Running" };
  }
  const state =
    runState({
      id: "",
      stage: name,
      startedAt: "",
      endedAt: "",
      summary: s.summary ?? null,
      dryRun: name === "load" && !run.apply,
    }) ?? "interrupted";
  return { state, label: CHIP_LABEL[state] ?? state };
}

/** "4 min 12 s", "38 s", "1 h 3 min". */
export function fmtDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min${s % 60 ? ` ${s % 60} s` : ""}`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}
