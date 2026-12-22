//! Issues: the kinds and stages on the left with their counts, the matching rows on the
//! right, errors first, and a bar to resolve what is ticked. Every count is the number of
//! rows it filters to.

use gpui::prelude::*;
use gpui::{Context, FontWeight, IntoElement, ParentElement, Styled, div, px, uniform_list};
use gpui_component::checkbox::Checkbox;
use gpui_component::input::Input;
use gpui_component::tooltip::Tooltip;
use gpui_component::{Sizable, h_flex, v_flex};
use porter_model::{Resolution, Severity};

use super::overview::error;
use crate::project_window::ProjectWindow;
use crate::theme::{radius, space, tabular, text, tokens};
use crate::ui::buttons::{Kind, button};
use crate::ui::focus::ring;
use crate::ui::icons::icon;
use crate::ui::table::{self, Col, muted, toggle};
use crate::vm::issues::{Choice, Status, kind_label};
use crate::vm::words::{count, kind_help, num, plain, stage as stage_name};

const CHOICES: [(Choice, &str); 3] = [
    (Choice::HandledManually, "Handled by hand"),
    (Choice::WontFix, "Won't fix"),
    (Choice::Reopen, "Reopen"),
];

fn resolution_text(r: &Resolution) -> String {
    match r {
        Resolution::Open => "Open".into(),
        Resolution::FixedByRerun => "Fixed by a rerun".into(),
        Resolution::HandledManually { note } => format!("By hand: {note}"),
        Resolution::WontFix => "Won't fix".into(),
    }
}

pub fn render(w: &ProjectWindow, cx: &mut Context<ProjectWindow>) -> impl IntoElement {
    let t = tokens(cx);
    let s = &w.issues;
    let severity = [
        (Severity::Error, "Errors"),
        (Severity::Warning, "Warnings"),
        (Severity::Info, "Info"),
    ]
    .into_iter()
    .map(|(v, label)| {
        let n = s.severity_count(v) as u64;
        let on = s.severity == Some(v);
        toggle(label, label, Some(num(n)), on, Some(v), cx).on_click(cx.listener(
            move |this, _, _, cx| {
                this.issues_filters(|i| i.severity = if on { None } else { Some(v) }, cx)
            },
        ))
    })
    .collect::<Vec<_>>();
    let status = [
        (Status::Open, "Open"),
        (Status::Closed, "Resolved"),
        (Status::All, "All"),
    ]
    .into_iter()
    .map(|(v, label)| {
        toggle(label, label, None, s.status == v, None, cx)
            .on_click(cx.listener(move |this, _, _, cx| this.issues_filters(|i| i.status = v, cx)))
    })
    .collect::<Vec<_>>();
    let head = h_flex()
        .w_full()
        .flex_none()
        .gap(space::S2)
        .items_center()
        .children(severity)
        .child(div().w(space::S2))
        .children(status)
        // Not an auto margin: GPUI drops the row's gaps when it has one.
        .child(div().flex_1())
        .child(
            div()
                .w(px(if w.narrow { 180. } else { 240. }))
                .flex_none()
                .child(
                    Input::new(&w.issues_filter)
                        .cleanable(true)
                        .prefix(icon("search", 13., t.faint)),
                ),
        );

    let by_stage = s.stage.is_some() || s.kind.is_some();
    let mut rail = w
        .areas
        .kinds
        .wrap("issue-kinds", v_flex())
        .w(px(232.))
        .flex_none()
        .h_full()
        .gap(px(1.))
        .pr(space::S4)
        .child(
            table::list_row("kind-all", "All kinds", !by_stage, cx).on_click(cx.listener(
                |this, _, _, cx| {
                    this.issues_filters(
                        |i| {
                            i.kind = None;
                            i.stage = None;
                        },
                        cx,
                    )
                },
            )),
        );
    for k in s.kinds() {
        let n = s.kind_count(k) as u64;
        let on = s.kind == Some(k);
        // A kind with nothing in it is left out, unless it is the one being filtered to.
        if n > 0 || on {
            rail = rail.child(
                table::list_row(("kind", k as usize), kind_label(k), on, cx)
                    .child(tabular(div()).flex_none().text_color(t.muted).child(num(n)))
                    .tooltip(move |window, cx| Tooltip::new(kind_help(k)).build(window, cx))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.issues_filters(|i| i.kind = if on { None } else { Some(k) }, cx)
                    })),
            );
        }
    }
    rail = rail.child(
        div()
            .pt(space::S4)
            .pb(space::S1)
            .px(space::S2)
            .text_size(text::MICRO)
            .font_weight(FontWeight::MEDIUM)
            .text_color(t.muted)
            .child("Found by"),
    );
    for st in porter_engine::session::STAGES {
        let n = s.stage_count(st) as u64;
        let on = s.stage == Some(st);
        if n > 0 || on {
            rail = rail.child(
                table::list_row(("stage", st as usize), stage_name(st), on, cx)
                    .child(tabular(div()).flex_none().text_color(t.muted).child(num(n)))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.issues_filters(|i| i.stage = if on { None } else { Some(st) }, cx)
                    })),
            );
        }
    }

    let n = s.visible().len();
    // Columns that would say the same thing on every row are left out.
    let one_kind = s.kind.is_some();
    let all_open = s.status == Status::Open;
    let body: gpui::AnyElement = if let Some(e) = s.error() {
        error(e, cx).into_any_element()
    } else if !s.loaded() {
        table::loading("Reading issues\u{2026}", cx).into_any_element()
    } else if let Some((title, why)) = s.empty() {
        table::empty(title, why, cx).into_any_element()
    } else {
        // ponytail: filters the whole list per paint; cache the visible ids if a project
        // holds 100k+ issues.
        let list = uniform_list(
            "issues-table",
            n,
            cx.processor(move |this, range: std::ops::Range<usize>, window, cx| {
                let t = tokens(cx);
                let visible = this.issues.visible();
                range
                    .filter_map(|i| {
                        let it = *visible.get(i)?;
                        let (id, item) = (it.id, it.item);
                        let picked = this.issues.is_selected(id);
                        let here = this.navs.issues.on(i, n, window);
                        Some(
                            table::row(("issue-row", i), picked, cx)
                                .when(here, |d| d.child(ring(t.accent, |_, _| true)))
                                .child(
                                    div().w(px(20.)).flex_none().child(
                                        // Space on the row ticks it.
                                        Checkbox::new(("pick", i))
                                            .tab_stop(false)
                                            .checked(picked)
                                            .on_click(cx.listener(move |this, _, _, cx| {
                                                this.navs.issues.at = i;
                                                this.issues_filters(|s| s.toggle(id), cx)
                                            })),
                                    ),
                                )
                                .child(
                                    div()
                                        .w(px(16.))
                                        .flex_none()
                                        .child(table::mark(it.severity, cx)),
                                )
                                .when(!one_kind, |d| {
                                    d.child(table::cell(
                                        ("issue-kind", i),
                                        kind_label(it.kind),
                                        Col::Fixed(130.),
                                    ))
                                })
                                .child(table::cell(("issue-msg", i), plain(&it.message), Col::Flex))
                                .when(!all_open, |d| {
                                    d.child(
                                        table::cell(
                                            ("issue-res", i),
                                            resolution_text(&it.resolution),
                                            Col::Fixed(140.),
                                        )
                                        .text_color(t.muted),
                                    )
                                })
                                .child(div().w(px(64.)).flex_none().children(item.map(|item| {
                                    div()
                                        .id(("jump", i))
                                        .cursor_pointer()
                                        .text_color(t.muted)
                                        .hover(|d| d.text_color(t.accent).underline())
                                        .child("Go to item")
                                        .on_click(cx.listener(move |this, _, _, cx| {
                                            this.issues_jump(item, cx)
                                        }))
                                }))),
                        )
                    })
                    .collect::<Vec<_>>()
            }),
        )
        // Its parent is a plain block, where flex_1 gives the list no height and no rows.
        .size_full();
        // Space ticks the row, Enter goes to its item.
        w.navs
            .issues
            .wrap(
                list,
                n,
                1,
                |w| &mut w.navs.issues,
                |w, i, key, cx| {
                    let Some((id, item)) = w.issues.visible().get(i).map(|it| (it.id, it.item))
                    else {
                        return;
                    };
                    match (key, item) {
                        ("space", _) => w.issues_filters(|s| s.toggle(id), cx),
                        ("enter", Some(item)) => w.issues_jump(item, cx),
                        _ => {}
                    }
                },
                cx,
            )
            .into_any_element()
    };
    let mut cols = vec![("", Col::Fixed(16.))];
    if !one_kind {
        cols.push(("Kind", Col::Fixed(130.)));
    }
    cols.push(("What is wrong", Col::Flex));
    if !all_open {
        cols.push(("Status", Col::Fixed(140.)));
    }
    cols.push(("", Col::Fixed(64.)));
    let list_head = h_flex()
        .w_full()
        .flex_none()
        .items_center()
        .border_b_1()
        .border_color(t.border)
        .child(
            div().pl(space::S2).w(px(28.)).flex_none().child(
                Checkbox::new("select-all")
                    .checked(s.all_selected())
                    .on_click(
                        cx.listener(|this, _, _, cx| this.issues_filters(|i| i.toggle_all(), cx)),
                    ),
            ),
        )
        .child(
            table::header(&cols, cx)
                .w_auto()
                .flex_1()
                .min_w_0()
                .border_color(gpui::transparent_black()),
        );
    v_flex()
        .size_full()
        .px(space::S6)
        .pt(space::S4)
        .gap(space::S3)
        .child(table::page_head("Issues", s.summary(), cx))
        .child(head)
        .child(
            h_flex().flex_1().min_h_0().items_start().child(rail).child(
                v_flex()
                    .flex_1()
                    .min_w_0()
                    .h_full()
                    // What the kind means, before the engine's own words.
                    .children(s.kind.map(|k| {
                        div()
                            .flex_none()
                            .px(space::S2)
                            .pb(space::S2)
                            .child(kind_help(k))
                    }))
                    .child(list_head)
                    .child(div().flex_1().min_h_0().child(body)),
            ),
        )
        .children(s.note.clone().map(|n| muted(n, cx).pb(space::S3)))
        .children((s.selected_count() > 0).then(|| resolve_bar(w, cx)))
}

/// What to do with the ticked issues: only there while some are ticked.
fn resolve_bar(w: &ProjectWindow, cx: &mut Context<ProjectWindow>) -> impl IntoElement {
    let t = tokens(cx);
    let n = w.issues.selected_count() as u64;
    let choices = CHOICES
        .into_iter()
        .map(|(c, label)| {
            toggle(label, label, None, w.resolve_choice == c, None, cx).on_click(cx.listener(
                move |this, _, _, cx| {
                    this.resolve_choice = c;
                    cx.notify();
                },
            ))
        })
        .collect::<Vec<_>>();
    h_flex()
        .flex_none()
        .w_full()
        .mb(space::S3)
        .p(space::S2)
        .pl(space::S3)
        .gap(space::S2)
        .items_center()
        .rounded(radius::MD)
        .border_1()
        .border_color(t.border_strong)
        .bg(t.surface)
        .child(
            div()
                .flex_none()
                .pr(space::S2)
                .font_weight(FontWeight::MEDIUM)
                .child(format!("{} selected", num(n))),
        )
        .children(choices)
        .child(
            div()
                .flex_1()
                .min_w_0()
                .when(w.resolve_choice == Choice::HandledManually, |d| {
                    d.child(Input::new(&w.resolve_note).small())
                }),
        )
        .child(button("resolve-clear", Kind::Ghost, "Clear", cx).on_click(
            cx.listener(|this, _, _, cx| this.issues_filters(|i| i.clear_selection(), cx)),
        ))
        .child(
            button(
                "resolve",
                Kind::Primary,
                format!("Mark {}", count(n, "issue")),
                cx,
            )
            .on_click(cx.listener(|this, _, _, cx| this.issues_resolve(cx))),
        )
}
