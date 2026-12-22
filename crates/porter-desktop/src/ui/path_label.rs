//! Long paths and names are cut in the middle: the head shrinks, the last two segments stay
//! whole while they fit, and the full text is the tooltip.

use gpui::prelude::*;
use gpui::{
    App, ElementId, IntoElement, ParentElement, Pixels, RenderOnce, ShapedLine, SharedString,
    Styled, Window, canvas, div, px,
};
use gpui_component::ActiveTheme;
use gpui_component::tooltip::Tooltip;

use crate::theme::tokens;

/// Splits at the separator before the last two segments: ("/Users/isj/Clients", "/Umi/porter").
/// A path with two or fewer segments has no head.
pub fn split_tail(path: &str) -> (&str, &str) {
    let p = path.trim_end_matches('/');
    match p.rmatch_indices('/').nth(1) {
        Some((i, _)) => p.split_at(i),
        None => ("", p),
    }
}

/// `path` in at most `max_chars` characters, middle-truncated. The last two segments are
/// kept whole; if even those do not fit, the second-last loses its head. A last segment
/// longer than `max_chars` is never cut, so the result can then exceed the budget.
pub fn middle_truncate(path: &str, max_chars: usize) -> String {
    let len = |s: &str| s.chars().count();
    if len(path) <= max_chars {
        return path.to_string();
    }
    let (head, tail) = split_tail(path);
    let room = max_chars.saturating_sub(len(tail) + 1);
    if len(tail) < max_chars {
        let kept: String = head.chars().take(room).collect();
        return format!("{kept}…{tail}");
    }
    // The tail alone is too long: keep the last segment, shorten the second-last from its head.
    let tail = tail.trim_start_matches('/');
    // A single segment has nothing to drop: never invent a "/" or an ellipsis.
    let Some((second, last)) = tail.rsplit_once('/') else {
        return path.to_string();
    };
    let room = max_chars.saturating_sub(len(last) + 2);
    let skip = len(second).saturating_sub(room);
    let second: String = second.chars().skip(skip).collect();
    format!("…{second}/{last}")
}

/// `s` in at most `max` characters, always: a path keeps its last segments when they fit,
/// anything else keeps both ends.
pub fn elide(s: &str, max: usize) -> String {
    let len = |s: &str| s.chars().count();
    let cut = middle_truncate(s, max);
    if len(&cut) <= max {
        return cut;
    }
    let keep = max.saturating_sub(1);
    let tail = keep / 2;
    let head: String = s.chars().take(keep - tail).collect();
    let tail: String = s.chars().skip(len(s) - tail).collect();
    format!("{head}\u{2026}{tail}")
}

/// One line of text cut in the middle to the width it is given, whole in the tooltip.
/// Measured when it is drawn: GPUI's own ellipsis only cuts the end, and gives up in a
/// row whose width is not fixed.
#[derive(IntoElement)]
pub struct PathLabel {
    id: ElementId,
    path: SharedString,
    /// Drawn in the error colour (a folder that is gone).
    missing: bool,
    /// The surrounding font and colour rather than muted mono: file names.
    plain: bool,
}

impl PathLabel {
    pub fn new(id: impl Into<ElementId>, path: impl Into<SharedString>) -> Self {
        Self {
            id: id.into(),
            path: path.into(),
            missing: false,
            plain: false,
        }
    }

    pub fn missing(mut self, missing: bool) -> Self {
        self.missing = missing;
        self
    }

    pub fn plain(mut self) -> Self {
        self.plain = true;
        self
    }
}

fn fit(s: &str, width: Pixels, cut: fn(&str, usize) -> String, window: &Window) -> ShapedLine {
    let style = window.text_style();
    let size = style.font_size.to_pixels(window.rem_size());
    let shape = |s: String| {
        let run = style.to_run(s.len());
        window
            .text_system()
            .shape_line(s.into(), size, &[run], None)
    };
    let one = s.replace('\n', " ");
    let whole = shape(one.clone());
    if whole.width <= width {
        return whole;
    }
    // The most characters that fit, by halving.
    let (mut lo, mut hi) = (1, one.chars().count());
    while lo + 1 < hi {
        let mid = (lo + hi) / 2;
        if shape(cut(&one, mid)).width <= width {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    shape(cut(&one, lo))
}

/// One 16px line in the font and colour around it, shortened by `cut` to its width.
pub fn fitted(text: SharedString, cut: fn(&str, usize) -> String) -> impl IntoElement {
    canvas(
        move |b, window, _| fit(&text, b.size.width, cut, window),
        |b, line, window, cx| {
            let _ = line.paint(b.origin, b.size.height, window, cx);
        },
    )
    .w_full()
    .h(px(16.))
}

/// `s` in at most `max` characters, its end dropped: sentences.
pub fn cut_end(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.into();
    }
    let head: String = s.chars().take(max.saturating_sub(1)).collect();
    format!("{}\u{2026}", head.trim_end())
}

impl RenderOnce for PathLabel {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let t = tokens(cx);
        let full = self.path.clone();
        // Every URL starts the same: the room goes to what tells them apart.
        let text = match self.path.split_once("://") {
            Some((_, rest)) => rest.to_string().into(),
            None => self.path.clone(),
        };
        div()
            .id(self.id)
            .w_full()
            .min_w_0()
            .h(px(16.))
            .line_height(px(16.))
            .when(!self.plain, |d| {
                d.font_family(cx.theme().mono_font_family.clone())
                    .text_size(px(11.))
                    .text_color(t.muted)
            })
            .when(self.missing, |d| d.text_color(t.err))
            .child(fitted(text, elide))
            .when(!full.is_empty(), |d| {
                d.tooltip(move |window, cx| Tooltip::new(full.clone()).build(window, cx))
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LONG: &str =
        "/Users/isj/Clients/Umi/Seaview Hotels/2026 rebuild/migration/seaview-porter";

    #[test]
    fn the_tail_is_the_last_two_segments() {
        assert_eq!(
            split_tail(LONG),
            (
                "/Users/isj/Clients/Umi/Seaview Hotels/2026 rebuild",
                "/migration/seaview-porter"
            )
        );
        assert_eq!(split_tail("/a/b"), ("", "/a/b"));
        assert_eq!(split_tail("/a"), ("", "/a"));
        assert_eq!(split_tail("a"), ("", "a"));
        assert_eq!(
            split_tail("/a/b/c/"),
            ("/a", "/b/c"),
            "a trailing slash is ignored"
        );
    }

    #[test]
    fn a_single_segment_is_never_cut_or_prefixed() {
        assert_eq!(middle_truncate("abcdefghij", 5), "abcdefghij");
        assert_eq!(middle_truncate("/abcdefghij", 5), "/abcdefghij");
        assert_eq!(middle_truncate("/a/b/c", 0), "…/c");
        assert_eq!(middle_truncate("", 0), "");
    }

    #[test]
    fn a_path_that_fits_is_untouched() {
        assert_eq!(middle_truncate("/a/b/c", 6), "/a/b/c");
        assert_eq!(middle_truncate(LONG, 200), LONG);
    }

    #[test]
    fn the_head_shrinks_and_the_last_two_segments_stay() {
        let out = middle_truncate(LONG, 40);
        assert_eq!(out.chars().count(), 40);
        assert!(out.ends_with("…/migration/seaview-porter"), "{out}");
        assert!(out.starts_with("/Users/isj/"), "{out}");
    }

    #[test]
    fn when_the_tail_does_not_fit_the_second_last_loses_its_head() {
        let out = middle_truncate(LONG, 20);
        assert!(out.chars().count() <= 20, "{out}");
        assert!(out.ends_with("/seaview-porter"), "{out}");
        assert!(out.starts_with('…'), "{out}");
        assert_eq!(out, "…tion/seaview-porter");
    }

    #[test]
    fn a_last_segment_too_long_is_kept_whole() {
        assert_eq!(middle_truncate("/a/bbbb/cccccccccc", 6), "…/cccccccccc");
    }

    #[test]
    fn elide_always_fits() {
        for max in 1..80 {
            for s in [
                LONG,
                "a-very-long-file-name-with-no-slash.jpg",
                "/a/bbbb/cccccccccc",
            ] {
                assert!(elide(s, max).chars().count() <= max, "{s} in {max}");
            }
        }
        assert_eq!(elide("abcdefghij.jpg", 9), "abcd\u{2026}.jpg");
        assert_eq!(elide("short.jpg", 9), "short.jpg");
    }

    #[test]
    fn counts_characters_not_bytes() {
        let out = middle_truncate("/Users/ísj/Cliéntes/Umi/porté", 18);
        assert!(out.chars().count() <= 18, "{out}");
        assert!(out.ends_with("/Umi/porté"), "{out}");
    }
}
