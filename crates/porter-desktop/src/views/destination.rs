//! Destination: how the mapping fits the new site's schema, by collection, and the schema
//! files porter can write. Generate, Prompt and Spec run as normal runs and then open the
//! folder they wrote to. A collection's counts open Issues filtered to the schema checks.

use gpui::prelude::*;
use gpui::{Context, IntoElement, ParentElement, Styled, div, px};
use gpui_component::tooltip::Tooltip;
use gpui_component::{h_flex, v_flex};
use porter_engine::session::StageState;
use porter_model::{IssueKind, Severity, Stage};

use super::overview::error;
use crate::project_window::ProjectWindow;
use crate::theme::{space, tokens};
use crate::ui::buttons::{Kind, button, enabled};
use crate::ui::chip::{Chip, ChipState};
use crate::ui::icons::icon;
use crate::ui::table::{self, Col, heading, muted};
use crate::vm::destination::{Group, Mode, UNTIED, groups};
use crate::vm::nav::Link;
use crate::vm::pipeline::relative_time;
use crate::vm::words::count;

fn about(m: Mode) -> &'static str {
    match m {
        Mode::Check => "Compares the mapping with the new site's config.",
        Mode::Generate => "Writes collection files to generated/payload/ in this project.",
        Mode::Prompt => "Writes reports/schema-prompt.md, a brief for building the schema.",
        Mode::Spec => "Writes reports/schema-spec.md and .html, the schema in full.",
    }
}

pub fn render(w: &ProjectWindow, cx: &mut Context<ProjectWindow>) -> impl IntoElement {
    let busy = w.pipeline.busy();
    let act = |m: Mode, label: &'static str, cx: &mut Context<ProjectWindow>| {
        enabled(
            button(label, Kind::Secondary, label, cx),
            !busy,
            cx.listener(move |this, _, _, cx| this.run_schema(m, cx)),
        )
        .tooltip(move |window, cx| Tooltip::new(about(m)).build(window, cx))
    };
    let check = act(Mode::Check, "Check schema", cx);
    let files = [
        act(Mode::Generate, "Collection files", cx),
        act(Mode::Prompt, "Prompt", cx),
        act(Mode::Spec, "Spec", cx),
    ];
    let last = w
        .pipeline
        .overview
        .is_some()
        .then(|| {
            w.pipeline
                .rows()
                .into_iter()
                .find(|r| r.stage == Stage::Schema)
        })
        .flatten();
    let state = last.map(|r| {
        let words = match (&r.state, &r.stale, &r.last_run) {
            (StageState::Never, ..) => "Never checked against the new site".to_string(),
            (_, Some(why), _) => why.clone(),
            (_, None, Some(at)) => format!("Checked {}", relative_time(at, chrono::Utc::now())),
            _ => String::new(),
        };
        let chip = match r.stale {
            Some(_) => Chip::new(ChipState::Stale).label("Out of date"),
            None => Chip::new(ChipState::from(&r.state)).label(r.label.clone()),
        };
        h_flex()
            .gap(space::S2)
            .items_center()
            .child(chip)
            .child(muted(words, cx))
    });
    let body: gpui::AnyElement = if let Some(e) = w.issues.error() {
        error(e, cx).into_any_element()
    } else if !w.issues.loaded() {
        table::loading("Reading the schema check\u{2026}", cx).into_any_element()
    } else {
        results(w, cx)
    };
    w.areas
        .destination
        .wrap("destination", v_flex())
        .size_full()
        .px(space::S6)
        .py(space::S4)
        .gap(space::S6)
        .child(
            v_flex()
                .gap(space::S2)
                .child(
                    h_flex()
                        .gap(space::S3)
                        .items_center()
                        .child(
                            div()
                                .flex_1()
                                .min_w_0()
                                .child(table::page_head("Destination", "", cx)),
                        )
                        .child(check),
                )
                .children(state),
        )
        .children(w.dest_note.clone().map(|n| div().child(n)))
        .child(
            v_flex()
                .gap(space::S2)
                .child(heading("How the mapping fits"))
                .child(body),
        )
        .child(
            v_flex()
                .gap(space::S2)
                .child(heading("Schema files"))
                .child(muted(
                    "Porter can write the schema out for whoever builds the new site. These stay in this project\u{2019}s folder.",
                    cx,
                ))
                .child(h_flex().pt(space::S1).gap(space::S2).children(files)),
        )
}

/// A row per collection with its counts; its messages open under it. Errors are always
/// shown: they block Apply.
fn results(w: &ProjectWindow, cx: &mut Context<ProjectWindow>) -> gpui::AnyElement {
    let t = tokens(cx);
    let g = groups(w.issues.all());
    if g.is_empty() {
        return muted("No open schema issues.", cx).into_any_element();
    }
    let mut cols = vec![("Collection", Col::Flex)];
    cols.extend(table::severity_cols());
    let total = |f: fn(&Group) -> usize| g.iter().map(f).sum::<usize>() as u64;
    let (errors, warnings) = (total(|g| g.errors), total(|g| g.warnings));
    let summary = if errors > 0 {
        format!(
            "{} to fix: the mapping sends content where the new site has no place for it.",
            count(errors, "error")
        )
    } else if warnings > 0 {
        format!(
            "Nothing here stops a load. {} to look over.",
            count(warnings, "warning")
        )
    } else {
        "Nothing here stops a load.".to_string()
    };
    let rows = g
        .into_iter()
        .enumerate()
        .map(|(gi, g)| {
            let open = w.dest_open.contains(&g.collection);
            let counts = [
                (Severity::Error, g.errors),
                (Severity::Warning, g.warnings),
                (Severity::Info, g.infos),
            ]
            .into_iter()
            .zip(table::severity_cols())
            .map(|((sev, n), (_, col))| {
                table::sized(div(), col)
                    .when(n > 0, |d| d.child(table::level_count(sev, n as u64, cx)))
            })
            .collect::<Vec<_>>();
            let name = if g.collection == UNTIED {
                "Whole config".to_string()
            } else {
                g.collection.clone()
            };
            let key = g.collection.clone();
            let shown: Vec<_> = g
                .messages
                .into_iter()
                .filter(|(sev, _)| open || *sev == Severity::Error)
                .map(|(sev, m)| table::reason(sev, m, cx))
                .collect();
            v_flex()
                .child(
                    table::clickable(table::row(("dest", gi), false, cx), cx)
                        .child(icon(
                            if open {
                                "chevron-down"
                            } else {
                                "chevron-right"
                            },
                            13.,
                            t.muted,
                        ))
                        .child(div().flex_1().min_w_0().truncate().child(name))
                        .children(counts)
                        .on_click(cx.listener(move |this, _, _, cx| {
                            if !this.dest_open.remove(&key) {
                                this.dest_open.insert(key.clone());
                            }
                            cx.notify();
                        })),
                )
                .children((!shown.is_empty()).then(|| {
                    v_flex()
                        .py(space::S1)
                        .pl(px(13.))
                        .border_b_1()
                        .border_color(t.border)
                        .children(shown)
                }))
        })
        .collect::<Vec<_>>();
    v_flex()
        .child(div().pb(space::S2).child(summary))
        .child(table::header(&cols, cx))
        .children(rows)
        .child(h_flex().pt(space::S2).child(
            button("dest-issues", Kind::Ghost, "Open these in Issues", cx).on_click(cx.listener(
                |this, _, window, cx| {
                    let link = Link {
                        stage: Some(Stage::Schema),
                        kind: Some(IssueKind::SchemaMismatch),
                        severity: None,
                    };
                    this.follow(link, window, cx)
                },
            )),
        ))
        .into_any_element()
}
