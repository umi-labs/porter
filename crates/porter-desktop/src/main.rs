#![deny(clippy::unwrap_used)]
#![cfg_attr(test, allow(clippy::unwrap_used))]

mod app;
mod bridge;
mod launcher;
mod project_window;
mod recent;
mod sidebar;
mod theme;
mod thumbs;
mod ui;
mod views;
mod vm;

fn main() {
    gpui::Application::new()
        .with_assets(ui::icons::Assets)
        .run(|cx| {
            gpui_component::init(cx);
            ui::focus::init(cx);
            theme::load_fonts(cx);
            theme::sync(None, cx);
            cx.on_window_closed(|cx| {
                if cx.windows().is_empty() {
                    cx.quit();
                }
            })
            .detach();
            app::open_launcher(cx);
            // `porter-desktop <folder>` opens that project straight away.
            if let Some(dir) = std::env::args_os().nth(1) {
                match porter_engine::session::Session::open(std::path::Path::new(&dir)) {
                    Ok(s) => app::open_project_window(std::sync::Arc::new(s), cx),
                    Err(e) => eprintln!("porter-desktop: {}: {e:#}", dir.to_string_lossy()),
                }
            }
            cx.activate(true);
        });
}
