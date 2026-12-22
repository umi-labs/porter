//! Using the app from the keyboard. Five pieces, shared by every control:
//!
//! - `home`: the window has the focus until a control does, or the first Tab goes nowhere.
//! - `tabbable`: a plain element becomes a tab stop with a ring. Enter and Space click it.
//! - `Area`: a scrolling part of a screen that brings what has focus into view.
//! - `Nav`: a long list is one tab stop, and the arrow keys move inside it. Only the rows in
//!   view exist, so they cannot each be a tab stop.
//! - `modal`: Tab stays inside a sheet that covers the window.

use std::cell::RefCell;
use std::rc::Rc;

use gpui::prelude::*;
use gpui::{
    App, BorderStyle, Context, Div, FocusHandle, Hsla, KeyBinding, KeyDownEvent, MouseButton,
    ScrollHandle, ScrollStrategy, Stateful, Subscription, UniformList, UniformListScrollHandle,
    WeakFocusHandle, Window, actions, canvas, px, quad,
};

use crate::theme::{radius, tokens};

actions!(porter_modal, [Next, Prev]);

const MODAL: &str = "PorterModal";

pub fn init(cx: &mut App) {
    cx.bind_keys([
        KeyBinding::new("tab", Next, Some(MODAL)),
        KeyBinding::new("shift-tab", Prev, Some(MODAL)),
    ]);
}

/// What has the focus when no control does: on opening, and when the focused one goes away.
/// Keys only reach a window that has something focused. Track it on the view's outer element.
pub fn home<V: 'static>(window: &mut Window, cx: &mut Context<V>) -> (FocusHandle, Subscription) {
    let home = cx.focus_handle();
    home.focus(window);
    let back = home.clone();
    let sub = cx.on_focus_lost(window, move |_, window, _| back.focus(window));
    (home, sub)
}

/// GPUI does not tell a child that its parent has focus, but a child inherits its text
/// style. So the focus style sets one of two invisible text backgrounds, and the ring reads
/// it. Every tabbable sets the other one at rest, or it would light up inside a focused row.
const REST: Hsla = Hsla {
    h: 0.,
    s: 0.,
    l: 0.,
    a: 0.,
};
const FOCUSED: Hsla = Hsla { l: 1., ..REST };

/// A tab stop. A click does not leave a ring behind. Goes after everything that sets the
/// element's text style.
pub fn tabbable(d: Stateful<Div>, cx: &App) -> Stateful<Div> {
    let accent = tokens(cx).accent;
    tabbable_in(d, accent)
}

/// `tabbable` with its own ring colour, for controls filled with the accent.
pub fn tabbable_in(d: Stateful<Div>, color: Hsla) -> Stateful<Div> {
    let mut d = d.text_bg(REST);
    // A focus style replaces the whole text style, so it starts from what is there.
    let text = d.text_style().clone();
    d.tab_index(0)
        .on_mouse_down(MouseButton::Left, |_, window, _| window.prevent_default())
        .focus(move |mut s| {
            *s.text_style() = text;
            s.text_bg(FOCUSED).border_color(color)
        })
        .child(ring(color, |window, _| {
            window.text_style().background_color == Some(FOCUSED)
        }))
}

/// Draws a ring over its parent while `on`, and asks the `Area` around it to show it.
pub fn ring(color: Hsla, on: impl Fn(&Window, &App) -> bool + 'static) -> impl IntoElement {
    canvas(
        move |bounds, window, cx| {
            let on = on(window, cx);
            if on {
                window.request_autoscroll(bounds);
            }
            on
        },
        move |bounds, on, window, _| {
            if on {
                window.paint_quad(quad(
                    bounds,
                    radius::XS,
                    gpui::transparent_black(),
                    px(1.5),
                    color,
                    BorderStyle::Solid,
                ));
            }
        },
    )
    .absolute()
    .top_0()
    .left_0()
    .size_full()
}

/// A part of a screen that scrolls, and follows the focus.
#[derive(Clone, Default)]
pub struct Area {
    pub scroll: ScrollHandle,
    /// What it last followed: each focus once, so the wheel can still scroll away from it.
    seen: Rc<RefCell<Option<WeakFocusHandle>>>,
}

impl Area {
    pub fn wrap(&self, id: &'static str, d: Div) -> Stateful<Div> {
        let (scroll, seen) = (self.scroll.clone(), self.seen.clone());
        d.on_children_prepainted(move |_, window, cx| {
            let asked = window.take_autoscroll();
            let now = window.focused(cx).map(|f| f.downgrade());
            if *seen.borrow() == now {
                return;
            }
            *seen.borrow_mut() = now;
            let Some(b) = asked else { return };
            let view = scroll.bounds();
            let by = follow(
                (b.top().into(), b.bottom().into()),
                (view.top().into(), view.bottom().into()),
            );
            if by != 0. {
                let mut to = scroll.offset();
                to.y = (to.y + px(by)).min(px(0.));
                scroll.set_offset(to);
                // A refresh is ignored while drawing.
                window.on_next_frame(|window, _| window.refresh());
            }
        })
        .id(id)
        .track_scroll(&self.scroll)
        .overflow_y_scroll()
        // What was asked before this was drawn is not in here.
        .child(
            canvas(
                |_, window, _| {
                    let _ = window.take_autoscroll();
                },
                |_, _, _, _| {},
            )
            .absolute()
            .size_0(),
        )
    }
}

/// How far to move the content so `item` (top, bottom) is inside `view`, with a little air.
fn follow(item: (f32, f32), view: (f32, f32)) -> f32 {
    const AIR: f32 = 8.;
    if item.0 < view.0 + AIR {
        view.0 + AIR - item.0
    } else if item.1 > view.1 - AIR {
        // Never past its top, when it is taller than the view.
        (view.1 - AIR - item.1).max(view.0 + AIR - item.0)
    } else {
        0.
    }
}

/// Where the keyboard is in a long list.
pub struct Nav {
    pub focus: FocusHandle,
    scroll: UniformListScrollHandle,
    pub at: usize,
}

impl Nav {
    pub fn new(cx: &App) -> Self {
        Self {
            focus: cx.focus_handle().tab_stop(true),
            scroll: UniformListScrollHandle::new(),
            at: 0,
        }
    }

    /// Row `i` has the keyboard. `n`: how many there are; the list may have shrunk.
    pub fn on(&self, i: usize, n: usize, window: &Window) -> bool {
        self.focus.is_focused(window) && i == self.at.min(n.saturating_sub(1))
    }

    /// Moves to item `to` of a list with `cols` items on each line, and shows it.
    pub fn go(&mut self, to: usize, cols: usize) {
        self.at = to;
        self.scroll.scroll_to_item(to / cols, ScrollStrategy::Top);
    }

    /// Makes `list` the tab stop. The keys that do not move go to `act`, with the item
    /// they were pressed on.
    pub fn wrap<V: 'static>(
        &self,
        list: UniformList,
        n: usize,
        cols: usize,
        nav: fn(&mut V) -> &mut Nav,
        act: impl Fn(&mut V, usize, &str, &mut Context<V>) + 'static,
        cx: &mut Context<V>,
    ) -> UniformList {
        let focus = self.focus.clone();
        list.track_scroll(self.scroll.clone())
            .track_focus(&self.focus)
            .on_mouse_down(MouseButton::Left, |_, window, _| window.prevent_default())
            .on_key_down(cx.listener(move |v, e: &KeyDownEvent, window, cx| {
                if n == 0 || !focus.is_focused(window) || e.keystroke.modifiers.modified() {
                    return;
                }
                let key = e.keystroke.key.as_str();
                let at = nav(v).at.min(n - 1);
                if let Some(to) = step(key, at, n, cols) {
                    nav(v).go(to, cols);
                } else if matches!(key, "enter" | "space" | "left" | "right") {
                    if !e.is_held {
                        act(v, at, key, cx);
                    }
                } else {
                    return;
                }
                cx.stop_propagation();
                cx.notify();
            }))
    }
}

/// Where a key leads from item `at` of `n`, laid out `cols` to a line. None: not a move.
fn step(key: &str, at: usize, n: usize, cols: usize) -> Option<usize> {
    const PAGE: usize = 10;
    let last = n - 1;
    Some(match key {
        "up" => at.checked_sub(cols).unwrap_or(at),
        "down" if at + cols <= last => at + cols,
        // The last line may be shorter than the one above it.
        "down" if at / cols < last / cols => last,
        "down" => at,
        "left" if cols > 1 => at.saturating_sub(1),
        "right" if cols > 1 => (at + 1).min(last),
        "pageup" => at.saturating_sub(PAGE * cols),
        "pagedown" => (at + PAGE * cols).min(last),
        "home" => 0,
        "end" => last,
        _ => return None,
    })
}

/// Keeps Tab inside `d`, which covers the window. Give `focus` the focus when it opens.
pub fn modal(d: Div, focus: &FocusHandle) -> Div {
    let (next, prev) = (focus.clone(), focus.clone());
    d.key_context(MODAL)
        .track_focus(focus)
        .on_mouse_down(MouseButton::Left, |_, window, _| window.prevent_default())
        .on_action(move |_: &Next, window, cx| cycle(&next, Window::focus_next, window, cx))
        .on_action(move |_: &Prev, window, cx| cycle(&prev, Window::focus_prev, window, cx))
}

/// Steps over every tab stop that is not in the modal.
fn cycle(modal: &FocusHandle, step: fn(&mut Window), window: &mut Window, cx: &App) {
    // More than any screen has; with nothing to land on, the modal itself keeps the focus.
    for _ in 0..5000 {
        step(window);
        if !modal.is_focused(window) && modal.contains_focused(window, cx) {
            return;
        }
    }
    modal.focus(window);
}

#[cfg(test)]
mod tests {
    use super::*;
    use gpui::{Entity, KeyUpEvent, Keystroke, TestAppContext, VisualTestContext, div};
    use gpui_component::Root;

    #[test]
    fn keys_move_in_lists_and_grids() {
        assert_eq!(step("down", 0, 3, 1), Some(1));
        assert_eq!(step("down", 2, 3, 1), Some(2));
        assert_eq!(step("up", 0, 3, 1), Some(0));
        assert_eq!(step("end", 0, 30, 1), Some(29));
        assert_eq!(step("pagedown", 25, 30, 1), Some(29));
        assert_eq!(step("right", 0, 3, 1), None, "a list leaves it to the row");
        // Twelve items, five to a line: 0-4, 5-9, 10-11.
        assert_eq!(step("down", 1, 12, 5), Some(6));
        assert_eq!(step("down", 8, 12, 5), Some(11));
        assert_eq!(step("down", 10, 12, 5), Some(10));
        assert_eq!(step("up", 3, 12, 5), Some(3));
        assert_eq!(step("right", 4, 12, 5), Some(5));
        assert_eq!(step("enter", 4, 12, 5), None);
    }

    #[test]
    fn an_area_moves_only_as_far_as_it_must() {
        assert_eq!(follow((50., 70.), (0., 100.)), 0.);
        assert_eq!(follow((-20., 0.), (0., 100.)), 28.);
        assert_eq!(follow((100., 120.), (0., 100.)), -28.);
        assert_eq!(
            follow((90., 400.), (0., 100.)),
            -82.,
            "its top stays in view"
        );
    }

    struct Demo {
        clicked: Vec<usize>,
        acted: Vec<(usize, String)>,
        area: Area,
        nav: Nav,
        modal: Option<FocusHandle>,
        home: (FocusHandle, Subscription),
        gone: bool,
        /// The text colour inside the focused item.
        color: Rc<std::cell::Cell<Option<Hsla>>>,
    }

    impl Render for Demo {
        fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
            let item = |i: usize, cx: &mut Context<Self>| {
                let color = self.color.clone();
                let probe = canvas(
                    move |_, window, _| {
                        let text = window.text_style();
                        if text.background_color == Some(FOCUSED) {
                            color.set(Some(text.color));
                        }
                    },
                    |_, _, _, _| {},
                );
                let d = div().id(("item", i)).h(px(40.)).flex_none();
                tabbable(d.text_color(gpui::red()).child(probe), cx)
                    .on_click(cx.listener(move |this, _, _, _| this.clicked.push(i)))
            };
            let list = gpui::uniform_list("list", 100, |r, _, _| {
                r.map(|_| div().h(px(20.))).collect::<Vec<_>>()
            })
            .h(px(100.));
            let list = self.nav.wrap(
                list,
                100,
                1,
                |d: &mut Demo| &mut d.nav,
                |d, i, key, _| d.acted.push((i, key.into())),
                cx,
            );
            div()
                .track_focus(&self.home.0)
                .size_full()
                .child(
                    self.area
                        .wrap("area", div().flex().flex_col().h(px(100.)))
                        .children(
                            (usize::from(self.gone)..10)
                                .map(|i| item(i, cx))
                                .collect::<Vec<_>>(),
                        ),
                )
                .child(list)
                .children(
                    self.modal
                        .clone()
                        .map(|f| modal(div(), &f).child(item(90, cx)).child(item(91, cx))),
                )
        }
    }

    fn open(cx: &mut TestAppContext) -> (Entity<Demo>, &mut VisualTestContext) {
        cx.update(|cx| {
            gpui_component::init(cx);
            init(cx);
        });
        let mut demo = None;
        let (_, cx) = cx.add_window_view(|window, cx| {
            let d = cx.new(|cx: &mut Context<Demo>| Demo {
                clicked: vec![],
                acted: vec![],
                area: Area::default(),
                nav: Nav::new(cx),
                modal: None,
                home: home(window, cx),
                gone: false,
                color: Rc::default(),
            });
            demo = Some(d.clone());
            Root::new(d, window, cx)
        });
        (demo.unwrap(), cx)
    }

    /// Down and up, as a keyboard does: a click comes on the way up.
    fn press(cx: &mut VisualTestContext, keys: &str) {
        for k in keys.split(' ') {
            cx.simulate_keystrokes(k);
            cx.simulate_event(KeyUpEvent {
                keystroke: Keystroke::parse(k).unwrap(),
            });
        }
    }

    #[gpui::test]
    fn tab_reaches_a_control_shows_it_and_enter_clicks_it(cx: &mut TestAppContext) {
        let (demo, cx) = open(cx);
        press(cx, "tab enter tab space");
        demo.read_with(cx, |d, _| {
            assert_eq!(d.clicked, [0, 1]);
            assert_eq!(d.area.scroll.offset().y, px(0.));
        });
        // The sixth starts at 200 of a view of 100.
        press(cx, "tab tab tab tab enter");
        demo.read_with(cx, |d, _| {
            assert_eq!(d.clicked, [0, 1, 5]);
            assert_eq!(d.area.scroll.offset().y, px(-148.));
        });
    }

    #[gpui::test]
    fn focus_keeps_the_text_as_it_was(cx: &mut TestAppContext) {
        let (demo, cx) = open(cx);
        press(cx, "tab");
        demo.read_with(cx, |d, _| {
            assert_eq!(d.color.get(), Some(gpui::red()), "of the focused one");
        });
    }

    #[gpui::test]
    fn tab_starts_again_when_the_focused_control_goes(cx: &mut TestAppContext) {
        let (demo, cx) = open(cx);
        press(cx, "tab");
        demo.update(cx, |d, cx| {
            d.gone = true;
            cx.notify();
        });
        cx.run_until_parked();
        press(cx, "tab enter");
        demo.read_with(cx, |d, _| assert_eq!(d.clicked, [1]));
    }

    #[gpui::test]
    fn a_list_is_one_stop_with_arrows_inside(cx: &mut TestAppContext) {
        let (demo, cx) = open(cx);
        press(cx, "shift-tab down down down enter end space tab enter");
        demo.read_with(cx, |d, _| {
            assert_eq!(d.acted, [(3, "enter".into()), (99, "space".into())]);
            assert_eq!(d.clicked, [0], "one Tab leaves the list");
        });
    }

    #[gpui::test]
    fn tab_stays_in_a_modal(cx: &mut TestAppContext) {
        let (demo, cx) = open(cx);
        demo.update_in(cx, |d, window, cx| {
            let f = cx.focus_handle();
            f.focus(window);
            d.modal = Some(f);
            cx.notify();
        });
        cx.run_until_parked();
        press(cx, "tab enter tab enter tab enter shift-tab enter");
        demo.read_with(cx, |d, _| assert_eq!(d.clicked, [90, 91, 90, 91]));
    }
}
