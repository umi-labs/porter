//! Issues: the filterable table, a selection, bulk resolve (handled manually needs a note,
//! as in the TUI) and the jump to the item an issue is about. All issues are read once and
//! filtered here, so the counts are exact. Shared with the Destination view.

use std::collections::BTreeSet;

use porter_model::{Issue, IssueKind, ItemKind, Resolution, Severity, Stage};
use uuid::Uuid;

use super::words::{count, num, sentence};

const KINDS: [IssueKind; 12] = [
    IssueKind::UnresolvedLink,
    IssueKind::MissingMedia,
    IssueKind::UnmappedField,
    IssueKind::UnsupportedBlock,
    IssueKind::UnresolvedRelation,
    IssueKind::ParentMissing,
    IssueKind::RedirectChain,
    IssueKind::RedirectLoop,
    IssueKind::WriteFailed,
    IssueKind::AccessGap,
    IssueKind::ConverterMissing,
    IssueKind::SchemaMismatch,
];

/// Which resolutions the table shows.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Status {
    #[default]
    Open,
    Closed,
    All,
}

impl Status {
    fn keeps(self, r: &Resolution) -> bool {
        match self {
            Status::Open => *r == Resolution::Open,
            Status::Closed => *r != Resolution::Open,
            Status::All => true,
        }
    }
}

/// What the resolve form can do to the selected issues.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Choice {
    HandledManually,
    WontFix,
    Reopen,
}

impl Choice {
    /// What was done, for the report: never "resolved" for a reopen.
    pub fn done(self) -> &'static str {
        match self {
            Choice::HandledManually => "marked handled",
            Choice::WontFix => "marked won't fix",
            Choice::Reopen => "reopened",
        }
    }
}

/// Where "jump to item" goes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Jump {
    Content,
    Media,
}

#[derive(Default)]
pub struct Issues {
    /// Bumped when the store changes; replies to older reads are dropped.
    pub generation: u64,
    asked: bool,
    loading: bool,
    all: Vec<Issue>,
    error: Option<String>,
    pub stage: Option<Stage>,
    pub kind: Option<IssueKind>,
    pub severity: Option<Severity>,
    pub status: Status,
    pub text: String,
    selected: BTreeSet<Uuid>,
    /// How the last resolve (or jump, or open) went, kept verbatim.
    pub note: Option<String>,
}

pub fn kind_name(k: IssueKind) -> String {
    serde_json::to_value(k)
        .ok()
        .and_then(|v| v.as_str().map(String::from))
        .unwrap_or_default()
}

/// The kind in plain words: "Missing media".
pub fn kind_label(k: IssueKind) -> String {
    sentence(&kind_name(k))
}

/// The view a jump lands in; items of other kinds have no view.
pub fn jump_target(k: ItemKind) -> Result<Jump, String> {
    match k {
        ItemKind::Document => Ok(Jump::Content),
        ItemKind::Media => Ok(Jump::Media),
        other => Err(format!("no view shows {} items", other.as_str())),
    }
}

impl Issues {
    /// The section was shown: true when the issues must be read (first time only).
    pub fn open(&mut self) -> bool {
        if self.asked {
            return false;
        }
        self.asked = true;
        self.loading = true;
        true
    }

    /// The store changed: true when what is shown must be read again.
    pub fn invalidate(&mut self) -> bool {
        if !self.asked {
            return false;
        }
        self.generation += 1;
        self.loading = true;
        self.error = None;
        true
    }

    pub fn land(&mut self, generation: u64, result: Result<Vec<Issue>, String>) {
        if generation != self.generation || !self.loading {
            return;
        }
        self.loading = false;
        match result {
            Ok(mut v) => {
                // Errors first, then warnings; the store's order within each.
                v.sort_by_key(|i| match i.severity {
                    Severity::Error => 0,
                    Severity::Warning => 1,
                    Severity::Info => 2,
                });
                self.all = v;
                let ids: BTreeSet<Uuid> = self.all.iter().map(|i| i.id).collect();
                self.selected.retain(|id| ids.contains(id));
            }
            Err(e) => self.error = Some(e),
        }
    }

    pub fn all(&self) -> &[Issue] {
        &self.all
    }

    pub fn error(&self) -> Option<&str> {
        self.error.as_deref()
    }

    pub fn loaded(&self) -> bool {
        self.asked && !self.loading
    }

    /// The issues the filters keep, errors first.
    pub fn visible(&self) -> Vec<&Issue> {
        let text = self.text.trim().to_lowercase();
        self.all
            .iter()
            .filter(|i| {
                self.stage.is_none_or(|s| s == i.stage)
                    && self.kind.is_none_or(|k| k == i.kind)
                    && self.severity.is_none_or(|s| s == i.severity)
                    && self.status.keeps(&i.resolution)
                    && (text.is_empty()
                        || i.message.to_lowercase().contains(&text)
                        || kind_name(i.kind).contains(&text)
                        || kind_label(i.kind).to_lowercase().contains(&text))
            })
            .collect()
    }

    /// Lands on the rows a count counted: open issues of `stage`, `kind` and `severity`
    /// (None: any), nothing else filtering them out. The selection is kept.
    pub fn focus(
        &mut self,
        stage: Option<Stage>,
        kind: Option<IssueKind>,
        severity: Option<Severity>,
    ) {
        self.stage = stage;
        self.kind = kind;
        self.severity = severity;
        self.status = Status::Open;
        self.text.clear();
    }

    /// Issues of `status` that the other three filters keep: what a chip's number means.
    fn count(
        &self,
        status: Status,
        stage: Option<Stage>,
        kind: Option<IssueKind>,
        severity: Option<Severity>,
    ) -> usize {
        self.all
            .iter()
            .filter(|i| {
                stage.is_none_or(|s| s == i.stage)
                    && kind.is_none_or(|k| k == i.kind)
                    && severity.is_none_or(|s| s == i.severity)
                    && status.keeps(&i.resolution)
            })
            .count()
    }

    /// The kinds, those with the most open errors first, then by how many are open. The same
    /// order whatever is filtered, so the list does not jump about.
    pub fn kinds(&self) -> Vec<IssueKind> {
        let mut by_kind = KINDS.map(|k| (k, 0usize, 0usize));
        for i in self
            .all
            .iter()
            .filter(|i| Status::Open.keeps(&i.resolution))
        {
            if let Some(k) = by_kind.iter_mut().find(|k| k.0 == i.kind) {
                k.1 += (i.severity == Severity::Error) as usize;
                k.2 += 1;
            }
        }
        by_kind.sort_by_key(|k| std::cmp::Reverse((k.1, k.2)));
        by_kind.map(|k| k.0).to_vec()
    }

    /// The number on a kind chip: the rows the table shows once it is clicked.
    pub fn kind_count(&self, kind: IssueKind) -> usize {
        self.count(self.status, self.stage, Some(kind), self.severity)
    }

    /// The number on a severity chip.
    pub fn severity_count(&self, severity: Severity) -> usize {
        self.count(self.status, self.stage, self.kind, Some(severity))
    }

    /// The number on a stage chip.
    pub fn stage_count(&self, stage: Stage) -> usize {
        self.count(self.status, Some(stage), self.kind, self.severity)
    }

    /// Open issues of a stage and severity, once read: the number on a stage card.
    /// Following it (`focus`) shows exactly this many rows.
    pub fn open_count(&self, stage: Stage, severity: Severity) -> Option<usize> {
        self.loaded()
            .then(|| self.count(Status::Open, Some(stage), None, Some(severity)))
    }

    /// Why the table has no rows, when it has none: nothing at all, or the filters.
    pub fn empty(&self) -> Option<(&'static str, &'static str)> {
        if !self.loaded() || self.error.is_some() || !self.visible().is_empty() {
            return None;
        }
        Some(if self.all.is_empty() {
            (
                "No issues",
                "Nothing has opened an issue yet. Run the stages and they appear here.",
            )
        } else {
            (
                "No issue matches these filters",
                "Clear a filter to see more of the issues.",
            )
        })
    }

    pub fn is_selected(&self, id: Uuid) -> bool {
        self.selected.contains(&id)
    }

    pub fn selected_count(&self) -> usize {
        self.selected.len()
    }

    pub fn toggle(&mut self, id: Uuid) {
        if !self.selected.remove(&id) {
            self.selected.insert(id);
        }
    }

    /// Selects every visible issue, or clears the selection when all of them already are.
    pub fn toggle_all(&mut self) {
        let ids: Vec<Uuid> = self.visible().iter().map(|i| i.id).collect();
        if !ids.is_empty() && ids.iter().all(|id| self.selected.contains(id)) {
            for id in ids {
                self.selected.remove(&id);
            }
        } else {
            self.selected.extend(ids);
        }
    }

    /// What pressing Resolve would do: the selected ids and the resolution, or why not.
    pub fn plan(&self, choice: Choice, note: &str) -> Result<(Vec<Uuid>, Resolution), String> {
        if self.selected.is_empty() {
            return Err("select at least one issue".into());
        }
        let r = match choice {
            Choice::HandledManually if note.trim().is_empty() => {
                return Err("a note is required for \"handled manually\"".into());
            }
            Choice::HandledManually => Resolution::HandledManually {
                note: note.trim().to_string(),
            },
            Choice::WontFix => Resolution::WontFix,
            Choice::Reopen => Resolution::Open,
        };
        Ok((self.selected.iter().copied().collect(), r))
    }

    /// Takes the per-issue results of a bulk resolve: resolved issues leave the selection,
    /// failed ones stay selected. Returns the report (never "all resolved" when some failed).
    pub fn resolved(&mut self, choice: Choice, results: Vec<(Uuid, Result<(), String>)>) -> String {
        let total = results.len();
        let mut failed = vec![];
        for (id, r) in results {
            match r {
                Ok(()) => {
                    self.selected.remove(&id);
                }
                Err(e) => {
                    let what = self
                        .all
                        .iter()
                        .find(|i| i.id == id)
                        .map_or(id.to_string(), |i| {
                            format!("{}: {}", kind_name(i.kind), i.message)
                        });
                    failed.push(format!("{what} ({e})"));
                }
            }
        }
        let mut s = format!("{} {} of {total}", choice.done(), total - failed.len());
        if !failed.is_empty() {
            s += &format!("; {} failed: {}", failed.len(), failed.join("; "));
        }
        s
    }

    /// The bulk call itself failed (not one issue): nothing is confirmed, the selection stays.
    pub fn resolve_failed(&self, error: &str) -> String {
        format!("bulk update failed: {error} — nothing confirmed")
    }

    /// "12 of 340 issues".
    pub fn summary(&self) -> String {
        if !self.loaded() {
            return "Loading…".into();
        }
        let (n, all) = (self.visible().len() as u64, self.all.len() as u64);
        if n == all {
            count(all, "issue")
        } else {
            format!("{} of {}", num(n), count(all, "issue"))
        }
    }

    pub fn clear_selection(&mut self) {
        self.selected.clear();
    }

    /// Every row the filters keep is selected.
    pub fn all_selected(&self) -> bool {
        let mut v = self.visible().into_iter().peekable();
        v.peek().is_some() && v.all(|i| self.selected.contains(&i.id))
    }
}

/// True for the issues the schema check opened, which the Destination view groups.
pub fn is_schema_check(i: &Issue) -> bool {
    i.stage == Stage::Schema && i.kind == IssueKind::SchemaMismatch
}

#[cfg(test)]
mod tests {
    use super::*;

    fn issue(n: u128, kind: IssueKind, sev: Severity, res: Resolution) -> Issue {
        Issue {
            id: Uuid::from_u128(n),
            kind,
            severity: sev,
            item: None,
            stage: Stage::Normalise,
            message: format!("message {n}"),
            details: serde_json::json!({}),
            resolution: res,
        }
    }

    fn loaded(v: Vec<Issue>) -> Issues {
        let mut s = Issues::default();
        assert!(s.open());
        s.land(s.generation, Ok(v));
        s
    }

    fn three() -> Issues {
        loaded(vec![
            issue(
                1,
                IssueKind::MissingMedia,
                Severity::Error,
                Resolution::Open,
            ),
            issue(
                2,
                IssueKind::UnmappedField,
                Severity::Warning,
                Resolution::Open,
            ),
            issue(
                3,
                IssueKind::MissingMedia,
                Severity::Warning,
                Resolution::WontFix,
            ),
        ])
    }

    #[test]
    fn bulk_resolve_requires_note_for_handled() {
        let mut s = three();
        // Nothing selected: refused.
        assert!(s.plan(Choice::WontFix, "").is_err());
        s.toggle_all();
        assert_eq!(s.selected_count(), 2, "only the visible (open) issues");
        // Handled manually needs a non-blank note.
        let e = s.plan(Choice::HandledManually, "  \n ").unwrap_err();
        assert!(e.contains("note is required"), "{e}");
        let (ids, r) = s.plan(Choice::HandledManually, "  fixed in CMS ").unwrap();
        assert_eq!(ids.len(), 2);
        assert_eq!(
            r,
            Resolution::HandledManually {
                note: "fixed in CMS".into()
            }
        );
        // The others need none.
        assert_eq!(s.plan(Choice::WontFix, "").unwrap().1, Resolution::WontFix);
        assert_eq!(s.plan(Choice::Reopen, "").unwrap().1, Resolution::Open);
    }

    #[test]
    fn bulk_resolve_reports_partial_failures() {
        let mut s = three();
        s.toggle_all();
        let a = Uuid::from_u128(1);
        let b = Uuid::from_u128(2);
        let report = s.resolved(
            Choice::HandledManually,
            vec![(a, Ok(())), (b, Err("database is locked".into()))],
        );
        assert!(report.starts_with("marked handled 1 of 2"), "{report}");
        assert!(report.contains("1 failed"), "{report}");
        assert!(report.contains("database is locked"), "{report}");
        assert!(!s.is_selected(a));
        assert!(s.is_selected(b), "a failed one stays selected for a retry");
        let all_ok = s.resolved(Choice::WontFix, vec![(b, Ok(()))]);
        assert_eq!(all_ok, "marked won't fix 1 of 1");
    }

    #[test]
    fn report_names_the_action() {
        let mut s = three();
        s.toggle_all();
        let ids: Vec<_> = s.selected.iter().copied().collect();
        let ok = |c| s_clone(c, &ids);
        fn s_clone(c: Choice, ids: &[Uuid]) -> String {
            let mut s = three();
            s.toggle_all();
            s.resolved(c, ids.iter().map(|i| (*i, Ok(()))).collect())
        }
        assert_eq!(ok(Choice::Reopen), "reopened 2 of 2");
        assert_eq!(ok(Choice::HandledManually), "marked handled 2 of 2");
    }

    #[test]
    fn failed_bulk_call_confirms_nothing() {
        let mut s = three();
        s.toggle_all();
        let m = s.resolve_failed("task panicked");
        assert_eq!(m, "bulk update failed: task panicked — nothing confirmed");
        assert_eq!(s.selected_count(), 2);
    }

    #[test]
    fn filters_narrow_and_count() {
        let mut s = three();
        assert_eq!(s.visible().len(), 2);
        assert_eq!(s.summary(), "2 of 3 issues");
        assert!(!s.all_selected());
        s.toggle_all();
        assert!(s.all_selected());
        s.status = Status::All;
        s.kind = Some(IssueKind::MissingMedia);
        assert_eq!(s.visible().len(), 2);
        s.severity = Some(Severity::Error);
        assert_eq!(s.visible().len(), 1);
        s.text = "MESSAGE 1".into();
        assert_eq!(s.visible().len(), 1);
        s.text = "nothing".into();
        assert!(s.visible().is_empty());
    }

    #[test]
    fn stale_reads_are_dropped_and_selection_follows_the_store() {
        let mut s = three();
        s.toggle(Uuid::from_u128(1));
        assert!(s.invalidate());
        let old = s.generation - 1;
        s.land(old, Ok(vec![]));
        assert!(!s.loaded(), "a reply to the old generation is ignored");
        // The issue was resolved elsewhere: it leaves the selection with the next read.
        s.land(
            s.generation,
            Ok(vec![issue(
                2,
                IssueKind::MissingMedia,
                Severity::Error,
                Resolution::Open,
            )]),
        );
        assert_eq!(s.selected_count(), 0);
    }

    #[test]
    fn jump_goes_to_documents_and_media_only() {
        assert_eq!(jump_target(ItemKind::Document), Ok(Jump::Content));
        assert_eq!(jump_target(ItemKind::Media), Ok(Jump::Media));
        assert!(jump_target(ItemKind::Route).unwrap_err().contains("route"));
    }

    #[test]
    fn a_count_lands_on_the_rows_it_counted() {
        let mut s = three();
        s.status = Status::All;
        s.text = "x".into();
        s.severity = Some(Severity::Info);
        s.focus(None, Some(IssueKind::MissingMedia), Some(Severity::Error));
        assert_eq!(s.status, Status::Open);
        assert!(s.text.is_empty());
        // The chip counts the rows the table then shows.
        assert_eq!(s.visible().len(), 1);
        // The closed missing-media issue is not counted on an open filter.
        s.focus(None, Some(IssueKind::MissingMedia), None);
        assert_eq!(s.kind_count(IssueKind::MissingMedia), 1);
        assert_eq!(s.visible().len(), s.kind_count(IssueKind::MissingMedia));
        s.focus(None, None, Some(Severity::Warning));
        assert_eq!(s.visible().len(), s.severity_count(Severity::Warning));
    }

    #[test]
    fn a_stage_card_count_opens_exactly_that_many_rows() {
        let mut a = issue(
            1,
            IssueKind::MissingMedia,
            Severity::Error,
            Resolution::Open,
        );
        a.stage = Stage::Extract;
        let mut b = issue(
            2,
            IssueKind::UnmappedField,
            Severity::Error,
            Resolution::Open,
        );
        b.stage = Stage::Extract;
        let c = issue(
            3,
            IssueKind::MissingMedia,
            Severity::Error,
            Resolution::Open,
        ); // normalise
        let mut d = issue(
            4,
            IssueKind::MissingMedia,
            Severity::Error,
            Resolution::WontFix,
        );
        d.stage = Stage::Extract;
        let mut s = loaded(vec![a, b, c, d]);
        assert_eq!(
            Issues::default().open_count(Stage::Extract, Severity::Error),
            None
        );
        for (stage, want) in [(Stage::Extract, 2), (Stage::Normalise, 1), (Stage::Load, 0)] {
            assert_eq!(s.open_count(stage, Severity::Error), Some(want));
            s.status = Status::All; // whatever the table showed before
            s.focus(Some(stage), None, Some(Severity::Error));
            assert_eq!(s.visible().len(), want, "{stage:?}");
        }
        // The stage chip's number is the rows the table shows after it is clicked.
        s.focus(None, Some(IssueKind::MissingMedia), None);
        assert_eq!(s.stage_count(Stage::Extract), 1);
        s.focus(Some(Stage::Extract), Some(IssueKind::MissingMedia), None);
        assert_eq!(s.visible().len(), 1);
        // Chips count within the other filters, so a kind chip matches its rows too.
        assert_eq!(s.kind_count(IssueKind::MissingMedia), s.visible().len());
    }

    #[test]
    fn empty_says_whether_it_is_the_filters() {
        let mut s = three();
        assert_eq!(s.empty(), None);
        s.focus(None, Some(IssueKind::WriteFailed), None);
        assert_eq!(s.empty().unwrap().0, "No issue matches these filters");
        assert_eq!(loaded(vec![]).empty().unwrap().0, "No issues");
        assert_eq!(Issues::default().empty(), None, "not loaded is not empty");
    }
}
