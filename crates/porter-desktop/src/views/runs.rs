//! Runs: every run, newest first, and the live log of the current one while there is one.

use gpui::prelude::*;
use gpui::{Context, IntoElement, ParentElement, Styled, div, px, uniform_list};
use gpui_component::{ActiveTheme, v_flex};

use super::overview::error;
use crate::project_window::ProjectWindow;
use crate::theme::{radius, space, text, tokens};
use crate::ui::chip::Chip;
use crate::ui::focus::ring;
use crate::ui::table::{self, Col, heading};
use crate::vm::runs::{history_row, merged};
use crate::vm::words::{count, stage as stage_name};

const COLS: [(&str, Col); 5] = [
    ("Stage", Col::Fixed(90.)),
    ("Started", Col::Fixed(130.)),
    ("Took", Col::Fixed(90.)),
    ("Outcome", Col::Fixed(190.)),
    ("Counts", Col::Flex),
];

const LINE: gpui::Pixels = px(18.);

pub fn render(w: &ProjectWindow, cx: &mut Context<ProjectWindow>) -> impl IntoElement {
    let n = w.runs.log().len();
    let total = match &w.runs.history {
        Some(Ok(h)) => count(h.iter().map(|(_, r)| r.len() as u64).sum(), "run"),
        _ => String::new(),
    };
    v_flex()
        .size_full()
        .px(space::S6)
        .pt(space::S4)
        .gap(space::S3)
        .child(table::page_head("Runs", total, cx))
        .children((n > 0).then(|| log(n, cx)))
        .child(history(w, cx))
}

/// The log of the run in this window, newest line first.
fn log(n: usize, cx: &mut Context<ProjectWindow>) -> impl IntoElement {
    let t = tokens(cx);
    let lines = uniform_list(
        "run-log",
        n,
        cx.processor(|this, range: std::ops::Range<usize>, _, cx| {
            let log = this.runs.log();
            let mono = cx.theme().mono_font_family.clone();
            range
                .map(|i| {
                    let line = log
                        .len()
                        .checked_sub(1 + i)
                        .and_then(|j| log.get(j))
                        .cloned()
                        .unwrap_or_default();
                    table::cell(("log", i), line, Col::Flex)
                        .h(LINE)
                        .flex_none()
                        .line_height(LINE)
                        .text_size(text::MICRO)
                        .font_family(mono.clone())
                })
                .collect::<Vec<_>>()
        }),
    )
    .size_full();
    v_flex()
        .flex_none()
        .gap(space::S2)
        .pb(space::S3)
        .child(heading("This session"))
        .child(
            div()
                .h(px((n as f32).min(10.) * 18. + 18.))
                .flex_none()
                .p(space::S2)
                .border_1()
                .border_color(t.border)
                .rounded(radius::MD)
                .bg(t.surface)
                .child(lines),
        )
}

fn history(w: &ProjectWindow, cx: &mut Context<ProjectWindow>) -> gpui::AnyElement {
    let all = match &w.runs.history {
        None => return table::loading("Reading the run history\u{2026}", cx).into_any_element(),
        Some(Err(e)) => return error(e, cx).into_any_element(),
        Some(Ok(h)) => merged(h),
    };
    if all.is_empty() {
        return table::empty(
            "Nothing has run yet",
            "Start with Analyse on the Overview. Every run is listed here.",
            cx,
        )
        .into_any_element();
    }
    let n = all.len();
    // Not linked: a run's counts (done, failed, errors, warnings) describe that run, and
    // Issues has no per-run filter, so a link would land on rows that are not its own.
    let rows = uniform_list(
        "history",
        n,
        cx.processor(move |this, range: std::ops::Range<usize>, window, cx| {
            let t = tokens(cx);
            let Some(Ok(h)) = &this.runs.history else {
                return vec![];
            };
            let all = merged(h);
            range
                .filter_map(|i| {
                    let (stage, r) = *all.get(i)?;
                    let h = history_row(r);
                    let here = this.navs.history.on(i, n, window);
                    Some(
                        table::row(("run-row", i), false, cx)
                            .when(here, |d| d.child(ring(t.accent, |_, _| true)))
                            .child(table::sized(div(), COLS[0].1).child(stage_name(stage)))
                            .child(table::cell(("run-start", i), h.started_at, COLS[1].1))
                            .child(table::cell(("run-took", i), h.took, COLS[2].1))
                            .child(
                                table::sized(div().flex(), COLS[3].1)
                                    .child(Chip::new(h.chip).label(h.outcome)),
                            )
                            .child(
                                table::cell(("run-counts", i), h.counts, COLS[4].1)
                                    .text_color(t.muted),
                            ),
                    )
                })
                .collect::<Vec<_>>()
        }),
    )
    .size_full();
    let rows = w
        .navs
        .history
        .wrap(rows, n, 1, |w| &mut w.navs.history, |_, _, _, _| {}, cx);
    v_flex()
        .flex_1()
        .min_h_0()
        .child(table::header(&COLS, cx))
        .child(div().flex_1().min_h_0().child(rows))
        .into_any_element()
}
