//! Overview: where the project stands and the next step, the pipeline as one connected
//! line with the picked stage's detail under it, the open issues by kind, and what each
//! connector found.

use gpui::prelude::*;
use gpui::{Context, FontWeight, InteractiveElement, IntoElement, ParentElement, Styled, div, px};
use gpui_component::tooltip::Tooltip;
use gpui_component::{h_flex, v_flex};
use porter_engine::session::{RunPlan, StageState};
use porter_model::{Severity, Stage};

use crate::project_window::{ProjectWindow, dry};
use crate::theme::{radius, space, text, tokens};
use crate::ui::buttons::{Kind, button, enabled};
use crate::ui::chip::{Chip, ChipState, Look, STALE_OPACITY, Tone, glyph, stage_look};
use crate::ui::focus::tabbable;
use crate::ui::icons::icon;
use crate::ui::table::{self, Col, heading, muted};
use crate::vm::nav::{Link, kind_from_name};
use crate::vm::pipeline::{CardAction, StageRow, relative_time};
use crate::vm::verdict::{Level, Next, Verdict};
use crate::vm::words;

pub fn render(w: &ProjectWindow, cx: &mut Context<ProjectWindow>) -> gpui::AnyElement {
    if let Some(e) = &w.pipeline.overview_error {
        return div()
            .p(space::S6)
            .child(table::failure(e, cx))
            .into_any_element();
    }
    // Until the stored state is read there is no verdict and no stage: never "Not run".
    let Some(v) = w.verdict() else {
        return div()
            .p(space::S6)
            .child(table::loading("Reading the project\u{2026}", cx))
            .into_any_element();
    };
    w.areas
        .overview
        .wrap("overview", v_flex())
        .size_full()
        .p(space::S6)
        .gap(space::S8)
        .child(banner(&v, cx))
        .child(pipeline(w, &v, cx))
        .child(
            h_flex()
                .w_full()
                .items_start()
                .gap(space::S8)
                .child(
                    v_flex()
                        .flex_1()
                        .min_w_0()
                        .gap(space::S2)
                        .child(heading("Open issues"))
                        .child(issues(w, cx)),
                )
                .child(
                    v_flex()
                        .flex_1()
                        .min_w_0()
                        .gap(space::S2)
                        .child(heading("Found on the old site"))
                        .child(coverage(w, cx)),
                ),
        )
        .into_any_element()
}

/// The glyph for a verdict, from the same set the stages use.
pub fn level_chip(l: Level) -> ChipState {
    match l {
        Level::Todo => ChipState::NotRun,
        Level::Running => ChipState::Running,
        Level::Blocked => ChipState::Errors,
        Level::Ready => ChipState::DryRun,
        Level::Done => ChipState::Clean,
    }
}

/// The next step as a button. Apply is never the filled one.
pub fn next_button(
    id: &'static str,
    n: Next,
    cx: &mut Context<ProjectWindow>,
) -> impl IntoElement + use<> {
    let kind = match n {
        Next::Apply | Next::ResumeApply => Kind::ApplyGhost,
        Next::Cancel => Kind::Secondary,
        _ => Kind::Primary,
    };
    button(id, kind, n.label(), cx)
        .on_click(cx.listener(move |this, _, window, cx| this.next_step(n, window, cx)))
}

fn banner(v: &Verdict, cx: &mut Context<ProjectWindow>) -> impl IntoElement {
    let t = tokens(cx);
    let reasons = v.reasons.iter().enumerate().map(|(i, (why, link))| {
        let line = div()
            .id(("why", i))
            .text_size(text::BODY)
            .line_height(px(20.))
            .text_color(t.muted)
            .child(why.clone());
        match *link {
            Some(l) => line
                .text_color(t.text)
                .underline()
                .cursor_pointer()
                .hover(|d| d.text_color(t.accent))
                .map(|d| tabbable(d, cx))
                .on_click(cx.listener(move |this, _, window, cx| this.go(l, window, cx))),
            None => line,
        }
    });
    let reasons: Vec<_> = reasons.collect();
    h_flex()
        .w_full()
        .flex_none()
        .items_start()
        .gap(space::S6)
        .child(
            v_flex()
                .flex_1()
                .min_w_0()
                .gap(space::S1)
                .child(
                    h_flex()
                        .gap(px(10.))
                        .items_center()
                        .child(glyph(stage_look(level_chip(v.level)), 20., &t))
                        .child(
                            div()
                                .min_w_0()
                                .text_size(px(24.))
                                .line_height(px(32.))
                                .font_weight(FontWeight::SEMIBOLD)
                                .child(v.title.clone()),
                        ),
                )
                .child(v_flex().pl(px(30.)).items_start().children(reasons)),
        )
        .children(v.next.map(|n| next_button("next", n, cx)))
}

/// Which stage the detail shows: the picked one, else the running or next one, else the
/// last with a result.
fn shown(w: &ProjectWindow, v: &Verdict, rows: &[StageRow]) -> usize {
    let at = |s: Stage| rows.iter().position(|r| r.stage == s);
    w.stage_pick
        .and_then(at)
        .or_else(|| rows.iter().position(|r| r.state == StageState::Running))
        .or(match v.next {
            Some(Next::Run(s)) => at(s),
            Some(Next::Apply | Next::ResumeApply) => at(Stage::Load),
            _ => None,
        })
        .or_else(|| rows.iter().rposition(|r| r.summary.is_some()))
        .unwrap_or(0)
}

fn pipeline(w: &ProjectWindow, v: &Verdict, cx: &mut Context<ProjectWindow>) -> impl IntoElement {
    let t = tokens(cx);
    let rows = w.pipeline.rows();
    let on = shown(w, v, &rows);
    let last = rows.len() - 1;
    let steps: Vec<_> = rows
        .iter()
        .enumerate()
        .map(|(i, r)| {
            let stage = r.stage;
            let look = stage_look(ChipState::from(&r.state));
            let line = |show: bool| {
                div()
                    .flex_1()
                    .h(px(1.))
                    .when(show, |d| d.bg(t.border_strong))
            };
            v_flex()
                .id(("step", i))
                .flex_1()
                .min_w_0()
                .items_center()
                .gap(px(2.))
                .py(space::S3)
                .cursor_pointer()
                .rounded(radius::MD)
                .when(i == on, |d| d.bg(t.panel))
                .when(i != on, |d| d.hover(|d| d.bg(t.hover)))
                .child(
                    h_flex()
                        .w_full()
                        .items_center()
                        .gap(px(6.))
                        .child(line(i > 0))
                        .child(
                            div()
                                .when(r.stale.is_some(), |d| d.opacity(STALE_OPACITY))
                                .child(glyph(look, 18., &t)),
                        )
                        .child(line(i < last)),
                )
                .child(
                    div()
                        .pt(px(4.))
                        .text_size(text::BODY)
                        .font_weight(FontWeight::MEDIUM)
                        .child(words::stage(stage)),
                )
                .child(
                    div()
                        .max_w_full()
                        .px(space::S1)
                        .truncate()
                        .text_size(text::MICRO)
                        .text_color(t.muted)
                        .child(short_state(r)),
                )
                .map(|d| tabbable(d, cx))
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.stage_pick = Some(stage);
                    cx.notify();
                }))
        })
        .collect();
    v_flex()
        .w_full()
        .flex_none()
        .gap(space::S2)
        .child(
            h_flex()
                .gap(space::S3)
                .items_baseline()
                .child(heading("Pipeline"))
                .child(muted(
                    format!("{} of {} up to date", v.done, rows.len()),
                    cx,
                )),
        )
        .child(
            v_flex()
                .w_full()
                .border_1()
                .border_color(t.border)
                .rounded(radius::MD)
                .overflow_hidden()
                .child(h_flex().w_full().p(px(4.)).children(steps))
                .child(detail(w, &rows[on], v.next, cx)),
        )
}

/// A step's state in a word or two; the detail has the rest.
fn short_state(r: &StageRow) -> String {
    if r.stale.is_some() {
        return "Out of date".into();
    }
    match r.state {
        StageState::DryRun => "Dry run only".into(),
        _ => r.label.clone(),
    }
}

fn detail(
    w: &ProjectWindow,
    r: &StageRow,
    next: Option<Next>,
    cx: &mut Context<ProjectWindow>,
) -> impl IntoElement {
    let t = tokens(cx);
    let stage = r.stage;
    let busy = w.pipeline.busy();
    // The open issues of this stage, from the issues themselves, so each count opens
    // exactly as many rows as it shows.
    let links = [(Severity::Error, "error"), (Severity::Warning, "warning")]
        .into_iter()
        .enumerate()
        .filter_map(|(k, (sev, word))| {
            let n = w.issues.open_count(stage, sev).filter(|n| *n > 0)? as u64;
            Some(
                table::toggle(
                    ("stage-sev", k),
                    words::count(n, word),
                    None,
                    false,
                    Some(sev),
                    cx,
                )
                .on_click(cx.listener(move |this, _, window, cx| {
                    this.follow(Link::stage_severity(stage, sev), window, cx)
                })),
            )
        })
        .collect::<Vec<_>>();
    // The counts are said once, by the links under it. A result that no longer holds loses
    // its colour, not its contrast.
    let word = match r.state {
        StageState::Warnings if !links.is_empty() => "Done, with warnings".to_string(),
        StageState::Errors if !links.is_empty() => "Done, with errors".to_string(),
        _ => r.label.clone(),
    };
    let look = stage_look(ChipState::from(&r.state));
    let chip = Chip::from_look(if r.stale.is_some() {
        Look {
            tone: Tone::Stale,
            ..look
        }
    } else {
        look
    })
    .label(word);
    // The button at the top of the page already runs this stage, and says why.
    let said = next == Some(Next::Run(stage));
    let (label, plan_ok): (&str, bool) = match r.action() {
        CardAction::Cancel => ("Cancel", !w.pipeline.cancelling),
        CardAction::ResumeViaApply => ("Resume\u{2026}", !busy),
        CardAction::Resume => ("Resume", !busy),
        CardAction::Run if stage == Stage::Load => ("Dry run", !busy),
        CardAction::Run if r.summary.is_some() => ("Run again", !busy),
        CardAction::Run => ("Run", !busy),
    };
    let action = r.action();
    let act = enabled(
        button("stage-act", Kind::Secondary, label, cx),
        plan_ok,
        cx.listener(move |this, _, _, cx| match action {
            CardAction::Cancel => this.cancel(cx),
            CardAction::ResumeViaApply => this.open_apply(cx),
            CardAction::Resume | CardAction::Run => this.start(RunPlan::Stage(stage, dry()), cx),
        }),
    );
    let when = r.last_run.clone().map(|iso| {
        let shown = relative_time(&iso, chrono::Utc::now());
        muted(shown, cx).id("last-run").tooltip(move |window, cx| {
            Tooltip::new(words::when(&iso, chrono::Utc::now())).build(window, cx)
        })
    });
    let result = v_flex()
        .gap(space::S1)
        .items_start()
        .child(
            h_flex()
                .gap(space::S2)
                .items_center()
                .child(chip)
                .children(when),
        )
        .children(
            r.counts()
                // The chip has said it when all it did was find problems.
                .filter(|_| r.summary.as_ref().is_some_and(|s| s.done + s.failed > 0))
                .map(|c| div().text_size(text::DENSE).child(c)),
        )
        .children((!r.status.is_empty()).then(|| muted(r.status.clone(), cx)));
    h_flex()
        .w_full()
        .items_start()
        .gap(space::S6)
        .p(space::S4)
        .border_t_1()
        .border_color(t.border)
        .child(
            v_flex()
                .flex_1()
                .min_w_0()
                .gap(space::S2)
                .items_start()
                .child(div().text_size(text::BODY).child(words::stage_does(stage)))
                .child(result)
                .children(r.stale.clone().filter(|_| !said).map(|why| {
                    h_flex()
                        .gap(px(6.))
                        .items_center()
                        .text_size(text::DENSE)
                        .child(icon("refresh-cw", 12., t.muted))
                        .child(format!("Out of date. {why}"))
                }))
                .children((!links.is_empty()).then(|| h_flex().gap(space::S2).children(links))),
        )
        .children((!said).then_some(act))
}

/// Types named per connector before "and N more".
const TOP_TYPES: usize = 6;

fn coverage(w: &ProjectWindow, cx: &mut Context<ProjectWindow>) -> gpui::AnyElement {
    let c = match &w.coverage {
        None => return muted("Loading\u{2026}", cx).into_any_element(),
        Some(Err(e)) => return error(e, cx).into_any_element(),
        Some(Ok(None)) => {
            return muted("Nothing yet. Analyse fills this in.", cx).into_any_element();
        }
        Some(Ok(Some(c))) => c,
    };
    let t = tokens(cx);
    let mut about = vec![];
    if let Some(p) = &c.platform {
        about.push(format!("Built on {}", words::brand(p)));
    }
    if !c.builders.is_empty() {
        about.push(format!("with {}", c.builders.join(", ")));
    }
    let rows = c.connectors.iter().map(|k| {
        // The largest first; a long tail of small types is in the tooltip.
        let mut by_size: Vec<_> = k.contributed.iter().collect();
        by_size.sort_by_key(|(_, n)| std::cmp::Reverse(*n));
        let more = by_size.len().saturating_sub(TOP_TYPES);
        let all = by_size
            .iter()
            .map(|(what, n)| words::of_type(**n, what))
            .collect::<Vec<_>>()
            .join(", ");
        let mut found = by_size
            .iter()
            .take(TOP_TYPES)
            .map(|(what, n)| words::of_type(**n, what))
            .collect::<Vec<_>>()
            .join(", ");
        if more > 0 {
            found += &format!(", and {more} more types");
        }
        v_flex()
            .id(gpui::SharedString::from(k.name.clone()))
            .when(more > 0, |d| {
                d.tooltip(move |window, cx| Tooltip::new(all.clone()).build(window, cx))
            })
            .py(px(6.))
            .px(space::S2)
            .gap(px(2.))
            .border_b_1()
            .border_color(t.border)
            .text_size(text::DENSE)
            .line_height(px(16.))
            .child(
                h_flex()
                    .items_start()
                    .gap(space::S2)
                    .child(div().w(px(110.)).flex_none().child(k.name.clone()))
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .text_color(if found.is_empty() { t.muted } else { t.text })
                            .child(if found.is_empty() {
                                "Nothing".to_string()
                            } else {
                                found
                            }),
                    ),
            )
            .children((!k.gaps.is_empty()).then(|| {
                div()
                    .pl(px(118.))
                    .text_color(t.muted)
                    .child(format!("Could not read: {}", k.gaps.join(", ")))
            }))
    });
    v_flex()
        .child(table::header(
            &[("Connector", Col::Fixed(110.)), ("Found", Col::Flex)],
            cx,
        ))
        .children(rows)
        .children((!about.is_empty()).then(|| {
            div()
                .pt(space::S2)
                .px(space::S2)
                .child(muted(about.join(", "), cx))
        }))
        .children((!c.plugins.is_empty()).then(|| {
            let all = c.plugins.join(", ");
            let more = c.plugins.len().saturating_sub(TOP_TYPES);
            let mut some = c.plugins[..c.plugins.len() - more].join(", ");
            if more > 0 {
                some += &format!(", and {more} more");
            }
            let line = format!("{}: {some}", words::count(c.plugins.len() as u64, "plugin"));
            div()
                .id("plugins")
                .px(space::S2)
                .child(muted(line, cx))
                .when(more > 0, |d| {
                    d.tooltip(move |window, cx| Tooltip::new(all.clone()).build(window, cx))
                })
        }))
        .into_any_element()
}

fn issues(w: &ProjectWindow, cx: &mut Context<ProjectWindow>) -> gpui::AnyElement {
    let kinds = match &w.kinds {
        None => return muted("Loading\u{2026}", cx).into_any_element(),
        Some(Err(e)) => return error(e, cx).into_any_element(),
        Some(Ok(k)) if k.is_empty() => {
            return muted("No open issues.", cx).into_any_element();
        }
        Some(Ok(k)) => k,
    };
    let t = tokens(cx);
    let mut cols = vec![("Kind", Col::Flex)];
    cols.extend(table::severity_cols());
    let row = |i: usize,
               name: String,
               link: Option<Link>,
               ns: [u64; 3],
               cx: &mut Context<ProjectWindow>| {
        let base = link.unwrap_or(Link {
            stage: None,
            kind: None,
            severity: None,
        });
        // A number opens the rows it counts; the name opens every severity of the kind.
        let cells = [Severity::Error, Severity::Warning, Severity::Info]
            .into_iter()
            .zip(ns)
            .zip(table::severity_cols())
            .enumerate()
            .map(|(k, ((sev, n), (_, col)))| {
                table::sized(div().id(("kind-n", i * 3 + k)), col).when(n > 0, |d| {
                    tabbable(d, cx)
                        .child(table::level_count(sev, n, cx))
                        .hover(|d| d.underline())
                        .on_click(cx.listener(move |this, _, window, cx| {
                            cx.stop_propagation();
                            let l = Link {
                                severity: Some(sev),
                                ..base
                            };
                            this.follow(l, window, cx)
                        }))
                })
            })
            .collect::<Vec<_>>();
        table::clickable(table::row(("kind", i), false, cx), cx)
            .child(div().flex_1().min_w_0().truncate().child(name))
            .children(cells)
            .on_click(cx.listener(move |this, _, window, cx| this.follow(base, window, cx)))
    };
    let mut total = [0; 3];
    let mut rows = vec![];
    for (i, k) in kinds.iter().enumerate() {
        let ns = [k.errors, k.warnings, k.infos];
        for (sum, n) in total.iter_mut().zip(ns) {
            *sum += n;
        }
        let link = kind_from_name(&k.kind).map(Link::kind);
        rows.push(row(i, words::sentence(&k.kind), link, ns, cx));
    }
    if kinds.len() > 1 {
        rows.push(
            row(kinds.len(), "All".into(), None, total, cx)
                .border_color(gpui::transparent_black())
                .font_weight(FontWeight::SEMIBOLD),
        );
    }
    v_flex()
        .child(table::header(&cols, cx).border_color(t.border))
        .children(rows)
        .into_any_element()
}

/// An engine error, whole and verbatim.
pub fn error(e: &str, cx: &Context<ProjectWindow>) -> gpui::Div {
    table::failure(e, cx)
}
