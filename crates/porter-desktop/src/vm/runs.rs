//! The Runs section: stored run history per stage, and the live log of the current run.

use std::collections::VecDeque;

use porter_engine::events::Event;
use porter_engine::store::RunRow;
use porter_model::Stage;

use super::pipeline::{counts_line, name, state_text};
use super::words::{sentence, took, when};
use crate::ui::chip::ChipState;
use porter_engine::session::{StageState, run_state};

/// Runs per stage, newest first.
pub type History = Vec<(Stage, Vec<RunRow>)>;

/// The live log keeps the newest lines only.
pub const LOG_CAP: usize = 2000;

#[derive(Default)]
pub struct Runs {
    log: VecDeque<String>,
    /// Runs per stage, newest first; None until the first query lands.
    pub history: Option<Result<History, String>>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct HistoryRow {
    pub started_at: String,
    pub took: String,
    /// "Clean", "Errors", "Errors (dry run)", "Interrupted".
    pub outcome: String,
    pub counts: String,
    /// The stage state the run ended in, for its chip.
    pub chip: ChipState,
}

impl Runs {
    pub fn push(&mut self, line: String) {
        if self.log.len() >= LOG_CAP {
            self.log.pop_front();
        }
        self.log.push_back(line);
    }

    pub fn log(&self) -> &VecDeque<String> {
        &self.log
    }

    /// A new run starts a fresh log.
    pub fn start_run(&mut self, what: String) {
        self.log.clear();
        self.push(what);
    }

    /// The events worth a log line (progress is shown on the strip, not here).
    pub fn on_event(&mut self, e: &Event) {
        match e {
            Event::StageStarted { stage, .. } => self.push(format!("{} started", name(*stage))),
            Event::IssueOpened { issue } => self.push(format!(
                "{:?} {}: {}",
                issue.severity,
                name(issue.stage),
                issue.message
            )),
            Event::StageFinished { stage, summary, .. } => self.push(format!(
                "{} finished: {} done, {} failed, {} errors, {} warnings",
                name(*stage),
                summary.done,
                summary.failed,
                summary.errors,
                summary.warnings
            )),
            Event::Progress { .. } | Event::ItemResult { .. } => {}
        }
    }
}

/// Every stage's runs in one list, newest first (run ids are UUIDv7, so they sort by start).
pub fn merged(h: &History) -> Vec<(Stage, &RunRow)> {
    let mut all: Vec<_> = h
        .iter()
        .flat_map(|(s, runs)| runs.iter().map(|r| (*s, r)))
        .collect();
    all.sort_by(|a, b| b.1.id.cmp(&a.1.id));
    all
}

pub fn history_row(r: &RunRow) -> HistoryRow {
    let state = run_state(r);
    HistoryRow {
        chip: ChipState::from(&state),
        started_at: when(&r.started_at, chrono::Utc::now()),
        took: r
            .ended_at
            .as_deref()
            .and_then(|e| took(&r.started_at, e))
            .unwrap_or_else(|| "\u{2014}".into()),
        outcome: match state {
            StageState::DryRun => "Dry run · nothing written".into(),
            s if r.dry_run => format!("{} (dry run)", sentence(state_text(&s))),
            s => sentence(state_text(&s)),
        },
        counts: r.summary.as_ref().map(counts_line).unwrap_or_default(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn log_bounded() {
        let mut r = Runs::default();
        for i in 0..LOG_CAP + 5 {
            r.push(format!("line {i}"));
        }
        assert_eq!(r.log().len(), LOG_CAP);
        assert_eq!(r.log().front().unwrap(), "line 5");
        assert_eq!(r.log().back().unwrap(), &format!("line {}", LOG_CAP + 4));
        r.start_run("load started".into());
        assert_eq!(r.log().len(), 1);
    }

    #[test]
    fn history_row_labels_dry_runs() {
        let r = RunRow {
            id: "r".into(),
            porter_version: "2.0.0".into(),
            started_at: "t0".into(),
            ended_at: Some("t1".into()),
            summary: Some(Default::default()),
            dry_run: true,
            config_fp: None,
        };
        assert_eq!(history_row(&r).outcome, "Dry run · nothing written");
        assert_eq!(history_row(&r).chip, ChipState::DryRun);
    }

    #[test]
    fn runs_of_every_stage_merge_newest_first() {
        let run = |id: &str| RunRow {
            id: id.into(),
            porter_version: "2.0.0".into(),
            started_at: "t0".into(),
            ended_at: None,
            summary: None,
            dry_run: false,
            config_fp: None,
        };
        let h = vec![
            (Stage::Analyse, vec![run("5"), run("1")]),
            (Stage::Extract, vec![run("3")]),
        ];
        let ids: Vec<_> = merged(&h).iter().map(|(_, r)| r.id.as_str()).collect();
        assert_eq!(ids, ["5", "3", "1"]);
    }

    #[test]
    fn dry_run_history_never_reads_as_a_written_success() {
        let r = RunRow {
            id: "r".into(),
            porter_version: "2.0.0".into(),
            started_at: "t0".into(),
            ended_at: Some("t1".into()),
            summary: Some(Default::default()),
            dry_run: true,
            config_fp: None,
        };
        // The history row is plain text with no tone: it carries no green or ✓, and the
        // outcome always says "dry run".
        let h = history_row(&r);
        assert!(h.outcome.contains("Dry run") && !h.outcome.contains('✓'));
    }
}
