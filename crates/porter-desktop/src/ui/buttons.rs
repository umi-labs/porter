//! The buttons. One primary per screen: the next step. Apply is never primary: it is a
//! dashed ghost with a lock.

use gpui::prelude::*;
use gpui::{
    App, ElementId, FontWeight, MouseButton, ParentElement, SharedString, Stateful, Styled, div, px,
};

use super::icons::icon;
use crate::theme::{radius, text, tokens};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    /// Accent fill: the one main action of a view.
    Primary,
    /// Outlined.
    Secondary,
    /// No outline until hovered: small actions inside a row or a form.
    Ghost,
    /// Red fill: ends a run that is writing.
    Danger,
    /// Dashed ghost with a lock: Apply load…
    ApplyGhost,
}

/// A 30px button; the caller chains `.on_click(..)`. Kept a plain element rather than
/// gpui-component's `Button`, whose fixed height clips and whose look is not the design's.
pub fn button(
    id: impl Into<ElementId>,
    kind: Kind,
    label: impl Into<SharedString>,
    cx: &App,
) -> Stateful<gpui::Div> {
    let t = tokens(cx);
    let base = div()
        .id(id)
        .flex()
        .flex_none()
        .items_center()
        .gap(px(6.))
        .h(px(30.))
        .px(px(12.))
        .rounded(radius::SM)
        .border_1()
        .text_size(text::BODY)
        .font_weight(FontWeight::MEDIUM)
        .cursor_pointer()
        .whitespace_nowrap()
        // Reached with Tab, but a click does not leave a focus ring behind.
        .tab_index(0)
        .on_mouse_down(MouseButton::Left, |_, window, _| window.prevent_default());
    let label = label.into();
    match kind {
        Kind::Primary => base
            .border_color(t.accent)
            .bg(t.accent)
            .text_color(t.on_accent)
            .hover(|s| s.opacity(0.9))
            .active(|s| s.opacity(0.8))
            .focus(|s| s.border_color(t.text))
            .child(label),
        Kind::Secondary => base
            .border_color(t.border_strong)
            .bg(t.bg)
            .text_color(t.text)
            .hover(|s| s.bg(t.hover))
            .active(|s| s.bg(t.border))
            .focus(|s| s.border_color(t.accent))
            .child(label),
        Kind::Ghost => base
            .h(px(26.))
            .px(px(8.))
            .border_color(gpui::transparent_black())
            .text_size(text::DENSE)
            .text_color(t.text)
            .hover(|s| s.bg(t.hover))
            .active(|s| s.bg(t.border))
            .focus(|s| s.border_color(t.accent))
            .child(label),
        Kind::Danger => base
            .border_color(t.err_solid)
            .bg(t.err_solid)
            .text_color(t.on_err)
            .hover(|s| s.opacity(0.9))
            .active(|s| s.opacity(0.8))
            .focus(|s| s.border_color(t.text))
            .child(label),
        Kind::ApplyGhost => base
            .border_dashed()
            .border_color(t.border_strong)
            .text_color(t.muted)
            .hover(|s| s.bg(t.hover))
            .focus(|s| s.border_color(t.accent))
            .child(icon("lock", 13., t.muted))
            .child(label),
    }
}

/// `b` with `f` on click, or dimmed and dead when `on` is false.
pub fn enabled(
    b: Stateful<gpui::Div>,
    on: bool,
    f: impl Fn(&gpui::ClickEvent, &mut gpui::Window, &mut App) + 'static,
) -> Stateful<gpui::Div> {
    if on {
        b.on_click(f)
    } else {
        b.opacity(0.5).cursor_default()
    }
}
