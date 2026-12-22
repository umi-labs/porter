//! What the sections are built from: headings, 28px table and list rows, cells with a
//! tooltip, filters that carry their count, severity marks, and the empty, loading and
//! error states.
//!
//! Pure choices (which colour a level gets) live in small functions with tests; the
//! GPUI elements only paint them.

use gpui::prelude::*;
use gpui::{App, Div, ElementId, FontWeight, Hsla, SharedString, Stateful, Styled, div, px};
use gpui_component::tooltip::Tooltip;
use gpui_component::{ActiveTheme, h_flex, v_flex};
use porter_model::Severity;

use crate::theme::{ROW_TABLE, Tokens, radius, space, text, tokens};
use crate::ui::chip::{ChipState, Look, glyph, stage_look};
use crate::ui::focus::tabbable;
use crate::ui::path_label::{cut_end, fitted};
use crate::vm::words::{num, plain};

/// How a column takes its width: the rest of the row, or a fixed number of pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Col {
    Flex,
    Fixed(f32),
}

pub fn sized<T: Styled>(d: T, c: Col) -> T {
    match c {
        Col::Flex => d.flex_1().min_w_0(),
        Col::Fixed(w) => d.w(px(w)).flex_none(),
    }
}

/// The colour of a level's marks and counts.
pub fn level_color(t: &Tokens, level: Option<Severity>) -> Hsla {
    match level {
        Some(Severity::Error) => t.err,
        Some(Severity::Warning) => t.warn,
        Some(Severity::Info) | None => t.muted,
    }
}

pub fn header(cols: &[(&'static str, Col)], cx: &App) -> Div {
    let t = tokens(cx);
    h_flex()
        .w_full()
        .flex_none()
        .h(ROW_TABLE)
        .items_center()
        .gap(space::S2)
        .px(space::S2)
        .text_size(text::MICRO)
        .font_weight(FontWeight::MEDIUM)
        .text_color(t.muted)
        .border_b_1()
        .border_color(t.border)
        .children(
            cols.iter()
                .map(|(label, c)| sized(div().truncate(), *c).child(*label)),
        )
}

/// One 28px table row. A problem shows as a mark in the row, never as a tinted
/// background: a screen of tinted rows says nothing. The selected row is grey.
pub fn row(id: impl Into<ElementId>, selected: bool, cx: &App) -> Stateful<Div> {
    let t = tokens(cx);
    h_flex()
        .id(id)
        .w_full()
        .flex_none()
        .h(ROW_TABLE)
        .items_center()
        .gap(space::S2)
        .px(space::S2)
        .border_b_1()
        .border_color(t.border)
        .when(selected, |d| d.bg(t.panel))
        .text_size(text::DENSE)
        .text_color(t.text)
        .whitespace_nowrap()
        .overflow_hidden()
}

/// A row that does something when clicked, or when Enter is pressed on it.
pub fn clickable(row: Stateful<Div>, cx: &App) -> Stateful<Div> {
    let hover = tokens(cx).hover;
    tabbable(row, cx)
        .cursor_pointer()
        .hover(move |d| d.bg(hover))
}

/// Text that is cut at the end when it does not fit; the whole text is the tooltip.
pub fn cell(id: impl Into<ElementId>, s: impl Into<SharedString>, col: Col) -> Stateful<Div> {
    let s: SharedString = s.into();
    let tip = s.clone();
    sized(div().id(id), col)
        .when(!tip.is_empty(), move |d| {
            d.tooltip(move |window, cx| Tooltip::new(tip.clone()).build(window, cx))
        })
        .child(fitted(s, cut_end))
}

/// The mark of a level: a disc for an error, a square for a warning, a ring for info.
/// Never colour alone.
pub fn mark(level: Severity, cx: &App) -> Div {
    let look = match level {
        Severity::Error => stage_look(ChipState::Errors),
        Severity::Warning => stage_look(ChipState::Warnings),
        Severity::Info => Look {
            glyph: "mark-info",
            ..stage_look(ChipState::NotRun)
        },
    };
    glyph(look, 14., &tokens(cx))
}

/// What is wrong, in a line that wraps, behind its mark.
pub fn reason(level: Severity, msg: impl Into<SharedString>, cx: &App) -> Div {
    let t = tokens(cx);
    h_flex()
        .w_full()
        .items_start()
        .gap(space::S2)
        .py(px(3.))
        .px(space::S2)
        .text_size(text::DENSE)
        .line_height(px(16.))
        .text_color(t.text)
        .child(div().pt(px(1.)).child(mark(level, cx)))
        .child(div().flex_1().min_w_0().child(plain(&msg.into())))
}

/// A count of a level: its mark and the number, never the colour alone.
pub fn level_count(level: Severity, n: u64, cx: &App) -> Div {
    h_flex()
        .flex_none()
        .gap(px(5.))
        .items_center()
        .text_color(level_color(&tokens(cx), Some(level)))
        .child(mark(level, cx))
        .child(num(n))
}

/// The three severity columns of a table; a zero is left blank.
pub fn severity_cols() -> [(&'static str, Col); 3] {
    [
        ("Errors", Col::Fixed(68.)),
        ("Warnings", Col::Fixed(68.)),
        ("Info", Col::Fixed(56.)),
    ]
}

/// A filter that carries the count it filters to (none: no count).
pub fn toggle(
    id: impl Into<ElementId>,
    label: impl Into<SharedString>,
    count: Option<String>,
    on: bool,
    level: Option<Severity>,
    cx: &App,
) -> Stateful<Div> {
    let t = tokens(cx);
    h_flex()
        .id(id)
        .flex_none()
        .h(px(26.))
        .px(px(10.))
        .gap(px(6.))
        .items_center()
        .rounded(radius::SM)
        .border_1()
        .border_color(if on { t.text } else { t.border })
        .when(on, |d| d.bg(t.panel).font_weight(FontWeight::MEDIUM))
        .text_size(text::DENSE)
        .text_color(t.text)
        .cursor_pointer()
        .hover(|d| d.bg(t.hover))
        .whitespace_nowrap()
        .children(level.map(|l| mark(l, cx)))
        .child(label.into())
        .children(count.map(|c| div().text_color(t.muted).child(c)))
        .map(|d| tabbable(d, cx))
}

/// A line of a list on the left of a screen: what it is, then anything about it.
pub fn list_row(
    id: impl Into<ElementId>,
    label: impl Into<SharedString>,
    on: bool,
    cx: &App,
) -> Stateful<Div> {
    let t = tokens(cx);
    h_flex()
        .id(id)
        .w_full()
        .flex_none()
        .h(ROW_TABLE)
        .items_center()
        .gap(space::S2)
        .px(space::S2)
        .rounded(radius::SM)
        .text_size(text::DENSE)
        .cursor_pointer()
        .when(on, |d| d.bg(t.panel).font_weight(FontWeight::MEDIUM))
        .when(!on, |d| d.hover(|d| d.bg(t.hover)))
        .child(div().flex_1().min_w_0().truncate().child(label.into()))
        .map(|d| tabbable(d, cx))
}

/// The heading of a part of a screen.
pub fn heading(s: impl Into<SharedString>) -> Div {
    div()
        .flex_none()
        .text_size(text::HEADING)
        .line_height(px(20.))
        .font_weight(FontWeight::SEMIBOLD)
        .child(s.into())
}

/// Quiet text beside or under something.
pub fn muted(s: impl Into<SharedString>, cx: &App) -> Div {
    div()
        .min_w_0()
        .text_size(text::DENSE)
        .line_height(px(16.))
        .text_color(tokens(cx).muted)
        .child(s.into())
}

/// A name and its value, on one line of a detail pane.
pub fn pair(k: impl Into<SharedString>, v: impl IntoElement, cx: &App) -> Div {
    h_flex()
        .items_start()
        .gap(space::S3)
        .text_size(text::BODY)
        .line_height(px(18.))
        .child(
            div()
                .w(px(96.))
                .flex_none()
                .text_color(tokens(cx).muted)
                .child(k.into()),
        )
        .child(div().flex_1().min_w_0().child(v))
}

/// The title of a section: its name, and what is in it.
pub fn page_head(title: &'static str, meta: impl IntoElement, cx: &App) -> Div {
    let t = tokens(cx);
    h_flex()
        .w_full()
        .flex_none()
        .gap(space::S3)
        .items_baseline()
        .child(
            div()
                .flex_none()
                .text_size(text::TITLE)
                .line_height(px(26.))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(t.text)
                .child(title),
        )
        .child(
            div()
                .min_w_0()
                .truncate()
                .text_size(text::DENSE)
                .text_color(t.muted)
                .child(meta),
        )
}

/// Nothing here, and what to do about it. Names the command that fills it.
pub fn empty(title: impl Into<SharedString>, body: impl Into<SharedString>, cx: &App) -> Div {
    let t = tokens(cx);
    v_flex()
        .w_full()
        .items_center()
        .py(space::S8)
        .px(space::S4)
        .gap(space::S2)
        .child(
            div()
                .text_size(text::HEADING)
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(t.text)
                .child(title.into()),
        )
        .child(
            div()
                .max_w(px(440.))
                .text_center()
                .text_size(text::BODY)
                .text_color(t.muted)
                .child(body.into()),
        )
}

/// Still reading. The bars are flat, never animated, and no state chip shows: a loading
/// card must not look like "not run".
pub fn loading(label: impl Into<SharedString>, cx: &App) -> Div {
    let t = tokens(cx);
    v_flex()
        .w_full()
        .p(space::S4)
        .gap(space::S3)
        .child(
            div()
                .text_size(text::DENSE)
                .text_color(t.muted)
                .child(label.into()),
        )
        .children((0..4).map(|i| {
            div()
                .h(px(12.))
                .w(px(420. - 60. * i as f32))
                .max_w_full()
                .rounded(radius::XS)
                .bg(t.panel)
        }))
}

/// An engine error, shown as it came: mono, whole, never reworded.
pub fn failure(msg: &str, cx: &App) -> Div {
    let t = tokens(cx);
    v_flex()
        .w_full()
        .gap(space::S2)
        .p(space::S3)
        .rounded(radius::MD)
        .border_1()
        .border_color(t.err)
        .bg(t.err_bg)
        .child(
            h_flex()
                .gap(space::S2)
                .items_center()
                .text_size(text::DENSE)
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(t.err)
                .child(mark(Severity::Error, cx))
                .child("Couldn't read this"),
        )
        .child(
            div()
                .font_family(cx.theme().mono_font_family.clone())
                .text_size(text::DENSE)
                .text_color(t.text)
                .child(msg.to_string()),
        )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn levels_never_share_a_colour() {
        for t in [Tokens::light(), Tokens::dark()] {
            let of = |l| level_color(&t, l);
            assert_ne!(of(Some(Severity::Error)), of(Some(Severity::Warning)));
            assert_ne!(of(Some(Severity::Warning)), of(Some(Severity::Info)));
            assert_eq!(of(Some(Severity::Info)), of(None));
        }
    }
}
