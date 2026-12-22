//! URLs: the old-URL table (old URL, status, target, new URL, result), virtualised, with
//! the filters with their counts. Long URLs are cut in the middle, whole in the tooltip. The numbers are the
//! store's, and a chip's number filters to exactly those rows.

use gpui::prelude::*;
use gpui::{Context, IntoElement, ParentElement, Styled, div, uniform_list};
use gpui_component::{h_flex, v_flex};
use porter_engine::session::RouteFilter;

use crate::project_window::ProjectWindow;
use crate::theme::{space, tokens};
use crate::ui::buttons::{Kind, button};
use crate::ui::chip::Chip;
use crate::ui::focus::ring;
use crate::ui::path_label::PathLabel;
use crate::ui::table::{self, Col, sized, toggle};
use crate::vm::urls::Flag;
use crate::vm::words::{num, sentence};

use super::overview::error;

const FILTERS: [(RouteFilter, &str, Option<porter_model::Severity>); 4] = [
    (RouteFilter::All, "All", None),
    (
        RouteFilter::Unresolved,
        "Unresolved",
        Some(porter_model::Severity::Error),
    ),
    (
        RouteFilter::Chains,
        "Redirect chains",
        Some(porter_model::Severity::Warning),
    ),
    (RouteFilter::NotFound, "404 on the old site", None),
];

const COLS: [(&str, Col); 5] = [
    ("Old URL", Col::Flex),
    ("Status", Col::Fixed(52.)),
    ("Goes to", Col::Fixed(76.)),
    ("New URL", Col::Flex),
    ("Result", Col::Fixed(150.)),
];

pub fn render(w: &ProjectWindow, cx: &mut Context<ProjectWindow>) -> impl IntoElement {
    let current = w.urls.filter();
    let chips = h_flex()
        .gap(space::S2)
        .flex_wrap()
        .children(
            FILTERS
                .into_iter()
                .enumerate()
                .map(|(i, (f, label, level))| {
                    let n = w.urls.count(f);
                    // A chip with nothing behind it is not tinted.
                    let level = level.filter(|_| n.is_some_and(|n| n > 0));
                    toggle(
                        ("url-filter", i),
                        label,
                        // "…" until this filter has been read: never a guess.
                        Some(n.map_or("…".to_string(), num)),
                        f == current,
                        level,
                        cx,
                    )
                    .on_click(cx.listener(move |this, _, _, cx| this.urls_filter(f, cx)))
                }),
        );
    let note = table::muted(
        "What porter plans for each old URL. The live site has not been checked.",
        cx,
    );
    let body: gpui::AnyElement = if let Some(e) = w.urls.error() {
        error(e, cx).into_any_element()
    } else if let Some(text) = w.urls.loading_text() {
        table::loading(text, cx).into_any_element()
    } else if let Some(e) = w.urls.empty() {
        let mut b = table::empty(e.title, e.body, cx);
        if e.clear_filter {
            b = b.child(
                button("urls-clear", Kind::Secondary, "Clear filter", cx)
                    .on_click(cx.listener(|this, _, _, cx| this.urls_filter(RouteFilter::All, cx))),
            );
        }
        b.into_any_element()
    } else {
        let n = w.urls.len();
        let list = uniform_list(
            "urls-table",
            n,
            cx.processor(move |this, range: std::ops::Range<usize>, window, cx| {
                if let Some(last) = range.end.checked_sub(1) {
                    this.urls_pump(last);
                }
                range
                    .filter_map(|i| {
                        let r = this.urls.row(i)?;
                        let here = this.navs.urls.on(i, n, window);
                        let (state, word) = Flag::chip(r.flag);
                        Some(
                            table::row(("url-row", i), false, cx)
                                .when(here, |d| d.child(ring(tokens(cx).accent, |_, _| true)))
                                .child(sized(
                                    div().child(PathLabel::new(("url-old", i), r.old.clone())),
                                    Col::Flex,
                                ))
                                .child(table::cell(
                                    ("url-status", i),
                                    r.status.clone(),
                                    Col::Fixed(52.),
                                ))
                                .child(table::cell(
                                    ("url-target", i),
                                    sentence(r.target),
                                    Col::Fixed(76.),
                                ))
                                .child(
                                    sized(div(), Col::Flex)
                                        .child(PathLabel::new(("url-new", i), r.new_url.clone())),
                                )
                                .child(sized(div().flex(), Col::Fixed(150.)).child(
                                    // Only what needs a look gets a chip.
                                    match r.flag {
                                        Some(_) => Chip::new(state).label(word).into_any_element(),
                                        None => div().into_any_element(),
                                    },
                                )),
                        )
                    })
                    .collect::<Vec<_>>()
            }),
        )
        // Its parent is a plain block, where flex_1 gives the list no height and no rows.
        .size_full();
        w.navs
            .urls
            .wrap(list, n, 1, |w| &mut w.navs.urls, |_, _, _, _| {}, cx)
            .into_any_element()
    };
    v_flex()
        .size_full()
        .px(space::S6)
        .pt(space::S4)
        .gap(space::S3)
        .child(table::page_head("URLs", w.urls.summary(), cx))
        .child(chips)
        .child(note)
        .child(
            v_flex()
                .flex_1()
                .min_h_0()
                .child(table::header(&COLS, cx))
                .child(div().flex_1().min_h_0().child(body)),
        )
}
