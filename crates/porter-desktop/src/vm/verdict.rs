//! Where the project stands, in one sentence, why, and the one thing to do next. The top
//! of the Overview, the top bar and the launcher all say this, so they never disagree.

use porter_engine::session::{Overview, StageState};
use porter_model::{Severity, Stage};
use serde::{Deserialize, Serialize};

use super::nav::Link;
use super::pipeline::{Pipeline, StageRow};
use super::words::{count, stage as stage_name};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Level {
    /// Nothing wrong, not finished.
    Todo,
    Running,
    /// Errors, or a stage that did not finish.
    Blocked,
    /// The dry run holds and nothing is open against it. Not green: nothing is written.
    Ready,
    /// Written and verified with no open errors. The only green.
    Done,
}

/// Where a reason leads.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Go {
    Issues(Link),
    Mapping,
}

/// The one button.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Next {
    /// Runs the stage; a load is always a dry run.
    Run(Stage),
    /// An interrupted writing load: through the Apply sheet.
    ResumeApply,
    Apply,
    /// Opens Issues on the open errors.
    Errors,
    /// Opens Mapping on its first problem.
    Mapping,
    Cancel,
}

impl Next {
    pub fn label(self) -> String {
        match self {
            Next::Run(Stage::Load) => "Dry run load".into(),
            Next::Run(s) => format!("Run {}", stage_name(s).to_lowercase()),
            Next::ResumeApply => "Resume load\u{2026}".into(),
            Next::Apply => "Apply load\u{2026}".into(),
            Next::Errors => "Review errors".into(),
            Next::Mapping => "Fix mapping".into(),
            Next::Cancel => "Cancel".into(),
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Verdict {
    pub level: Level,
    pub title: String,
    /// Why, most important first; a count links to the rows it counts.
    pub reasons: Vec<(String, Option<Go>)>,
    pub next: Option<Next>,
    /// Stages whose result still holds.
    pub done: usize,
}

/// The stage has a result, and it still holds.
fn holds(r: &StageRow) -> bool {
    r.stale.is_none()
        && matches!(
            r.state,
            StageState::Clean | StageState::Warnings | StageState::Errors | StageState::DryRun
        )
}

/// `host`: where the load writes; None when no destination is set. None while the stored
/// state has not been read: never a guess. `mapping`: errors on the mapping right now; the
/// stored issues only learn of them when Schema next runs. None until it has been read.
pub fn verdict(p: &Pipeline, host: Option<&str>, mapping: Option<u64>) -> Option<Verdict> {
    let ov = p.overview.as_ref()?;
    Some(judge(&p.rows(), ov, host, mapping))
}

fn judge(rows: &[StageRow], ov: &Overview, host: Option<&str>, mapping: Option<u64>) -> Verdict {
    let bad_mapping = mapping.unwrap_or(0);
    let errors = ov.open_errors > 0 || bad_mapping > 0;
    let done = rows.iter().filter(|r| holds(r)).count();
    let at = |s: Stage| rows.iter().find(|r| r.stage == s);
    let place = host.unwrap_or("the new site");
    let mut reasons = vec![];
    if ov.open_errors > 0 {
        reasons.push((
            count(ov.open_errors, "open error"),
            Some(Go::Issues(Link::severity(Severity::Error))),
        ));
    }
    match mapping {
        None => reasons.push(("Checking the mapping\u{2026}".into(), None)),
        Some(0) => {}
        Some(n) => reasons.push((count(n, "mapping error"), Some(Go::Mapping))),
    }
    if ov.open_warnings > 0 {
        reasons.push((
            format!("{} to review", count(ov.open_warnings, "warning")),
            Some(Go::Issues(Link::severity(Severity::Warning))),
        ));
    }
    let make = |level, title: String, reasons, next| Verdict {
        level,
        title,
        reasons,
        next,
        done,
    };

    if let Some(r) = rows.iter().find(|r| r.state == StageState::Running) {
        return make(
            Level::Running,
            format!("{} is running", stage_name(r.stage)),
            vec![(r.status.clone(), None)],
            Some(Next::Cancel),
        );
    }
    if ov.last_runs.is_empty() && rows.iter().all(|r| r.state == StageState::Never) {
        return make(
            Level::Todo,
            "Not started".into(),
            vec![(
                "Analyse looks at the old site and lists what is there.".into(),
                None,
            )],
            Some(Next::Run(Stage::Analyse)),
        );
    }

    let unwritten = !ov.ever_written;
    if unwritten {
        reasons.push((format!("Nothing has been written to {place}"), None));
    }
    // The first stage without a result that holds is the next thing to do; verify only
    // counts once something has been written.
    let written = at(Stage::Load).is_some_and(|r| {
        !r.dry_run
            && matches!(
                r.state,
                StageState::Clean | StageState::Warnings | StageState::Errors
            )
    });
    if !unwritten && !written {
        reasons.push((format!("{place} holds an earlier load"), None));
    }
    let todo = rows
        .iter()
        .find(|r| !holds(r) && (r.stage != Stage::Verify || written));
    if let Some(r) = todo {
        let name = stage_name(r.stage);
        let (level, why) = match (&r.state, &r.stale) {
            (StageState::CouldNotRun(e), _) => (Level::Blocked, format!("{name} failed: {e}")),
            (StageState::Interrupted, _) => (Level::Blocked, format!("{name} was interrupted")),
            (_, Some(why)) => (Level::Todo, format!("{name} is out of date. {why}")),
            _ => (Level::Todo, format!("{name} has not run yet")),
        };
        reasons.insert(0, (why, None));
        let level = if errors { Level::Blocked } else { level };
        let title = match r.stage {
            Stage::Verify if errors => "Written, with errors to fix".to_string(),
            Stage::Verify => "Written, not yet verified".into(),
            _ if errors => "Blocked by errors".into(),
            _ if unwritten => "Not ready to apply".into(),
            _ => "Changes not applied yet".into(),
        };
        let next = if r.stage as usize >= Stage::Schema as usize && host.is_none() {
            reasons.insert(0, ("No destination is set in porter.toml".into(), None));
            None
        } else if r.stage == Stage::Load && !r.dry_run && r.state == StageState::Interrupted {
            Some(Next::ResumeApply)
        } else {
            Some(Next::Run(r.stage))
        };
        return make(level, title, reasons, next);
    }
    if errors {
        let title = if written {
            "Written, with errors to fix"
        } else {
            "Blocked by errors"
        };
        let next = if ov.open_errors > 0 {
            Next::Errors
        } else {
            Next::Mapping
        };
        return make(Level::Blocked, title.into(), reasons, Some(next));
    }
    if written {
        reasons.push((format!("{place} holds everything porter wrote"), None));
        return make(Level::Done, "Migrated and verified".into(), reasons, None);
    }
    make(
        Level::Ready,
        "Ready to apply".into(),
        reasons,
        Some(Next::Apply),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rows(states: [StageState; 6]) -> Vec<StageRow> {
        porter_engine::session::STAGES
            .into_iter()
            .zip(states)
            .map(|(stage, state)| StageRow {
                stage,
                name: String::new(),
                dry_run: state == StageState::DryRun,
                state,
                label: String::new(),
                status: String::new(),
                stale: None,
                last_run: None,
                summary: None,
            })
            .collect()
    }

    fn ov(errors: u64, warnings: u64, ever_written: bool) -> Overview {
        Overview {
            open_errors: errors,
            open_warnings: warnings,
            ever_written,
            ..Default::default()
        }
    }

    const HOST: Option<&str> = Some("new.example.com");
    use StageState::*;

    #[test]
    fn unread_state_is_never_a_verdict() {
        assert_eq!(verdict(&Pipeline::default(), HOST, None), None);
    }

    #[test]
    fn a_new_project_starts_with_analyse() {
        let v = judge(
            &rows([Never, Never, Never, Never, Never, Never]),
            &ov(0, 0, false),
            HOST,
            Some(0),
        );
        assert_eq!((v.title.as_str(), v.done), ("Not started", 0));
        assert_eq!(v.next, Some(Next::Run(Stage::Analyse)));
    }

    #[test]
    fn a_stale_stage_is_next_and_errors_still_show_first_class() {
        let mut r = rows([Clean, Errors, Warnings, Clean, DryRun, Skipped]);
        r[3].stale = Some("normalise re-ran since".into());
        r[4].stale = Some("normalise re-ran since".into());
        let v = judge(&r, &ov(14538, 15094, false), HOST, Some(0));
        assert_eq!(v.title, "Blocked by errors");
        assert_eq!(v.level, Level::Blocked);
        assert_eq!(v.next, Some(Next::Run(Stage::Schema)));
        assert_eq!(v.done, 3);
        assert_eq!(v.reasons[1].0, "14,538 open errors");
        assert_eq!(
            v.reasons[1].1,
            Some(Go::Issues(Link::severity(Severity::Error)))
        );
    }

    #[test]
    fn open_errors_block_and_a_fresh_dry_run_without_them_is_ready_but_not_done() {
        let r = rows([Clean, Clean, Clean, Clean, DryRun, Skipped]);
        assert_eq!(
            judge(&r, &ov(1, 0, false), HOST, Some(0)).next,
            Some(Next::Errors)
        );
        let v = judge(&r, &ov(0, 2, false), HOST, Some(0));
        assert_eq!((v.level, v.next), (Level::Ready, Some(Next::Apply)));
        assert!(
            v.reasons
                .iter()
                .any(|(s, _)| s.contains("Nothing has been written"))
        );
    }

    #[test]
    fn mapping_errors_block_and_lead_to_mapping() {
        let r = rows([Clean, Clean, Clean, Clean, DryRun, Skipped]);
        let v = judge(&r, &ov(0, 0, true), HOST, Some(37));
        assert_eq!((v.level, v.next), (Level::Blocked, Some(Next::Mapping)));
        assert_eq!(v.title, "Blocked by errors");
        assert_eq!(
            v.reasons[0],
            ("37 mapping errors".into(), Some(Go::Mapping))
        );
        assert!(v.reasons[1].0.contains("holds an earlier load"));
        let v = judge(&r, &ov(0, 0, true), HOST, None);
        assert!(v.reasons[0].0.contains("Checking the mapping"));
    }

    #[test]
    fn only_written_and_verified_without_errors_is_done() {
        let r = rows([Clean, Clean, Clean, Clean, Clean, Never]);
        let v = judge(&r, &ov(0, 0, true), HOST, Some(0));
        assert_eq!(v.title, "Written, not yet verified");
        assert_eq!(v.next, Some(Next::Run(Stage::Verify)));
        let r = rows([Clean, Clean, Clean, Clean, Clean, Clean]);
        assert_eq!(judge(&r, &ov(0, 0, true), HOST, Some(0)).level, Level::Done);
        assert_eq!(
            judge(&r, &ov(3, 0, true), HOST, Some(0)).level,
            Level::Blocked
        );
    }

    #[test]
    fn a_dry_run_after_a_real_load_offers_apply_again() {
        let r = rows([Clean, Clean, Clean, Clean, DryRun, Clean]);
        let v = judge(&r, &ov(0, 0, true), HOST, Some(0));
        assert_eq!((v.level, v.next), (Level::Ready, Some(Next::Apply)));
    }

    #[test]
    fn an_interrupted_write_resumes_through_the_sheet() {
        let r = rows([Clean, Clean, Clean, Clean, Interrupted, Never]);
        assert_eq!(
            judge(&r, &ov(0, 0, true), HOST, Some(0)).next,
            Some(Next::ResumeApply)
        );
    }

    #[test]
    fn without_a_destination_nothing_past_normalise_is_offered() {
        let r = rows([Clean, Clean, Clean, Never, Never, Never]);
        let v = judge(&r, &ov(0, 0, false), None, Some(0));
        assert_eq!(v.next, None);
        assert!(v.reasons[0].0.contains("No destination"));
    }
}
