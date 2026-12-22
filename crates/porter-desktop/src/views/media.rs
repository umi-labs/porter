//! Media: a virtualised thumbnail grid (only the rows in view are built; thumbnails are
//! decoded off-thread and shown when ready) and the selected item's variants, usages and
//! issues. A file that is missing or will not decode shows why instead of a picture.

use gpui::{
    Context, InteractiveElement, IntoElement, ParentElement, StatefulInteractiveElement, Styled,
    Window, div, img, prelude::FluentBuilder, px, uniform_list,
};
use gpui_component::{h_flex, v_flex};

use super::content::issues_list;
use super::overview::error;
use crate::project_window::ProjectWindow;
use crate::theme::{radius, space, text, tokens};
use crate::thumbs::Thumb;
use crate::ui::focus::ring;
use crate::ui::path_label::PathLabel;
use crate::ui::table::{self, heading, muted, pair};
use crate::vm::media::usage_line;

/// Grid columns.
// ponytail: fixed; derive from the pane width if narrow windows clip.
pub const COLS: usize = 5;
const CELL: f32 = 136.0;
/// The width of the pane beside the grid.
const DETAIL: f32 = 340.0;

pub fn render(w: &ProjectWindow, cx: &mut Context<ProjectWindow>) -> impl IntoElement {
    let rows = w.media.grid_rows(COLS);
    let grid = uniform_list(
        "media-grid",
        rows,
        cx.processor(|this, range: std::ops::Range<usize>, window, cx| {
            if let Some(last) = range.end.checked_sub(1) {
                this.media_pump(last, COLS);
            }
            range
                .map(|r| grid_row(this, r, window, cx))
                .collect::<Vec<_>>()
        }),
    )
    .size_full();
    let grid = w.navs.media.wrap(
        grid,
        w.media.len(),
        COLS,
        |w| &mut w.navs.media,
        |w, i, _, cx| {
            if let Some(id) = w.media.grid_row(i, 1).first().map(|r| r.id) {
                w.media_select(id, cx)
            }
        },
        cx,
    );
    // Nothing to put in the grid: the pane says why.
    let state: Option<gpui::AnyElement> = if let Some(e) = w.media.error() {
        Some(error(e, cx).into_any_element())
    } else if w.media.loading() {
        Some(table::loading("Reading media\u{2026}", cx).into_any_element())
    } else if w.media.is_empty() {
        Some(
            table::empty(
                "No media yet",
                "Extract finds the files and normalise links them. Run both and they appear here.",
                cx,
            )
            .into_any_element(),
        )
    } else {
        None
    };
    h_flex()
        .size_full()
        .child(
            v_flex()
                .flex_1()
                .min_w_0()
                .h_full()
                .px(space::S6)
                .pt(space::S4)
                .gap(space::S3)
                .child(table::page_head("Media", w.media.summary(), cx))
                .child(div().flex_1().min_h_0().child(match state {
                    Some(s) => s,
                    None => grid.into_any_element(),
                })),
        )
        .child(
            v_flex()
                .id("media-detail")
                .w(px(DETAIL))
                .flex_none()
                .h_full()
                .overflow_y_scroll()
                .p(space::S4)
                .gap(space::S4)
                .border_l_1()
                .border_color(tokens(cx).border)
                .child(detail(w, cx)),
        )
}

fn grid_row(
    w: &mut ProjectWindow,
    r: usize,
    window: &Window,
    cx: &mut Context<ProjectWindow>,
) -> gpui::AnyElement {
    let items: Vec<_> = w.media.grid_row(r, COLS).to_vec();
    let selected = w.media.selected();
    let n = items.len();
    let cells: Vec<gpui::AnyElement> = items
        .into_iter()
        .enumerate()
        .map(|(c, row)| {
            let thumb = w.thumb(&row);
            let t = tokens(cx);
            let id = row.id;
            let i = r * COLS + c;
            let here = w.navs.media.on(i, w.media.len(), window);
            let picture = match thumb {
                Some(Thumb::Ready(image)) => img(image)
                    .max_w_full()
                    .max_h(px(CELL - 40.0))
                    .into_any_element(),
                Some(Thumb::Placeholder(why)) => div()
                    .p_1()
                    .text_size(text::MICRO)
                    .text_center()
                    .text_color(t.muted)
                    .child(why)
                    .into_any_element(),
                None => div()
                    .text_size(text::MICRO)
                    .text_color(t.muted)
                    .child("…")
                    .into_any_element(),
            };
            v_flex()
                .id(("media-cell", i))
                .flex_1()
                .min_w_0()
                .h(px(CELL))
                .p_1()
                .gap_1()
                .border_1()
                .rounded(radius::SM)
                .border_color(if selected == Some(id) {
                    t.accent
                } else {
                    t.border
                })
                .bg(if selected == Some(id) {
                    t.panel
                } else {
                    t.surface
                })
                .child(
                    div()
                        .h(px(CELL - 40.0))
                        .w_full()
                        .flex()
                        .items_center()
                        .justify_center()
                        .overflow_hidden()
                        .child(picture),
                )
                .child(
                    div()
                        .flex_none()
                        .px(px(2.))
                        .text_size(text::MICRO)
                        .child(PathLabel::new(("media-name", i), row.filename).plain()),
                )
                .when(here, |d| d.child(ring(t.accent, |_, _| true)))
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.navs.media.at = i;
                    this.media_select(id, cx)
                }))
                .into_any_element()
        })
        .collect();
    h_flex()
        .w_full()
        .h(px(CELL + 8.0))
        .gap(space::S2)
        .children(cells)
        // The last row keeps the grid's columns.
        .children((n..COLS).map(|_| div().flex_1()))
        .into_any_element()
}

fn detail(w: &ProjectWindow, cx: &mut Context<ProjectWindow>) -> gpui::AnyElement {
    let t = tokens(cx);
    let d = match w.media.detail() {
        None if w.media.selected().is_none() => {
            return table::empty(
                "No item selected",
                "Select one to see where it is used.",
                cx,
            )
            .into_any_element();
        }
        None => return table::loading("Reading the item\u{2026}", cx).into_any_element(),
        Some(Err(e)) => return error(e, cx).into_any_element(),
        Some(Ok(d)) => d,
    };
    let kv = |k: &'static str, v: String| pair(k, v, cx);
    // A width in pixels: with less, the text is wrapped to its narrowest, a letter a line.
    let mut out = v_flex()
        .w(px(DETAIL) - space::S4 * 2. - px(1.))
        .flex_none()
        .gap(space::S4);
    match &d.media {
        Ok(m) => {
            let size = match (m.width, m.height) {
                (Some(w), Some(h)) => format!("{w} × {h}"),
                _ => "Unknown".into(),
            };
            out = out
                .child(
                    div()
                        .min_w_0()
                        .text_size(text::HEADING)
                        .font_weight(gpui::FontWeight::SEMIBOLD)
                        .child(m.filename.clone()),
                )
                .child(
                    v_flex()
                        .gap_1()
                        .child(kv("Type", m.mime.clone()))
                        .child(kv("Size", size))
                        .child(kv("Alt", m.alt.clone().unwrap_or_else(|| "None".into())))
                        .child(kv("Hash", m.hash.clone()))
                        .child(kv(
                            "Source",
                            format!("{} {}", d.source.connector, d.source.source_id),
                        )),
                )
                .child(heading("Old URLs"))
                .child(if m.variants.is_empty() {
                    muted("No old URL.", cx).into_any_element()
                } else {
                    v_flex()
                        .gap_1()
                        .children(
                            m.variants
                                .iter()
                                .enumerate()
                                .map(|(i, v)| PathLabel::new(("media-variant", i), v.clone())),
                        )
                        .into_any_element()
                })
                .child(heading("Used by"))
                .child(if m.usages.is_empty() {
                    muted("Not used by any document.", cx).into_any_element()
                } else {
                    v_flex()
                        .gap_1()
                        .children(m.usages.iter().map(|u| {
                            let (line, bad) = usage_line(u, w.media.labels());
                            div()
                                .text_size(text::DENSE)
                                .when(bad, |d| d.text_color(t.err))
                                .child(line)
                        }))
                        .into_any_element()
                });
        }
        Err(e) => out = out.child(div().text_color(t.err).child(e.clone())),
    }
    if let Some(e) = &w.media.labels_error {
        out = out.child(error(&format!("Could not look up documents: {e}"), cx));
    }
    out = out
        .child(heading("Issues"))
        .child(issues_list(&d.issues, cx));
    out.into_any_element()
}
