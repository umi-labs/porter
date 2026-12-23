//! The launcher window: recent projects with where each stood, and "Open folder…".

use std::path::PathBuf;
use std::sync::Arc;

use gpui::prelude::*;
use gpui::{
    Context, FocusHandle, FontWeight, IntoElement, MouseButton, ParentElement, PathPromptOptions,
    Render, SharedString, Styled, Subscription, Window, div, px,
};
use gpui_component::{Root, TitleBar, WindowExt, h_flex, v_flex};
use porter_engine::session::Session;

use crate::recent::{self, RecentProject};
use crate::theme::{self, space, text};
use crate::ui::buttons::{Kind, button};
use crate::ui::chip::{ChipState, glyph, stage_look};
use crate::ui::focus::{self, Area, tabbable};
use crate::ui::icons::icon;
use crate::ui::path_label::PathLabel;
use crate::ui::table::{empty, heading, muted};
use crate::views::overview::level_chip;
use crate::vm::pipeline::relative_time;
use crate::vm::words::count;

pub struct Launcher {
    /// Each recent project and whether its folder is gone.
    recent: Vec<(RecentProject, bool)>,
    list: Area,
    home: (FocusHandle, Subscription),
}

fn load_recent() -> Vec<(RecentProject, bool)> {
    recent::load()
        .into_iter()
        .map(|r| {
            let missing = !r.path.exists();
            (r, missing)
        })
        .collect()
}

impl Launcher {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        // A project window may have changed where its project stands.
        cx.observe_window_activation(window, |this, window, cx| {
            if window.is_window_active() {
                this.recent = load_recent();
                cx.notify();
            }
        })
        .detach();
        Self {
            recent: load_recent(),
            list: Area::default(),
            home: focus::home(window, cx),
        }
    }

    fn pick_folder(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let picked = cx.prompt_for_paths(PathPromptOptions {
            files: false,
            directories: true,
            multiple: false,
            prompt: Some("Open".into()),
        });
        cx.spawn_in(window, async move |this, cx| {
            let Ok(Ok(Some(paths))) = picked.await else {
                return;
            };
            let Some(path) = paths.into_iter().next() else {
                return;
            };
            let _ = this.update_in(cx, |this, window, cx| this.open(path, window, cx));
        })
        .detach();
    }

    /// Opens the session off the UI thread (it touches SQLite), then the project window.
    fn open(&mut self, path: PathBuf, window: &mut Window, cx: &mut Context<Self>) {
        // The same project is never opened twice: a second window would be a second
        // writer on the same database.
        let path = path.canonicalize().unwrap_or(path);
        if crate::app::activate_project_window(&path, cx) {
            return;
        }
        let opening = cx.background_spawn({
            let path = path.clone();
            async move { Session::open(&path) }
        });
        cx.spawn_in(window, async move |this, cx| {
            let result = opening.await;
            let _ = this.update_in(cx, |this, window, cx| match result {
                Ok(session) => {
                    recent::push(&path);
                    this.recent = load_recent();
                    cx.notify();
                    // A second click can finish opening while the first window is up.
                    if !crate::app::activate_project_window(&path, cx) {
                        crate::app::open_project_window(Arc::new(session), cx);
                    }
                }
                Err(e) => {
                    let msg = SharedString::from(if path.join("porter.toml").exists() {
                        format!("{e:#}")
                    } else {
                        format!(
                            "There is no porter.toml in {}. Open the folder that holds it: \
                             the Porter project, not the website's code.",
                            path.display()
                        )
                    });
                    window.open_dialog(cx, move |dialog, _, _| {
                        dialog
                            .title("Could not open project")
                            .child(msg.clone())
                            .alert()
                    });
                }
            });
        })
        .detach();
    }
}

/// A project's last known state: its verdict, then what is open and how old that is.
fn status_text(s: &recent::Status) -> (String, String) {
    let mut open = vec![];
    if s.errors > 0 {
        open.push(count(s.errors, "error"));
    }
    if s.mapping > 0 {
        open.push(count(s.mapping, "mapping error"));
    }
    // Warnings can wait while there are errors.
    if open.is_empty() && s.warnings > 0 {
        open.push(count(s.warnings, "warning"));
    }
    open.push(relative_time(&s.at, chrono::Utc::now()));
    (s.title.clone(), open.join(" · "))
}

impl Render for Launcher {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let t = theme::tokens(cx);
        let rows =
            self.recent.iter().enumerate().map(|(i, (r, missing))| {
                let path = r.path.clone();
                let name = path
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_else(|| path.display().to_string());
                let state = if *missing {
                    Some((
                        ChipState::Failed,
                        "Folder not found".to_string(),
                        "Moved or deleted".to_string(),
                    ))
                } else {
                    r.status.as_ref().map(|s| {
                        let (title, open) = status_text(s);
                        (level_chip(s.level), title, open)
                    })
                };
                // A plain row, not a Button: a Button has a fixed height that clips two lines.
                h_flex()
                    .id(("recent", i))
                    .w_full()
                    .flex_none()
                    .min_w_0()
                    .items_center()
                    .gap(space::S6)
                    .px(space::S3)
                    .py(px(10.))
                    .border_b_1()
                    .border_color(t.border)
                    .cursor_pointer()
                    .hover(|s| s.bg(t.hover))
                    .child(
                        v_flex()
                            .flex_1()
                            .min_w_0()
                            .gap(px(2.))
                            .child(
                                div()
                                    .w_full()
                                    .truncate()
                                    .font_weight(FontWeight::MEDIUM)
                                    .child(name),
                            )
                            .child(
                                PathLabel::new(("recent-path", i), path.display().to_string())
                                    .missing(*missing),
                            ),
                    )
                    .child(div().w(px(300.)).flex_none().children(state.map(
                        |(chip, title, open)| {
                            h_flex()
                                .items_start()
                                .gap(space::S2)
                                .child(div().pt(px(2.)).child(glyph(stage_look(chip), 14., &t)))
                                .child(
                                    v_flex()
                                        .flex_1()
                                        .min_w_0()
                                        .gap(px(2.))
                                        .child(div().truncate().child(title))
                                        .child(muted(open, cx)),
                                )
                        },
                    )))
                    .child(icon("chevron-right", 14., t.faint))
                    .map(|d| tabbable(d, cx))
                    .on_click(
                        cx.listener(move |this, _, window, cx| this.open(path.clone(), window, cx)),
                    )
            });
        let rows: Vec<_> = rows.collect();

        let bar = TitleBar::new()
            .h(px(48.))
            .bg(t.surface)
            .border_color(t.border)
            .child(
                h_flex()
                    .flex_1()
                    .items_center()
                    .justify_between()
                    .pl(space::S2)
                    .pr(space::S3)
                    .child(
                        h_flex()
                            .gap(space::S2)
                            .items_baseline()
                            .child(heading("Porter"))
                            .child(muted(env!("CARGO_PKG_VERSION"), cx)),
                    )
                    .child(
                        div()
                            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                            .child(
                                button("open-folder", Kind::Primary, "Open folder\u{2026}", cx)
                                    .on_click(cx.listener(|this, _, window, cx| {
                                        this.pick_folder(window, cx)
                                    })),
                            ),
                    ),
            );
        let list = self
            .list
            .wrap("recents", v_flex())
            .flex_1()
            .min_h_0()
            .p(space::S6)
            .gap(space::S3)
            .child(if rows.is_empty() {
                empty(
                    "No projects yet",
                    "Open a folder that holds a porter.toml. Projects you open are listed here with where they stand.",
                    cx,
                )
            } else {
                v_flex()
                    .w_full()
                    .gap(space::S3)
                    .child(heading("Recent projects"))
                    .child(v_flex().w_full().border_t_1().border_color(t.border).children(rows))
            });

        v_flex()
            .track_focus(&self.home.0)
            .size_full()
            .bg(t.bg)
            .text_color(t.text)
            .text_size(text::BODY)
            .child(bar)
            .child(list)
            .children(Root::render_dialog_layer(window, cx))
    }
}
